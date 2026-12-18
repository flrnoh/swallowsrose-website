// web.de rescue sync. swallowsrose@web.de forwards to booking@, but a forward
// can be refused (Google rejects it, the bounce lands in the web.de inbox and
// nobody sees it). So the backend also reads the web.de mailbox itself over
// IMAP and copies every mail Gmail does not have yet into the Gmail inbox.
// Bounces are recorded and shown as a warning; if one carries the original
// mail, that original is rescued too.
//
// Env (Vercel only, never in the repo): WEBDE_IMAP_PASSWORD, optional
// WEBDE_IMAP_USER (default swallowsrose@web.de), WEBDE_IMAP_HOST.
// IMAP must be switched on in web.de (Einstellungen → POP3/IMAP Abruf).
import { ImapFlow, type ListResponse } from 'imapflow';
import { simpleParser, type AddressObject, type Attachment } from 'mailparser';
import { and, desc, eq, isNull, lt } from 'drizzle-orm';
import { db, schema } from './db';
import { WEBDE_ADDRESS } from './mailbox-address';
import { gmailConfigured, gmailHasMessage, gmailImport } from './mailbox-gmail';

const PASSWORD = process.env.WEBDE_IMAP_PASSWORD;
const USER = process.env.WEBDE_IMAP_USER || WEBDE_ADDRESS;
const HOST = process.env.WEBDE_IMAP_HOST || 'imap.web.de';

export const webdeConfigured = !!PASSWORD && gmailConfigured;

const OWN_DOMAIN = /swallowsrose\.com/i;
const FIRST_RUN_DAYS = 30;
// Give the normal forward time to arrive before we call a mail missing.
const SETTLE_MS = 10 * 60_000;
const THROTTLE_MS = 5 * 60_000;
// Stay well inside the function time limit; the rest follows next run.
const MAX_PER_RUN = 40;
const RUN_KEY = '__run';

type FolderKind = 'full' | 'bounces-only';
export type SyncResult = { ran: boolean; imported: number; bounces: number; error?: string };

function folderKind(box: ListResponse): FolderKind | null {
  if (box.flags?.has('\\Noselect')) return null;
  const use = box.specialUse;
  if (use === '\\Sent' || use === '\\Drafts' || use === '\\All') return null;
  if (use === '\\Trash' || /papierkorb|trash/i.test(box.path)) return 'bounces-only';
  if (/^(gesendet|entw(ü|ue)rfe|postausgang|sent|drafts)$/i.test(box.name)) return null;
  return 'full';
}

function firstAddress(value: AddressObject | AddressObject[] | undefined) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list[0]?.text ?? '';
}

function isBounce(from: string, contentType: string) {
  return /mailer-daemon|postmaster/i.test(from) || /multipart\/report/i.test(contentType);
}

/** Final-Recipient and Diagnostic-Code from a delivery-status part. */
export function parseDeliveryStatus(text: string) {
  const unfolded = text.replace(/\r?\n[ \t]+/g, ' ');
  const field = (name: string) =>
    unfolded.match(new RegExp(`^${name}:\\s*(?:[\\w-]+;\\s*)?(.+)$`, 'im'))?.[1].trim() ?? '';
  return { recipient: field('Final-Recipient') || field('Original-Recipient'), reason: field('Diagnostic-Code') };
}

/** Recipient addresses named in a bounce's human-readable text. */
function recipientsInText(text: string) {
  return [...new Set(text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [])].filter(
    (a) => !/mailer-daemon|postmaster/i.test(a),
  );
}

