// Drizzle schema for the member area.
//
// The four core tables (user/session/account/verification) are Better Auth's
// required models — column names follow Better Auth's Drizzle convention.
// We extend `user` with band-specific fields (role, instrument) plus invite
// bookkeeping (invitedAt/activatedAt) that we manage ourselves.
import { pgTable, text, timestamp, boolean, integer, unique } from 'drizzle-orm/pg-core';

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),

  // — Band-specific —
  // 'bandleader' | 'member' | 'sub'  (Rollen-Rechte kommen später drauf)
  role: text('role').notNull().default('member'),
  instrument: text('instrument'),
  // Gets a share of the Gagen-Split (management and stand-ins usually don't).
  sharesFee: boolean('shares_fee').notNull().default(false),
  // Invite bookkeeping: set when we seed/invite; activatedAt on first login.
  invitedAt: timestamp('invited_at'),
  activatedAt: timestamp('activated_at'),
  // Secret token for this member's personal iCal subscription feed.
  icalToken: text('ical_token').unique(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Shared band calendar. Public events also feed the marketing site's tour list.
export const event = pgTable('event', {
  id: text('id').primaryKey(),
  // 'gig' | 'probe' | 'sonstiges'
  type: text('type').notNull().default('sonstiges'),
  title: text('title').notNull(),
  startAt: timestamp('start_at').notNull(),
  endAt: timestamp('end_at'),
  allDay: boolean('all_day').notNull().default(false),
  location: text('location'),
  city: text('city'),
  ticketUrl: text('ticket_url'),
  notes: text('notes'),
  // Public events surface on swallowsrose.com's tour calendar.
  isPublic: boolean('is_public').notNull().default(false),
  // Booking pipeline (gigs): anfrage → angebot → bestaetigt → gespielt / abgesagt.
  // Non-gig events stay 'bestaetigt' (they're real dates, not inquiries).
  status: text('status').notNull().default('bestaetigt'),
  fee: integer('fee'), // Gage in whole euros
  contactName: text('contact_name'),
  contactEmail: text('contact_email'),
  contactPhone: text('contact_phone'),
  // Optional link into the address book (a booker/venue/festival). Free-text
  // contact fields above stay for ad-hoc entries; this is the structured link.
  contactId: text('contact_id').references(() => contact.id, { onDelete: 'set null' }),
  // Booking follow-up day 'YYYY-MM-DD' (Wiedervorlage); only used while the gig
  // is still an open inquiry/offer.
  followUpAt: text('follow_up_at'),
  // Day the last reminder mail for it went out (keeps the daily cron from nagging).
  followUpRemindedAt: text('follow_up_reminded_at'),
  // 'verschickt' | 'unterschrieben' | 'mail' (nur per Mail zugesagt); null = offen
  contractStatus: text('contract_status'),
  // Set for gigs taken over from the band's Google calendar: the id of that
  // existing entry. Null = our entry uses an id derived from ours (gcal.ts).
  gcalId: text('gcal_id').unique(),
  // Deterministic key for idempotent seeding (e.g. legacy tour dates); null for
  // member-created events.
  sourceKey: text('source_key').unique(),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Per-member availability for an event (gig/probe). One response per member.
export const availability = pgTable(
  'availability',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: text('status').notNull(), // 'ja' | 'vielleicht' | 'nein'
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.eventId, t.userId)],
);

// Bus planning per confirmed gig: where the van comes from (rented at the
// petrol station / a member's own), whether it was requested and whether it's
// free. One optional row per event; 'ja'/'nein' text so "not set" stays null.
export const busPlan = pgTable('bus_plan', {
  id: text('id').primaryKey(),
  eventId: text('event_id')
    .notNull()
    .unique()
    .references(() => event.id, { onDelete: 'cascade' }),
  source: text('source'), // 'tanke' | 'privat'
  requested: text('requested'), // 'ja' | 'nein'
  available: text('available'), // 'ja' | 'nein'
  notes: text('notes'), // wer / welcher Bus / Abholung …
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Day sheet for a confirmed gig — the load-in/schedule/logistics info the band
// needs on show day. One optional sheet per event (unique eventId).
export const gigSheet = pgTable('gig_sheet', {
  id: text('id').primaryKey(),
  eventId: text('event_id')
    .notNull()
    .unique()
    .references(() => event.id, { onDelete: 'cascade' }),
  // Schedule — free text (e.g. "16:00", "ab 17 Uhr", "TBC"); relative to the gig day.
  loadIn: text('load_in'),
  soundcheck: text('soundcheck'),
  doors: text('doors'),
  stageTime: text('stage_time'),
  setLength: text('set_length'),
  // Logistics
  address: text('address'), // full venue address for navigation
  parking: text('parking'),
  accommodation: text('accommodation'),
  catering: text('catering'),
  backline: text('backline'), // provided backline / tech
  // On-site contact (separate from the booking contact on the gig itself)
  contactOnSite: text('contact_on_site'),
  notes: text('notes'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Song library — the band's repertoire. Setlists are built from these rows.
export const song = pgTable('song', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  artist: text('artist'), // null = own song (Swallow's Rose); set for covers
  durationSeconds: integer('duration_seconds'), // null = unknown
  notes: text('notes'), // tuning, key, cues …
  active: boolean('active').notNull().default(true),
  // Deterministic key for idempotent seeding (album tracks); null for
  // member-added songs.
  sourceKey: text('source_key').unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// A named, ordered setlist — optionally tied to a gig (event).
export const setlist = pgTable('setlist', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Ordered songs within a setlist. position = 0-based order; a song may repeat.
export const setlistItem = pgTable('setlist_item', {
  id: text('id').primaryKey(),
  setlistId: text('setlist_id')
    .notNull()
    .references(() => setlist.id, { onDelete: 'cascade' }),
  songId: text('song_id')
    .notNull()
    .references(() => song.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  note: text('note'), // per-slot cue (e.g. "Ansage", "tune down")
});

// Shared band ledger — income (gigs, merch, invoices) and expenses. Amounts are
// stored in whole cents; `kind` carries the sign. Optionally tied to a gig.
export const financeEntry = pgTable('finance_entry', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(), // 'einnahme' | 'ausgabe'
  category: text('category').notNull().default('sonstiges'),
  title: text('title').notNull(),
  amountCents: integer('amount_cents').notNull(), // always positive
  method: text('method'), // 'sumup' | 'bar' | 'ueberweisung' | 'sonstiges'
  occurredAt: timestamp('occurred_at').notNull(),
  eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Shared contact directory — the band's address book: promoters (Veranstalter),
// venues, peer bands (support/networking), agencies, tech. A gig's booking
// contact can be looked up here. Purely backend; nothing leaks to the website.
export const contact = pgTable('contact', {
  id: text('id').primaryKey(),
  // Primary label: band/festival/venue name, or a person's name.
  name: text('name').notNull(),
  // 'veranstalter' | 'venue' | 'band' | 'agentur' | 'label' | 'technik' | 'sonstiges'
  kind: text('kind').notNull().default('sonstiges'),
  person: text('person'), // Ansprechpartner, if distinct from name
  email: text('email'),
  phone: text('phone'),
  instagram: text('instagram'), // handle or note (e.g. "Instagram", "@name")
  city: text('city'),
  notes: text('notes'), // free note ("Persönliche Komponente", welcher Gig …)
  // Deterministic key for idempotent seeding (legacy Drive lists); null for
  // member-added contacts.
  sourceKey: text('source_key').unique(),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Invoices — the band writes its own gig/merch invoices here (replacing the
// external SumUp invoicing app). The recipient is snapshotted onto the invoice
// so later address-book edits never rewrite billed history; an optional
// contactId keeps the live link. Optionally tied to a gig, and — once paid —
// booked into the finance ledger (financeEntryId, to avoid double-booking).
// taxMode is settable per invoice (Kleinunternehmer §19 vs. Regelbesteuerung).
export const invoice = pgTable('invoice', {
  id: text('id').primaryKey(),
  // Fortlaufende, eindeutige Rechnungsnummer (Pflichtangabe), z. B. "2026-001".
  number: text('number').notNull().unique(),
  // 'entwurf' | 'gestellt' | 'bezahlt' | 'storniert'
  status: text('status').notNull().default('entwurf'),
  // Recipient snapshot (immutable once billed) + optional live link to the book.
  recipientName: text('recipient_name').notNull(),
  recipientAddress: text('recipient_address'), // multi-line street / zip / city
  recipientEmail: text('recipient_email'),
  contactId: text('contact_id').references(() => contact.id, { onDelete: 'set null' }),
  eventId: text('event_id').references(() => event.id, { onDelete: 'set null' }),
  issueDate: timestamp('issue_date').notNull(),
  serviceDate: text('service_date'), // Leistungsdatum/-zeitraum, free text (Gig-Tag)
  dueDays: integer('due_days'), // Zahlungsziel in Tagen (null = kein explizites)
  // Steuer: 'kleinunternehmer' (§19 UStG, keine USt) | 'regel' (USt ausgewiesen).
  taxMode: text('tax_mode').notNull().default('kleinunternehmer'),
  taxRatePercent: integer('tax_rate_percent').notNull().default(0), // 0 / 7 / 19
  intro: text('intro'), // optionaler Einleitungstext über den Positionen
  notes: text('notes'), // Fußnotiz / Zahlungshinweis
  // Set when a paid invoice has been booked into the ledger (guards double-book).
  financeEntryId: text('finance_entry_id').references(() => financeEntry.id, { onDelete: 'set null' }),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Line items of an invoice. position = 0-based order; net unit price in cents,
// whole-unit quantity (line net = quantity × unitPriceCents, always exact).
export const invoiceItem = pgTable('invoice_item', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id')
    .notNull()
    .references(() => invoice.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  description: text('description').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitPriceCents: integer('unit_price_cents').notNull(),
});

// Who in the crew is handling a booking-mail thread. The mail itself lives in
// Gmail (see src/lib/mailbox.ts); only this assignment is ours.
export const mailThread = pgTable('mail_thread', {
  threadId: text('thread_id').primaryKey(),
  assigneeId: text('assignee_id').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// web.de rescue sync (src/lib/mailbox-webde.ts): how far each IMAP folder of
// swallowsrose@web.de has been read. folder '__run' holds the last run and its error.
export const mailSync = pgTable('mail_sync', {
  folder: text('folder').primaryKey(),
  uidValidity: text('uid_validity'),
  lastUid: integer('last_uid').notNull().default(0),
  syncedAt: timestamp('synced_at').notNull().defaultNow(),
  lastError: text('last_error'),
});

// Delivery failures found in the web.de mailbox ("konnte nicht zugestellt
// werden"), shown as a warning in the backend until someone ticks them off.
export const mailBounce = pgTable('mail_bounce', {
  id: text('id').primaryKey(),
  receivedAt: timestamp('received_at').notNull(),
  recipient: text('recipient'),
  reason: text('reason'),
  originalFrom: text('original_from'),
  originalSubject: text('original_subject'),
  // true = the original mail was copied into the Gmail inbox.
  rescued: boolean('rescued').notNull().default(false),
  dismissedAt: timestamp('dismissed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const schema = {
  user,
  session,
  account,
  verification,
  event,
  availability,
  gigSheet,
  busPlan,
  song,
  setlist,
  setlistItem,
  financeEntry,
  contact,
  invoice,
  invoiceItem,
  mailThread,
  mailSync,
  mailBounce,
};
