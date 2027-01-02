// Shows from Dominik's booking tool → gigs + gig sheets. POST { items: ShowPick[] }
import type { APIRoute } from 'astro';
import { importShows, type ShowPick } from '../../../lib/booking-import';
import { json } from '../../../lib/crew';
import { requireUser } from '../../../lib/events';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const user = await requireUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);
  const body = (await request.json().catch(() => null)) as { items?: unknown } | null;
  if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 200) return json({ error: 'Nichts ausgewählt.' }, 400);
  const picks: ShowPick[] = body.items.map((i) => ({ eventId: typeof i?.eventId === 'string' ? i.eventId : null, show: i?.show }));
  try {
    return json(await importShows(picks, user.id));
  } catch (err) {
    console.error('[import-tool]', err);
    return json({ error: 'Übernehmen fehlgeschlagen. Bitte noch einmal versuchen, doppelt wird nichts angelegt.' }, 500);
  }
};
