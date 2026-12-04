import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { requireMailboxUser } from '../../../lib/mailbox';
import { downloadFile, GoogleScopeError, isDriveId } from '../../../lib/drive';

export const prerender = false;

// Files always download (octet-stream + attachment): nothing from Drive is ever
// rendered on our origin. Streamed straight through from Google.
export const GET: APIRoute = async ({ request, url }) => {
  const user = await requireMailboxUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);

  const id = url.searchParams.get('id') ?? '';
  if (!isDriveId(id)) return json({ error: 'Datei fehlt' }, 400);

  try {
    const file = await downloadFile(id);
    if (!file) return json({ error: 'Datei nicht gefunden' }, 404);
    return new Response(file.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    if (err instanceof GoogleScopeError) return json({ error: 'Drive-Zugriff ist noch nicht freigeschaltet' }, 503);
    console.error('[drive/file]', err);
    return json({ error: 'Datei konnte nicht geladen werden' }, 502);
  }
};
