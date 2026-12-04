import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { requireMailboxUser } from '../../../lib/mailbox';
import { createFolder, GoogleScopeError, isDriveId, SHARED } from '../../../lib/drive';

export const prerender = false;

// Create a subfolder (e.g. "Belege/2027") inside the current folder.
export const POST: APIRoute = async ({ request }) => {
  const user = await requireMailboxUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }
  const parent = String(body.parent ?? '');
  const name = String(body.name ?? '').replace(/[\r\n]/g, ' ').trim().slice(0, 120);
  if (!isDriveId(parent) || parent === SHARED.id) return json({ error: 'Bitte zuerst einen Ordner öffnen.' }, 400);
  if (!name) return json({ error: 'Name fehlt.' }, 400);

  try {
    await createFolder(parent, name);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof GoogleScopeError) return json({ error: 'Drive-Zugriff ist noch nicht freigeschaltet' }, 503);
    console.error('[drive/folder]', err);
    return json({ error: 'Ordner konnte nicht angelegt werden' }, 502);
  }
};
