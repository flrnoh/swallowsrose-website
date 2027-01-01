// "Zu erledigen" for the booking pipeline: who to chase, what is missing before
// the next shows, which free days between two shows could take another gig.
// Pure function over the gigs + their sheets; nothing is stored.
import { addDays, dayOf, daysBetween, fmtShortDay, today } from './dates';
import type { schema } from './db';
import { listGigs, OPEN_STATUSES } from './events';
import { getSheetsForEvents } from './gigsheets';

type Gig = typeof schema.event.$inferSelect;
type Sheet = typeof schema.gigSheet.$inferSelect;

export type Todo = {
  kind: 'nachfassen' | 'vorbei' | 'gespielt' | 'fehlt' | 'luecke';
  text: string;
  ids: string[]; // affected gigs
  href?: string;
};

const PREP_DAYS = 30; // start nagging about missing details
const HOME = 'Bodenmais';

/** Link into the Streckensuche for one free day. */
export const routeHref = (from: string, to: string, day: string) =>
  `/backend/tourplaner/strecke?${new URLSearchParams({ von: from, nach: to, tag: day })}`;

const isLiveShow = (g: Gig, now: string) => g.status === 'bestaetigt' && dayOf(g.startAt) >= now;

/** "Show davor/danach suchen": towards the neighbouring show if it's 2–4 days
 *  away, otherwise from/to home. Null without a city. */
export function neighbourLinks(gig: Gig, gigs: Gig[], now = today()) {
  if (!gig.city || !isLiveShow(gig, now)) return null;
  const day = dayOf(gig.startAt);
  const others = gigs.filter((g) => g.id !== gig.id && g.city && isLiveShow(g, now));
  const gap = (g: Gig) => daysBetween(day, dayOf(g.startAt));
  const next = others.filter((g) => gap(g) >= 2 && gap(g) <= 4).sort((a, b) => gap(a) - gap(b))[0];
  const prev = others.filter((g) => gap(g) <= -2 && gap(g) >= -4).sort((a, b) => gap(b) - gap(a))[0];
  const taken = (d: string) => gigs.some((g) => isLiveShow(g, now) && dayOf(g.startAt) === d);
  const before = addDays(day, -1);
  const after = addDays(day, 1);
  return {
    before: before < now || taken(before) ? null : routeHref(prev?.city ?? HOME, gig.city, before),
    after: taken(after) ? null : routeHref(gig.city, next?.city ?? HOME, after),
  };
}

export function buildTodos(gigs: Gig[], sheets: Sheet[], now = today()): Todo[] {
  const todos: Todo[] = [];
  const sheetOf = new Map(sheets.map((s) => [s.eventId, s]));
  const label = (g: Gig) => `${g.title} (${fmtShortDay(dayOf(g.startAt))})`;

  for (const g of gigs) {
    if (!OPEN_STATUSES.includes(g.status as never)) continue;
    if (dayOf(g.startAt) < now) {
      todos.push({ kind: 'vorbei', ids: [g.id], text: `${label(g)} ist vorbei, steht aber noch als offen: Status prüfen`, href: `#gig-${g.id}` });
    } else if (g.followUpAt && g.followUpAt <= now) {
      todos.push({ kind: 'nachfassen', ids: [g.id], text: `Nachfassen: ${label(g)}`, href: `#gig-${g.id}` });
    }
  }

  // One line for all of them, so old tour dates don't flood the list.
  const played = gigs.filter((g) => g.status === 'bestaetigt' && dayOf(g.startAt) < now);
  if (played.length) {
    todos.push({
      kind: 'gespielt',
      ids: played.map((g) => g.id),
      text: played.length === 1 ? `${label(played[0])} ist vorbei` : `${played.length} bestätigte Shows sind vorbei`,
    });
  }

  const live = gigs.filter((g) => isLiveShow(g, now)).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  for (const g of live) {
    if (daysBetween(now, dayOf(g.startAt)) > PREP_DAYS) continue;
    const s = sheetOf.get(g.id);
    if (!g.contractStatus) {
      todos.push({ kind: 'fehlt', ids: [g.id], text: `${label(g)}: Vertrag ist noch offen`, href: `#gig-${g.id}` });
    }
    const missing = [
      !s?.accommodation && 'Übernachtung',
      !s?.loadIn && 'Ankunftszeit',
      !s?.contactOnSite && !g.contactPhone && 'Kontakt vor Ort',
    ].filter(Boolean);
    if (missing.length) {
      todos.push({ kind: 'fehlt', ids: [g.id], text: `${label(g)}: im Gig-Sheet fehlt ${missing.join(', ')}`, href: `/backend/gig-sheets#gig-${g.id}` });
    }
  }

  live.forEach((g, i) => {
    const n = live[i + 1];
    if (!n?.city || !g.city) return;
    const gap = daysBetween(dayOf(g.startAt), dayOf(n.startAt));
    if (gap < 2 || gap > 4) return;
    todos.push({
      kind: 'luecke',
      ids: [g.id, n.id],
      text: `Frei zwischen ${label(g)} und ${label(n)}: Show dazwischen suchen`,
      href: routeHref(g.city, n.city, addDays(dayOf(g.startAt), 1)),
    });
  });
  return todos;
}

export async function listTodos(gigs?: Gig[]) {
  const all = gigs ?? (await listGigs());
  const live = all.filter((g) => isLiveShow(g, today()));
  return buildTodos(all, await getSheetsForEvents(live.map((g) => g.id)));
}