async function handleBounce(id: string, received: Date, parsed: Awaited<ReturnType<typeof simpleParser>>) {
  const attachments: Attachment[] = parsed.attachments ?? [];
  const status = attachments.find((a) => /delivery-status/i.test(a.contentType));
  const original = attachments.find((a) => /^message\/rfc822$/i.test(a.contentType));
  const headersOnly = attachments.find((a) => /rfc822-headers/i.test(a.contentType));

  // mailparser usually folds the delivery-status part into the text body.
  const bodyText = parsed.text ?? '';
  let { recipient, reason } = parseDeliveryStatus(status ? status.content.toString('utf8') : bodyText);
  if (!recipient) recipient = recipientsInText(bodyText).find((a) => OWN_DOMAIN.test(a)) ?? recipientsInText(bodyText)[0] ?? '';
  recipient = recipient.replace(/^rfc822;\s*/i, '');

  let originalFrom = '';
  let originalSubject = '';
  let rescued = false;
  const source = original?.content ?? headersOnly?.content;
  if (source) {
    const inner = await simpleParser(source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
    originalFrom = firstAddress(inner.from);
    originalSubject = inner.subject ?? '';
    // Only a failed forward to our own address is booking mail to rescue.
    const forBooking = OWN_DOMAIN.test(recipient) || (!recipient && OWN_DOMAIN.test(bodyText));
    if (original && forBooking) {
      if (!inner.messageId || !(await gmailHasMessage(inner.messageId))) await gmailImport(original.content);
      rescued = true;
    }
  }

  await db
    .insert(schema.mailBounce)
    .values({
      id,
      receivedAt: received,
      recipient: recipient || null,
      reason: reason.slice(0, 500) || null,
      originalFrom: originalFrom || null,
      originalSubject: originalSubject || null,
      rescued,
    })
    .onConflictDoNothing();
}

export async function handleMessage(id: string, kind: FolderKind, received: Date, raw: Buffer) {
  const parsed = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  const contentType = parsed.headers.get('content-type') as { value?: string } | undefined;
  if (isBounce(firstAddress(parsed.from), contentType?.value ?? '')) {
    await handleBounce(id, received, parsed);
    return 'bounce';
  }
  if (kind === 'bounces-only') return null;
  if (parsed.messageId && (await gmailHasMessage(parsed.messageId))) return null;
  await gmailImport(raw);
  return 'imported';
}

/** Claims the run slot so two visitors never sync at the same time. */
async function claimRun(force: boolean) {
  await db.insert(schema.mailSync).values({ folder: RUN_KEY, syncedAt: new Date(0) }).onConflictDoNothing();
  const cutoff = new Date(Date.now() - (force ? 60_000 : THROTTLE_MS));
  const claimed = await db
    .update(schema.mailSync)
    .set({ syncedAt: new Date() })
    .where(and(eq(schema.mailSync.folder, RUN_KEY), lt(schema.mailSync.syncedAt, cutoff)))
    .returning();
  return claimed.length > 0;
}

async function folderState(path: string) {
  const [row] = await db.select().from(schema.mailSync).where(eq(schema.mailSync.folder, path));
  return row;
}

async function saveFolder(path: string, uidValidity: string, lastUid: number) {
  const now = new Date();
  await db
    .insert(schema.mailSync)
    .values({ folder: path, uidValidity, lastUid, syncedAt: now })
    .onConflictDoUpdate({ target: schema.mailSync.folder, set: { uidValidity, lastUid, syncedAt: now } });
}

async function syncFolder(client: ImapFlow, path: string, kind: FolderKind, budget: { left: number }) {
  let imported = 0;
  let bounces = 0;
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box || box.exists === 0) return { imported, bounces };
    const uidValidity = String(box.uidValidity);
    const state = await folderState(path);
    const fresh = !state || state.uidValidity !== uidValidity;
    const lastUid = fresh ? 0 : state.lastUid;

    const found = fresh
      ? await client.search({ since: new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000) }, { uid: true })
      : await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
    const uids = (found || []).filter((uid) => uid > lastUid).sort((a, b) => a - b);

    let done = lastUid;
    for (const uid of uids) {
      if (budget.left <= 0) break;
      const msg = await client.fetchOne(String(uid), { uid: true, internalDate: true, source: true }, { uid: true });
      if (!msg || !msg.source) {
        done = uid;
        continue;
      }
      const received = new Date(msg.internalDate ?? Date.now());
      if (Date.now() - received.getTime() < SETTLE_MS) break;
      budget.left--;
      const outcome = await handleMessage(`${path}:${uidValidity}:${uid}`, kind, received, msg.source);
      if (outcome === 'imported') imported++;
      if (outcome === 'bounce') bounces++;
      done = uid;
    }
    if (fresh || done !== lastUid) await saveFolder(path, uidValidity, done);
  } finally {
    lock.release();
  }
  return { imported, bounces };
}

/** Reads web.de and fills the gaps in Gmail. Throttled unless forced. */
export async function syncWebde({ force = false } = {}): Promise<SyncResult> {
  if (!webdeConfigured) return { ran: false, imported: 0, bounces: 0 };
  if (!(await claimRun(force))) return { ran: false, imported: 0, bounces: 0 };

  const client = new ImapFlow({
    host: HOST,
    port: 993,
    secure: true,
    auth: { user: USER, pass: PASSWORD as string },
    logger: false,
    socketTimeout: 60_000,
  });
  let imported = 0;
  let bounces = 0;
  try {
    await client.connect();
    const boxes = await client.list();
    const budget = { left: MAX_PER_RUN };
    for (const box of boxes) {
      const kind = folderKind(box);
      if (!kind) continue;
      const r = await syncFolder(client, box.path, kind, budget);
      imported += r.imported;
      bounces += r.bounces;
    }
    await db.update(schema.mailSync).set({ lastError: null }).where(eq(schema.mailSync.folder, RUN_KEY));
    return { ran: true, imported, bounces };
  } catch (err) {
    const message = describeError(err);
    console.error('[webde-sync]', err);
    await db.update(schema.mailSync).set({ lastError: message }).where(eq(schema.mailSync.folder, RUN_KEY));
    return { ran: true, imported, bounces, error: message };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

function describeError(err: unknown) {
  const e = err as { authenticationFailed?: boolean; code?: string; message?: string };
  if (e?.authenticationFailed) return 'Anmeldung bei web.de abgelehnt (Passwort falsch oder IMAP in web.de nicht eingeschaltet).';
  if (e?.code === 'ENOTFOUND' || e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT') return 'web.de ist gerade nicht erreichbar.';
  return `Abgleich fehlgeschlagen: ${e?.message ?? String(err)}`.slice(0, 300);
}

export type WebdeStatus = {
  configured: boolean;
  lastRun: Date | null;
  error: string | null;
  bounces: (typeof schema.mailBounce.$inferSelect)[];
};

/** What the backend shows: open bounces, last run, last error. */
export async function webdeStatus(): Promise<WebdeStatus> {
  if (!webdeConfigured) return { configured: false, lastRun: null, error: null, bounces: [] };
  const [run] = await db.select().from(schema.mailSync).where(eq(schema.mailSync.folder, RUN_KEY));
  const bounces = await db
    .select()
    .from(schema.mailBounce)
    .where(isNull(schema.mailBounce.dismissedAt))
    .orderBy(desc(schema.mailBounce.receivedAt));
  const lastRun = run && run.syncedAt.getTime() > 0 ? run.syncedAt : null;
  return { configured: true, lastRun, error: run?.lastError ?? null, bounces };
}

export async function dismissBounce(id: string) {
  await db
    .update(schema.mailBounce)
    .set({ dismissedAt: new Date() })
    .where(and(eq(schema.mailBounce.id, id), isNull(schema.mailBounce.dismissedAt)));
}
