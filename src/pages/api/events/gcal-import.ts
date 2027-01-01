// Hand-made entries of the band's Google calendar → confirmed gigs.
// GET lists what isn't in the backend yet, POST { items } takes the picked ones over.
import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { requireUser } from '../../../lib/events';
import { importEntries, listImportable, type ImportPick } from '../../../lib/gcal';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  if (!(await requireUser(request.headers))) return json({ error: 'Kein Zugriff' }, 403);
  const result = await listImportable();
  return json(result, 'error' in result ? 502 : 200);
};

export const POST: APIRoute = async ({ request }) => {
  const user = await requireUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);
  const body = (await request.json().catch(() => null)) as { items?: unknown } | null;
  if (!Array.isArray(body?.items) || !body.items.length) return json({ error: 'Nichts ausgewählt.' }, 400);
  const picks: ImportPick[] = body.items.map((i) => ({
    id: String(i?.id ?? ''),
    title: String(i?.title ?? ''),
    venue: String(i?.venue ?? ''),
    city: String(i?.city ?? ''),
    isPublic: i?.isPublic === true,
  }));
  const result = await importEntries(picks, user.id);
  return json(result, 'error' in result ? 502 : 200);
};
