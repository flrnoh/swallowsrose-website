// Gmail REST transport for the booking inbox. A service account with
// domain-wide delegation acts as the Workspace mailbox, so there is no OAuth
// consent flow and no extra Workspace licence. Scope: gmail.modify. Sign-in
// (Workload Identity Federation, no key anywhere) lives in google-auth.ts.
import { googleAccessToken, googleConfigured, WORKSPACE_USER } from './google-auth';
import MailComposer from 'nodemailer/lib/mail-composer';
import type {
  MailAttachment,
  MailMessage,
  MailThread,
  MailTransport,
  MailView,
  OutgoingMail,
  ThreadSummary,
} from './mailbox';
import { BOOKING_ADDRESS, BOOKING_FROM, WEBDE_ADDRESS, displayName, isOwnAddress } from './mailbox-address';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const PAGE_SIZE = 20;

const MAILBOX_USER = WORKSPACE_USER;

export const gmailConfigured = googleConfigured;

// Folders come from Gmail labels; booking mail is picked by its headers. The
// band writes from both info@ and booking@, so both count. Automated mail from
// Google and Canva (invoices, sign-in alerts) stays out of the crew's view.
const VIEW_LABELS: Partial<Record<MailView, string>> = { inbox: 'INBOX', sent: 'SENT', spam: 'SPAM' };
const DONE_QUERY = '-in:inbox -in:spam -in:trash -in:sent';

const SCOPE_HEADERS = ['To', 'Cc', 'From', 'Delivered-To', 'X-Forwarded-To'];
const SUMMARY_HEADERS = ['Subject', 'Date', ...SCOPE_HEADERS];
const BOOKING_PATTERN = new RegExp(
  [BOOKING_ADDRESS, WEBDE_ADDRESS, MAILBOX_USER].map((address) => address.replace(/\./g, '\\.')).join('|'),
  'i',
);
const AUTOMATED_SENDER = /@([\w-]+\.)*(google\.com|canva\.com)>?\s*$/i;

type GmailHeader = { name: string; value: string };
type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: GmailPart[];
};
type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
};
type GmailThread = { id: string; snippet?: string; messages?: GmailMessage[] };

const accessToken = () => googleAccessToken(SCOPE);

