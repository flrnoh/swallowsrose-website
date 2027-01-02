// Reads the backup file of Dominik's booking tool ("Sicherung herunterladen") and
// maps it onto our gigs, gig sheets and contacts. Pure, runs in the browser: the
// file itself never leaves the device, only what the user ticks is sent.
import type { Status } from './events';

type Raw = Record<string, unknown>;

export const GIG_LABELS = {
  city: 'Stadt', location: 'Venue', fee: 'Gage', contactName: 'Kontakt', contactEmail: 'Mail', contactPhone: 'Telefon', contractStatus: 'Vertrag',
} as const;
export const SHEET_LABELS = {
  loadIn: 'Load-in', soundcheck: 'Soundcheck', doors: 'Einlass', stageTime: 'Stagetime', setLength: 'Spielzeit', address: 'Adresse',
  parking: 'Parken', accommodation: 'Übernachtung', catering: 'Catering', backline: 'Backline', contactOnSite: 'Kontakt vor Ort', notes: 'Notizen im Gig-Sheet',
} as const;
type GigField = keyof typeof GIG_LABELS;
type SheetField = keyof typeof SHEET_LABELS;

export type Show = {
  day: string; // YYYY-MM-DD, '' if the tool has none
  title: string;
  toolStatus: string;
  status: Status;
  followUpAt: string | null;
  gig: Partial<Record<Exclude<GigField, 'fee'>, string>> & { fee?: number };
  sheet: Partial<Record<SheetField, string>>;
};
export type Venue = { name: string; kind: 'venue'; person: string; email: string; phone: string; instagram: string; city: string; notes: string; booking: boolean };

/** What the page knows about a gig that is already in the backend. */
export type Existing = { id: string; day: string; title: string; status: string; city: string; location: string; filled: string[] };

const STATUS: Record<string, Status> = {
  Idee: 'anfrage', Angefragt: 'anfrage', Option: 'angebot', Bestätigt: 'bestaetigt', Gespielt: 'gespielt', Abgesagt: 'abgesagt',
};
const CONTRACT: Record<string, string> = { Verschickt: 'verschickt', Unterschrieben: 'unterschrieben', 'Nur per Mail zugesagt': 'mail' };

// 'offen' is the tool's default for every select, i.e. "nothing entered".
const str = (v: unknown) => (typeof v === 'number' ? String(v) : typeof v === 'string' && v.trim() !== 'offen' ? v.trim() : '');
// The tool stores some names as "Venue, 94032 DE".
const short = (v: unknown) => str(v).replace(/, (\d{4,5} ?)?[A-Za-zÖ]{0,4}$/, '');
const join = (sep: string, ...parts: string[]) => parts.filter(Boolean).join(sep);
const line = (label: string, v: unknown, unit = '') => (str(v) ? `${label}: ${str(v)}${unit}` : '');
const compact = <T extends Raw>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as T;
export const fold = (t: string) => t.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function toShow(b: Raw): Show {
  const city = short(b.ort);
  const venue = short(b.name) === city ? '' : short(b.name);
  const fee = Math.round(Number(b.gage));
  const status = STATUS[str(b.status)] ?? 'anfrage';
  const day = str(b.datum);
  return {
    day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '',
    title: str(b.event) || venue || city || 'Gig',
    toolStatus: str(b.status) || 'Idee',
    status,
    followUpAt: (status === 'anfrage' || status === 'angebot') && /^\d{4}-\d{2}-\d{2}$/.test(str(b.nachfassen)) ? str(b.nachfassen) : null,
    gig: compact({
      city, location: venue, fee: fee > 0 ? fee : undefined,
      contactName: str(b.kontakt), contactEmail: str(b.mail), contactPhone: str(b.tel), contractStatus: CONTRACT[str(b.vertrag)] ?? '',
    }) as Show['gig'],
    sheet: compact({
      loadIn: str(b.loadin), soundcheck: str(b.soundcheck), doors: str(b.einlass), stageTime: str(b.buehne),
      setLength: str(b.setlaenge) && `${str(b.setlaenge)} Min.`,
      address: str(b.strasse), parking: str(b.parken),
      accommodation: join(', ', str(b.nacht), str(b.betten), str(b.nachtinfo)),
      catering: str(b.essen), backline: join(', ', str(b.backline), str(b.technik)),
      contactOnSite: join(', ', str(b.kontakt), str(b.tel)),
      // Money details go here and not into the gig notes: those end up in Google.
      notes: join(
        '\n',
        line('Veranstaltung', b.event), line('Ende', b.curfew), line('Deal', b.deal), line('Vereinbarung', b.dealinfo),
        line('Fahrtkostenzuschuss', b.fahrtgeld, ' €'), line('Eigene Kosten', b.kosten, ' €'), line('Zahlung', b.zahlung),
        line('Gästeliste', b.gaeste, ' Plätze'), line('Merch', b.merch), line('GEMA/AKM meldet', b.gema), str(b.notiz),
      ),
    }),
  };
}

