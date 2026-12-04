import type { APIRoute } from 'astro';
import { requireUser } from '../../../lib/events';
import { saveBusPlan, type BusInput } from '../../../lib/bus';
import { json } from '../../../lib/crew';

export const prerender = false;

// Partial update of one gig's bus plan (any logged-in member).
export const POST: APIRoute = async ({ request }) => {
  const user = await requireUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }

  const eventId = String(body.eventId ?? '');
  if (!eventId) return json({ error: 'Termin fehlt.' }, 400);

  const input: BusInput = {};
  for (const k of ['source', 'requested', 'available', 'notes'] as const) {
    if (k in body) input[k] = body[k] == null ? null : String(body[k]);
  }

  try {
    await saveBusPlan(eventId, input);
    return json({ ok: true });
  } catch (e) {
    console.error('[bus]', e);
    return json({ error: 'Konnte nicht speichern.' }, 500);
  }
};