async function api<T>(path: string, init?: RequestInit): Promise<T | null> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Gmail-Anfrage fehlgeschlagen (${res.status})`);
  return (await res.json()) as T;
}

function headerOf(part: GmailPart | undefined, name: string) {
  return part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
}

function isBookingMessage(message: GmailMessage) {
  return SCOPE_HEADERS.some((name) => BOOKING_PATTERN.test(headerOf(message.payload, name)));
}

function isBookingThread(thread: GmailThread) {
  const messages = thread.messages ?? [];
  return messages.some(isBookingMessage) && !messages.every((m) => AUTOMATED_SENDER.test(headerOf(m.payload, 'From')));
}

function hasLabel(thread: GmailThread, label: string) {
  return (thread.messages ?? []).some((m) => m.labelIds?.includes(label));
}

function metadataQuery(headers: string[]) {
  return `format=metadata&${headers.map((h) => `metadataHeaders=${h}`).join('&')}`;
}

function summarize(thread: GmailThread): ThreadSummary {
  const messages = thread.messages ?? [];
  const last = messages[messages.length - 1];
  // Show the outside party: the newest foreign sender, else who we wrote to.
  const foreign = [...messages].reverse().find((m) => !isOwnAddress(headerOf(m.payload, 'From')));
  const counterpart = foreign
    ? headerOf(foreign.payload, 'From')
    : `An: ${displayName(headerOf(last?.payload, 'To'))}`;
  return {
    id: thread.id,
    subject: headerOf(messages[0]?.payload, 'Subject') || '(kein Betreff)',
    from: displayName(counterpart),
    date: Number(last?.internalDate ?? 0),
    snippet: last?.snippet ?? thread.snippet ?? '',
    unread: hasLabel(thread, 'UNREAD'),
    count: messages.length,
  };
}

function collectParts(part: GmailPart | undefined, into: GmailPart[] = []) {
  if (!part) return into;
  into.push(part);
  part.parts?.forEach((child) => collectParts(child, into));
  return into;
}

function decodeBody(part: GmailPart | undefined) {
  return part?.body?.data ? Buffer.from(part.body.data, 'base64url').toString('utf8') : '';
}

function toMessage(message: GmailMessage): MailMessage {
  const parts = collectParts(message.payload);
  const attachments: MailAttachment[] = parts
    .filter((p) => p.body?.attachmentId)
    .map((p) => ({
      id: p.body?.attachmentId ?? '',
      messageId: message.id,
      name: p.filename || 'anhang',
      size: p.body?.size ?? 0,
    }));
  const from = headerOf(message.payload, 'From');
  return {
    id: message.id,
    from,
    to: headerOf(message.payload, 'To'),
    cc: headerOf(message.payload, 'Cc'),
    date: Number(message.internalDate ?? 0),
    subject: headerOf(message.payload, 'Subject'),
    rfcId: headerOf(message.payload, 'Message-ID'),
    replyTo: headerOf(message.payload, 'Reply-To'),
    references: headerOf(message.payload, 'References'),
    text: decodeBody(parts.find((p) => p.mimeType === 'text/plain' && !p.body?.attachmentId)),
    html: decodeBody(parts.find((p) => p.mimeType === 'text/html' && !p.body?.attachmentId)),
    attachments,
    own: isOwnAddress(from),
  };
}

async function loadScoped(id: string, query: string) {
  const thread = await api<GmailThread>(`/threads/${encodeURIComponent(id)}?${query}`);
  return thread && isBookingThread(thread) ? thread : null;
}

export const gmailTransport: MailTransport = {
  async listThreads(view, search, pageToken) {
    const term = search.trim();
    const params = new URLSearchParams({ maxResults: String(PAGE_SIZE), includeSpamTrash: 'true' });
    const label = VIEW_LABELS[view];
    if (label) params.set('labelIds', label);
    const query = `${label ? '' : DONE_QUERY} ${term}`.trim();
    if (query) params.set('q', query);
    if (pageToken) params.set('pageToken', pageToken);

    const list = await api<{ threads?: { id: string }[]; nextPageToken?: string }>(`/threads?${params}`);
    const threads = await Promise.all(
      (list?.threads ?? []).map((t) => api<GmailThread>(`/threads/${t.id}?${metadataQuery(SUMMARY_HEADERS)}`)),
    );
    const booking = threads.filter((t): t is GmailThread => !!t && isBookingThread(t));
    return {
      threads: booking
        .map(summarize)
        .sort((a, b) => b.date - a.date),
      nextPageToken: list?.nextPageToken ?? null,
    };
  },

  async getThread(id) {
    const thread = await loadScoped(id, 'format=full');
    if (!thread) return null;
    const messages = (thread.messages ?? []).map(toMessage);
    return {
      id: thread.id,
      subject: messages[0]?.subject || '(kein Betreff)',
      inInbox: hasLabel(thread, 'INBOX'),
      inSpam: hasLabel(thread, 'SPAM'),
      unread: hasLabel(thread, 'UNREAD'),
      messages,
    } satisfies MailThread;
  },

  async send(mail: OutgoingMail) {
    const composer = new MailComposer({
      from: BOOKING_FROM,
      to: mail.to,
      cc: mail.cc || undefined,
      subject: mail.subject,
      text: mail.text,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      attachments: mail.files,
    });
    const raw = (await composer.compile().build()).toString('base64url');
    await api('/messages/send', {
      method: 'POST',
      body: JSON.stringify({ raw, threadId: mail.threadId }),
    });
  },

  async modify(id, add, remove) {
    if (!(await loadScoped(id, metadataQuery(SCOPE_HEADERS)))) throw new Error('Unterhaltung nicht gefunden');
    await api(`/threads/${encodeURIComponent(id)}/modify`, {
      method: 'POST',
      body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }),
    });
  },

  async attachment(messageId, attachmentId) {
    const message = await api<GmailMessage>(
      `/messages/${encodeURIComponent(messageId)}?${metadataQuery(SCOPE_HEADERS)}`,
    );
    if (!message) return null;
    // A thread may mix in a reply without the booking address, so check it whole.
    if (!(await loadScoped(message.threadId, metadataQuery(SCOPE_HEADERS)))) return null;
    const data = await api<{ data: string }>(
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
    return data ? Buffer.from(data.data, 'base64url') : null;
  },
};

// — web.de rescue (src/lib/mailbox-webde.ts) —

/** True if Gmail already holds a message with this Message-ID (any folder). */
export async function gmailHasMessage(rfcId: string) {
  const id = rfcId.trim().replace(/^<|>$/g, '');
  if (!id) return false;
  const params = new URLSearchParams({ q: `rfc822msgid:${id}`, includeSpamTrash: 'true', maxResults: '1' });
  const list = await api<{ messages?: { id: string }[] }>(`/messages?${params}`);
  return (list?.messages?.length ?? 0) > 0;
}

/**
 * Copies a raw mail into the Gmail inbox as unread. Gmail's spam filter still
 * runs, so junk lands in Spam. The extra header keeps it in the crew's view
 * (SCOPE_HEADERS) and marks where it came from.
 */
export async function gmailImport(raw: Buffer) {
  const marked = Buffer.concat([
    Buffer.from(`X-Forwarded-To: ${WEBDE_ADDRESS}\r\nX-Swallowsrose-Rescued: web.de\r\n`),
    raw,
  ]);
  const boundary = `srb-${crypto.randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify({ labelIds: ['INBOX', 'UNREAD'] }) +
        `\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`,
    ),
    marked,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const params = new URLSearchParams({ uploadType: 'multipart', internalDateSource: 'dateHeader' });
  const res = await fetch(`https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/import?${params}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`Gmail-Import fehlgeschlagen (${res.status})`);
}
