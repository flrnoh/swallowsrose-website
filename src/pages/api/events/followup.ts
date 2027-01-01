import type { APIRoute } from 'astro';
import { requireUser, setFollowUp } from '../../../lib/events';
import { addDays, today } from '../../../lib/dates';
import { json } from '../../../lib/crew';

export const prerender = false;

// days = 7 → remind again in a week; days = null → no more reminders.
export const POST: APIRoute = async ({ request }) => {
  const user = await requireUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }

  const id = String(body.id ?? '');
  if (!id) return json({ error: 'Gig fehlt.' }, 400);
  const days = body.days;
  if (days !== null && !(Number.isInteger(days) && (days as number) > 0 && (days as number) <= 365)) {
    return json({ error: 'Ungültiger Zeitraum.' }, 400);
  }

  await setFollowUp(id, days === null ? null : addDays(today(), days as number));
  return json({ ok: true });
};
