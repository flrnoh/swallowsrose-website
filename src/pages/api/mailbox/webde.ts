import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { requireMailboxUser } from '../../../lib/mailbox';
import { dismissBounce, syncWebde, webdeConfigured } from '../../../lib/mailbox-webde';

export const prerender = false;

// Daily Vercel cron (vercel.json). Vercel sends "Bearer $CRON_SECRET".
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return json({ error: 'Kein Zugriff' }, 401);
  }
  return json(await syncWebde({ force: true }));
};

// From the backend: { action: 'sync' } after a page load (throttled),
// { action: 'dismiss', id } to tick off a delivery failure.
export const POST: APIRoute = async ({ request }) => {
  const user = await requireMailboxUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);
  if (!webdeConfigured) return json({ ran: false, imported: 0, bounces: 0 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }

  if (body.action === 'dismiss') {
    const id = String(body.id ?? '');
    if (!id) return json({ error: 'Eintrag fehlt' }, 400);
    await dismissBounce(id);
    return json({ ok: true });
  }
  if (body.action === 'sync') return json(await syncWebde());
  return json({ error: 'Unbekannte Aktion' }, 400);
};
