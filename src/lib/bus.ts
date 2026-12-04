// Bus-Planer — per confirmed gig: where the van comes from (Tanke = rented at
// the petrol station, Privat = a member's own), whether it was requested and
// whether it's available. Any logged-in member may edit. Powers /backend/bus
// and /api/bus/save. Rein Backend, nichts davon leakt auf die Website.
import { inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db, schema } from './db';

export const BUS_SOURCES = [
  { value: 'tanke', label: 'Tanke' },
  { value: 'privat', label: 'Privat' },
] as const;
export const YES_NO = ['ja', 'nein'] as const;

export type BusInput = {
  source?: string | null;
  requested?: string | null;
  available?: string | null;
  notes?: string | null;
};

const SOURCE_VALUES = new Set<string>(BUS_SOURCES.map((s) => s.value));
const YN = new Set<string>(YES_NO);

/** Only known values survive; anything else (incl. '') clears the field. */
function clean(input: BusInput) {
  const row: Record<string, string | null> = {};
  if ('source' in input) row.source = input.source && SOURCE_VALUES.has(input.source) ? input.source : null;
  if ('requested' in input) row.requested = input.requested && YN.has(input.requested) ? input.requested : null;
  if ('available' in input) row.available = input.available && YN.has(input.available) ? input.available : null;
  if ('notes' in input) {
    const n = typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : '';
    row.notes = n || null;
  }
  return row;
}

export async function getBusPlansForEvents(eventIds: string[]) {
  if (eventIds.length === 0) return [];
  return db.select().from(schema.busPlan).where(inArray(schema.busPlan.eventId, eventIds));
}

/** Partial upsert — one row per event; only the fields sent are changed. */
export async function saveBusPlan(eventId: string, input: BusInput) {
  const row = clean(input);
  await db
    .insert(schema.busPlan)
    .values({ id: randomUUID(), eventId, ...row, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.busPlan.eventId,
      set: { ...row, updatedAt: new Date() },
    });
}
