// Festival season knowledge for a contact — shared by the tour generator and
// the Streckensuche. Source: src/data/festivals.json (sourceKey → month …), see
// scripts/build-festivals.mjs. `verified` = Monat + Indoor/Outdoor gegen die
// Festivalseite geprüft; sonst heuristisch („~ geschätzt").
import festivals from '../data/festivals.json';

type Fest = { month: number; outdoor: boolean; verified: boolean; window?: string };
const FEST = festivals as Record<string, Fest>;

export function seasonOf(c: { name: string; kind: string; sourceKey: string | null }) {
  const f = c.sourceKey ? FEST[c.sourceKey] : undefined;
  // Saisongebunden = echtes Festival ODER Name sieht nach Open-Air/Festival aus.
  // Viele Festivals stecken in der DB als kind:'veranstalter' (Booking-Kontakt) —
  // ohne Namens-Erkennung würden sie den Saison-Filter umgehen und im Winter
  // auftauchen. `looksOpenAir` = sicher draußen (nie Nov–Feb).
  const looksOpenAir = /open ?-?air|openair/i.test(c.name);
  const looksFestival = looksOpenAir || /festival|\bfest\b|\brock (?:am|im|un(?:ter|d)|gegen)\b|umsonst.*drau/i.test(c.name);
  return {
    // month=null → Termin unbekannt.
    month: f ? f.month : null,
    outdoor: f ? f.outdoor : looksOpenAir ? true : null,
    verified: f ? f.verified : false,
    window: f?.window ?? '',
    seasonal: c.kind === 'festival' || looksFestival,
  };
}
