// Confirmed gigs → the band's shared Google Calendar (the one on everybody's
// phone). One-way: the backend is the source, edits made in Google are
// overwritten on the next save. Signs in like Postfach/Dokumente
// (google-auth.ts), scope `calendar.events`.
//
// The Google event id is derived from our event id, so nothing has to be stored
// and repeated syncs can never create duplicates. Only entries carrying our
// marker are ever changed or deleted; hand-made entries stay untouched until
// someone takes them over as a gig (importEntries), which links them via gcalId.
import { addDays, dayOf, today } from './dates';
import type { schema } from './db';
import { CONFIRMED_STATUSES, getEvent, importGig, listGigs } from './events';
import { GoogleScopeError, googleAccessToken, googleConfigured } from './google-auth';

type Gig = typeof schema.event.$inferSelect;

const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID?.trim();
const BASE = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR_ID ?? '')}/events`;
const MARKER = { key: 'srbBackend', value: 'gig' };
const DEFAULT_HOURS = 3; // Google needs an end; our gigs often have none
const TIMEOUT_MS = 8000;

export const gcalConfigured = googleConfigured && !!CALENDAR_ID;

/** Google ids allow a–v and 0–9; "srb" + the uuid's hex digits fits. */
export const googleEventId = (id: string) => `srb${id.replace(/-/g, '').toLowerCase()}`;

const gidOf = (g: Gig) => g.gcalId ?? googleEventId(g.id);
const belongs = (g: Gig) => g.type === 'gig' && CONFIRMED_STATUSES.includes(g.status as never);

/** Fee and contact data are deliberately left out. */
export function toGoogleEvent(g: Gig) {
  const start = dayOf(g.startAt);
  const end = g.endAt && g.endAt > g.startAt ? g.endAt : null;
  return {
    id: googleEventId(g.id),
    status: 'confirmed',
    summary: `Gig: ${g.title}`,
    location: [g.location, g.city].filter(Boolean).join(', '),
    description: [g.notes, g.ticketUrl && `Tickets: ${g.ticketUrl}`, `Gig-Sheet: https://swallowsrose.com/backend/gig-sheets#gig-${g.id}`]
      .filter(Boolean)
      .join('\n\n'),
    ...(g.allDay
      ? // All-day end is exclusive in Google.
        { start: { date: start }, end: { date: addDays(end ? dayOf(end) : start, 1) } }
      : {
          start: { dateTime: g.startAt.toISOString(), timeZone: 'Europe/Berlin' },
          end: { dateTime: (end ?? new Date(g.startAt.getTime() + DEFAULT_HOURS * 3_600_000)).toISOString(), timeZone: 'Europe/Berlin' },
        }),
    extendedProperties: { private: { [MARKER.key]: MARKER.value } },
  };
}

async function call(path: string, method = 'GET', body?: object) {
  return fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${await googleAccessToken(SCOPE)}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}
async function fail(res: Response): Promise<never> {
  throw new Error(`Google Kalender (${res.status}) ${await res.text()}`);
}

async function upsert(g: Gig, create = true) {
  const body = toGoogleEvent(g);
  if (g.gcalId) {
    // Taken over from Google: keep the description and address written there.
    const { id: _id, location: _l, description: _d, ...patch } = body;
    const res = await call(`/${encodeURIComponent(g.gcalId)}`, 'PATCH', patch);
    if (!res.ok && res.status !== 404) await fail(res);
    return;
  }
  // PUT also revives an entry we deleted earlier (e.g. abgesagt → bestätigt).
  let res = await call(`/${body.id}`, 'PUT', body);
  if (res.status === 404 && !create) return;
  if (res.status === 404) res = await call('', 'POST', body);
  if (!res.ok) await fail(res);
}
async function remove(gid: string) {
  const res = await call(`/${encodeURIComponent(gid)}`, 'DELETE');
  if (!res.ok && res.status !== 404 && res.status !== 410) await fail(res);
}

const explain = (err: unknown) =>
  err instanceof GoogleScopeError
    ? 'Der Kalender-Zugriff ist in der Google-Admin-Konsole noch nicht freigegeben.'
    : 'Google Kalender hat nicht geantwortet oder den Eintrag abgelehnt.';

/** Bring one event in line after a change. Never throws: our own save already
 *  worked, so a Google problem only yields a warning for the UI. After a delete
 *  the row is gone, so the caller passes the gcalId it had. */
export async function syncGig(id: string, gcalId?: string | null): Promise<{ calendarWarning?: string }> {
  if (!gcalConfigured) return {};
  try {
    const g = await getEvent(id);
    if (!g || !belongs(g)) await remove(g?.gcalId ?? gcalId ?? googleEventId(id));
    // Past shows are only updated, never added, so tidying up old gigs doesn't
    // fill everybody's calendar.
    else await upsert(g, dayOf(g.endAt ?? g.startAt) >= today());
    return {};
  } catch (err) {
    console.error('[gcal] Abgleich fehlgeschlagen:', err);
    return { calendarWarning: `Gespeichert, aber nicht in den Google Kalender übertragen. ${explain(err)}` };
  }
}

type GEvent = {
  id: string;
  summary?: string;
  recurringEventId?: string;
  location?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
};

const ours = (e: GEvent) => e.extendedProperties?.private?.[MARKER.key] === MARKER.value;
const startDay = (e: GEvent) => e.start?.date ?? (e.start?.dateTime ? dayOf(new Date(e.start.dateTime)) : '');

