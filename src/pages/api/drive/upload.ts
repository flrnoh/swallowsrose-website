import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { requireMailboxUser } from '../../../lib/mailbox';
import { GoogleScopeError, isDriveId, MAX_UPLOAD_BYTES, SHARED, uploadFile } from '../../../lib/drive';

export const prerender = false;

// Upload one or more files (multipart/form-data: folder + files) into a folder.
export const POST: APIRoute = async ({ request }) => {
  const user = await requireMailboxUser(request.headers);
  if (!user) return json({ error: 'Kein Zugriff' }, 403);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }
  const folder = String(form.get('folder') ?? '');
  if (!isDriveId(folder) || folder === SHARED.id) return json({ error: 'Bitte zuerst einen Ordner öffnen.' }, 400);

  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return json({ error: 'Keine Datei ausgewählt.' }, 400);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_UPLOAD_BYTES) return json({ error: 'Zusammen höchstens 4 MB pro Upload.' }, 413);

  try {
    for (const f of files) {
      const name = f.name.replace(/[\r\n]/g, ' ').slice(0, 200) || 'Upload';
      await uploadFile(folder, { name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) });
    }
    return json({ ok: true, count: files.length });
  } catch (err) {
    if (err instanceof GoogleScopeError) return json({ error: 'Drive-Zugriff ist noch nicht freigeschaltet' }, 503);
    console.error('[drive/upload]', err);
    return json({ error: 'Hochladen fehlgeschlagen' }, 502);
  }
};
