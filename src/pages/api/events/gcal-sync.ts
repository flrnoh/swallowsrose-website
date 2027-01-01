import type { APIRoute } from 'astro';
import { requireUser } from '../../../lib/events';
import { syncAll } from '../../../lib/gcal';
import { json } from '../../../lib/crew';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const user = await requireUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);
  const result = await syncAll();
  return json(result, 'error' in result ? 502 : 200);
};