async function listUpcoming(now: string) {
  const all: GEvent[] = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ timeMin: `${now}T00:00:00Z`, singleEvents: 'true', orderBy: 'startTime', maxResults: '2500', ...(pageToken && { pageToken }) });
    const res = await call(`?${q}`);
    if (!res.ok) await fail(res);
    const data = (await res.json()) as { items?: GEvent[]; nextPageToken?: string };
    all.push(...(data.items ?? []));
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);
  return all;
}

/** Google's one-line address → venue + city ("Backstage, Reitknechtstr. 6, 80639 München, Deutschland"). */
export function splitLocation(text = '') {
  const parts = text.split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
  const zip = parts.map((p) => p.match(/^(?:[A-Z]{1,2}-)?\d{4,5}\s+(\D+)$/)?.[1].trim()).find(Boolean);
  const venue = parts[0] && !/^(?:[A-Z]{1,2}-)?\d{4,5}\s/.test(parts[0]) ? parts[0] : '';
  return { venue, city: zip ?? (parts.length === 2 && !/\d/.test(parts[1]) ? parts[1] : '') };
}

/** Hand-made entries not in the backend yet. Series (weekly rehearsal, birthdays) are left out. */
async function importable() {
  const now = today();
  const known = new Set((await listGigs()).map(gidOf));
  return (await listUpcoming(now)).filter((e) => !ours(e) && !known.has(e.id) && !e.recurringEventId && startDay(e) >= now);
}

export async function listImportable() {
  if (!gcalConfigured) return { error: 'Google Kalender ist noch nicht eingerichtet.' };
  try {
    return {
      items: (await importable()).map((e) => ({
        id: e.id,
        title: (e.summary ?? 'Ohne Titel').replace(/^gig:\s*/i, ''),
        day: startDay(e),
        ...splitLocation(e.location),
      })),
    };
  } catch (err) {
    console.error('[gcal] Lesen fehlgeschlagen:', err);
    return { error: explain(err) };
  }
}

export type ImportPick = { id: string; title: string; venue: string; city: string; isPublic: boolean };

/** Takes the picked entries over as confirmed gigs. Dates come from Google, not
 *  from the browser. The Google entry stays and is linked, so no duplicates. */
export async function importEntries(picks: ImportPick[], userId: string) {
  if (!gcalConfigured) return { error: 'Google Kalender ist noch nicht eingerichtet.' };
  try {
    const byId = new Map((await importable()).map((e) => [e.id, e]));
    let imported = 0;
    let warning = '';
    for (const p of picks) {
      const e = byId.get(p.id);
      if (!e) continue;
      const allDay = !!e.start?.date;
      // All-day end is exclusive in Google.
      const lastDay = allDay && e.end?.date ? addDays(e.end.date, -1) : '';
      const gig = await importGig(
        {
          type: 'gig',
          title: p.title.trim() || e.summary || 'Gig',
          startAt: allDay ? `${e.start!.date}T00:00:00Z` : e.start!.dateTime!,
          endAt: allDay ? (lastDay > e.start!.date! ? `${lastDay}T00:00:00Z` : null) : (e.end?.dateTime ?? null),
          allDay,
          location: p.venue,
          city: p.city,
          isPublic: p.isPublic,
          status: 'bestaetigt',
        },
        e.id,
        userId,
      );
      if (!gig) continue;
      imported++;
      warning = (await syncGig(gig.id)).calendarWarning ?? warning;
    }
    return { imported, ...(warning && { calendarWarning: warning }) };
  } catch (err) {
    console.error('[gcal] Übernahme fehlgeschlagen:', err);
    return { error: explain(err) };
  }
}

/** Full reconcile of upcoming gigs. Also reports hand-made entries that look
 *  like the same show, so someone can delete the duplicate. */
export async function syncAll(): Promise<{ error: string } | { synced: number; removed: number; duplicates: string[] }> {
  if (!gcalConfigured) return { error: 'Google Kalender ist noch nicht eingerichtet.' };
  try {
    const now = today();
    const gigs = (await listGigs()).filter((g) => belongs(g) && dayOf(g.endAt ?? g.startAt) >= now);
    const existing = await listUpcoming(now);

    for (let i = 0; i < gigs.length; i += 5) await Promise.all(gigs.slice(i, i + 5).map((g) => upsert(g)));

    const wanted = new Set(gigs.map(gidOf));
    const orphans = existing.filter((e) => ours(e) && !wanted.has(e.id) && startDay(e) >= now);
    for (const e of orphans) {
      await remove(e.id);
    }
    const foreign = existing.filter((e) => !ours(e) && !wanted.has(e.id));
    return { synced: gigs.length, removed: orphans.length, duplicates: findDuplicates(gigs, foreign) };
  } catch (err) {
    console.error('[gcal] Abgleich fehlgeschlagen:', err);
    return { error: explain(err) };
  }
}

/** Foreign entries on a gig day that mention its city, venue or title. */
export function findDuplicates(gigs: Gig[], foreign: GEvent[]) {
  const hits: string[] = [];
  for (const g of gigs) {
    const words = [g.city, g.location, g.title].filter((w): w is string => !!w && w.length > 2).map((w) => w.toLowerCase());
    for (const e of foreign) {
      const day = startDay(e);
      const text = `${e.summary ?? ''} ${e.location ?? ''}`.toLowerCase();
      if (day === dayOf(g.startAt) && words.some((w) => text.includes(w))) hits.push(`${e.summary ?? 'Ohne Titel'} (${day})`);
    }
  }
  return [...new Set(hits)];
}
