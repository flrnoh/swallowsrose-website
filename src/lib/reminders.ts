// Follow-up reminder mails: whoever created an inquiry gets a mail once its
// follow-up day is reached. One mail per person, at most every FOLLOW_UP_DAYS
// per gig as long as nobody reacts. Triggered by /api/cron/followups.
import { eq, inArray } from 'drizzle-orm';
import { addDays, dayOf, fmtShortDay, today } from './dates';
import { db, schema } from './db';
import { sendTextEmail } from './email';
import { FOLLOW_UP_DAYS, listGigs, OPEN_STATUSES } from './events';

type Gig = typeof schema.event.$inferSelect;
const BACKEND = 'https://swallowsrose.com/backend/gigs';

export function needsReminder(g: Gig, now = today()) {
  if (!OPEN_STATUSES.includes(g.status as never) || !g.followUpAt) return false;
  if (g.followUpAt > now || dayOf(g.startAt) < now) return false;
  const last = g.followUpRemindedAt;
  // Never reminded, postponed since the last mail, or that mail is a week old.
  return !last || last < g.followUpAt || addDays(last, FOLLOW_UP_DAYS) <= now;
}

export function reminderMail(name: string, gigs: Gig[]) {
  const lines = gigs.map((g) =>
    [
      `• ${g.title}${g.city ? `, ${g.city}` : ''} (${fmtShortDay(dayOf(g.startAt))})`,
      [g.contactName, g.contactEmail, g.contactPhone].filter(Boolean).join(' · '),
      `${BACKEND}#gig-${g.id}`,
    ]
      .filter(Boolean)
      .join('\n  '),
  );
  return {
    subject: gigs.length === 1 ? `Nachfassen: ${gigs[0].title}` : `Nachfassen: ${gigs.length} offene Anfragen`,
    text: `Servus ${name.split(' ')[0]},\n\nhier wäre es Zeit, mal nachzuhaken:\n\n${lines.join('\n\n')}\n\nSchon erledigt? Dann im Backend unter „Zu erledigen“ verschieben oder den Status ändern.`,
  };
}

/** Returns how many mails went out. One failing address doesn't stop the rest. */
export async function sendFollowUpReminders(now = today()) {
  const byUser = new Map<string, Gig[]>();
  for (const g of await listGigs()) {
    if (g.createdBy && needsReminder(g, now)) byUser.set(g.createdBy, [...(byUser.get(g.createdBy) ?? []), g]);
  }
  let sent = 0;
  let failed = 0;
  for (const [userId, gigs] of byUser) {
    try {
      const [member] = await db.select().from(schema.user).where(eq(schema.user.id, userId)).limit(1);
      if (!member) continue;
      await sendTextEmail({ to: member.email, ...reminderMail(member.name, gigs) });
      sent++;
      await db.update(schema.event).set({ followUpRemindedAt: now }).where(inArray(schema.event.id, gigs.map((g) => g.id)));
    } catch (err) {
      failed++;
      console.error('[reminders] Mail fehlgeschlagen:', err);
    }
  }
  return { sent, failed };
}
