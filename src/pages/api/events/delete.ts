import type { APIRoute } from 'astro';
import { requireUser, deleteEvent, getEvent } from '../../../lib/events';
import { syncGig } from '../../../lib/gcal';
import { json } from '../../../lib/crew';

export const prerender = false;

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
  if (!id) return json({ error: 'Termin fehlt.' }, 400);

  const event = await getEvent(id);
  await deleteEvent(id);
  return json({ ok: true, ...(await syncGig(id, event?.gcalId)) });
};
