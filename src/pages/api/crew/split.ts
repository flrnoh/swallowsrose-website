// Who gets a share of the Gagen-Split (bandleader only).
import type { APIRoute } from 'astro';
import { json, requireBandleader, setSharesFee } from '../../../lib/crew';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!(await requireBandleader(request.headers))) return json({ error: 'Kein Zugriff' }, 403);
  const body = (await request.json().catch(() => null)) as { userId?: unknown; sharesFee?: unknown } | null;
  if (typeof body?.userId !== 'string' || typeof body.sharesFee !== 'boolean') return json({ error: 'Ungültige Anfrage' }, 400);
  await setSharesFee(body.userId, body.sharesFee);
  return json({ ok: true });
};
