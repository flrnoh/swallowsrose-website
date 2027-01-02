// Server side of the booking tool import: fills empty fields of existing gigs,
// creates the ticked new ones. Never overwrites, never publishes.
import { GIG_LABELS, type Show } from './booking-tool';
import { dayOf, isDay } from './dates';
import { CONTRACTS, createEvent, getEvent, listGigs, OPEN_STATUSES, STATUSES, updateEvent, type EventInput } from './events';
import { syncGig } from './gcal';
import { getSheetsForEvents, saveGigSheet, SHEET_FIELDS, type GigSheetInput } from './gigsheets';

export type ShowPick = { eventId: string | null; show: Show };

const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 4000) : '');

/** The browser did the mapping, so take over known fields with sane values only. */
function clean(show: Partial<Show> | undefined) {
  const gig: Partial<EventInput> = {};
  for (const f of Object.keys(GIG_LABELS) as (keyof typeof GIG_LABELS)[]) {
    const v = show?.gig?.[f];
    if (f === 'fee') {
      if (typeof v === 'number' && v > 0 && v < 1_000_000) gig.fee = Math.round(v);
    } else if (f === 'contractStatus') {
      if (CONTRACTS.includes(v as never)) gig.contractStatus = v as EventInput['contractStatus'];
    } else if (text(v)) gig[f] = text(v);
  }
  const sheet: GigSheetInput = {};
  for (const f of SHEET_FIELDS) if (text(show?.sheet?.[f])) sheet[f] = text(show?.sheet?.[f]);
  return { gig, sheet };
}

export async function importShows(picks: ShowPick[], userId: string) {
  let filled = 0;
  let created = 0;
  let calendarWarning = '';
  const known = new Set((await listGigs()).map((g) => `${dayOf(g.startAt)} ${g.title}`));
  for (const p of picks) {
    const { gig, sheet } = clean(p.show);
    let id = p.eventId;
    if (id) {
      const row = await getEvent(id);
      if (row?.type !== 'gig') continue;
      const empty = Object.fromEntries(Object.entries(gig).filter(([f]) => row[f as keyof typeof row] == null || row[f as keyof typeof row] === ''));
      if (Object.keys(empty).length) await updateEvent(id, empty);
      const [old] = await getSheetsForEvents([id]);
      for (const f of SHEET_FIELDS) if (old?.[f]) delete sheet[f];
      filled++;
    } else {
      const { day, status, followUpAt } = p.show ?? {};
      const title = text(p.show?.title) || 'Gig';
      if (!isDay(day) || !STATUSES.includes(status)) continue;
      if (known.has(`${day} ${title}`)) continue; // sent twice
      known.add(`${day} ${title}`);
      id = await createEvent(
        {
          ...gig, type: 'gig', title, status, startAt: `${day}T00:00:00Z`, allDay: true, isPublic: false,
          followUpAt: OPEN_STATUSES.includes(status) && isDay(followUpAt) ? followUpAt : null,
        },
        userId,
      );
      created++;
    }
    if (Object.keys(sheet).length) await saveGigSheet(id, sheet);
    calendarWarning = (await syncGig(id)).calendarWarning ?? calendarWarning;
  }
  return { filled, created, ...(calendarWarning && { calendarWarning }) };
}