// Order of the columns in the tool's venue rows.
const COLS = ['n', 'ort', 'plz', 'bl', 'str', 'typ', 'cap', 'cn', 'kont', 'mail', 'tel', 'web', 'soc', 'g', 'ev', 'sc', 'fest', 'note', 'url', 'pb', 'evu', 'id'];

function toVenue(row: unknown[], notes: Record<string, Raw>): Venue {
  const v = Object.fromEntries(COLS.map((c, i) => [c, row[i]])) as Raw;
  const own = notes[str(v.id)] ?? {};
  const mails = [str(own.mail), ...(Array.isArray(v.mail) ? v.mail.map(str) : [str(v.mail)])].filter(Boolean);
  const insta = str(v.soc).match(/instagram\.com\/([\w.]+)/i)?.[1];
  return {
    name: str(v.n), kind: 'venue', person: str(own.kontakt) || str(v.kont), email: mails[0] ?? '', phone: str(v.tel),
    instagram: insta ? `@${insta}` : '', city: str(v.ort),
    notes: join(
      ' · ',
      line('Kapazität', own.cap || v.cap), Array.isArray(v.g) ? v.g.map(str).join('/') : '',
      join(', ', str(v.str), join(' ', str(v.plz), str(v.ort))), str(v.web), str(own.text), 'aus Dominiks Booking-Tool, vor dem Anschreiben prüfen',
    ),
    booking: !!v.pb || !!str(own.kontakt),
  };
}

export function parseBackup(text: string): { shows: Show[]; venues: Venue[] } {
  let s: Raw;
  try {
    s = JSON.parse(text) as Raw;
  } catch {
    throw new Error('Die Datei ist keine Sicherung des Booking-Tools.');
  }
  if (s?.art !== 'booking-tool' || !Array.isArray(s.venues)) throw new Error('Die Datei ist keine Sicherung des Booking-Tools.');
  const notes = (s.venuenotizen ?? {}) as Record<string, Raw>;
  return {
    shows: Object.values((s.bookings ?? {}) as Record<string, Raw>).map(toShow).sort((a, b) => (a.day || '9').localeCompare(b.day || '9')),
    venues: s.venues.filter(Array.isArray).map((r) => toVenue(r, notes)).filter((v) => v.name),
  };
}

export type Match = { show: Show; gig: Existing | null; fills: string[]; unclear: boolean };

/** Pairs shows with gigs by day. Several gigs on one day: venue or city must agree. */
export function matchShows(shows: Show[], gigs: Existing[]): Match[] {
  const used = new Set<string>();
  return shows.map((show) => {
    const sameDay = gigs.filter((g) => show.day && g.day === show.day && g.status !== 'abgesagt' && !used.has(g.id));
    const names = [show.gig.location, show.gig.city].filter((n): n is string => !!n).map(fold);
    const agree = (g: Existing) => names.some((n) => fold(`${g.title} ${g.location} ${g.city}`).includes(n));
    const gig = sameDay.length === 1 ? sameDay[0] : (sameDay.find(agree) ?? null);
    if (gig) used.add(gig.id);
    const has = new Set(gig?.filled);
    const fills = [
      ...Object.keys(show.gig).filter((f) => !has.has(f)).map((f) => GIG_LABELS[f as GigField]),
      ...Object.keys(show.sheet).filter((f) => !has.has(`sheet.${f}`)).map((f) => SHEET_LABELS[f as SheetField]),
    ];
    return { show, gig, fills, unclear: !gig && sameDay.length > 1 };
  });
}
