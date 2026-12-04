// Dokumente — the band's Google Drive (the info@ Workspace account) inside the
// crew backend. The backend signs in itself (google-auth.ts, same service
// account as the Postfach, scope `drive`), so nobody needs a Google login.
// Browse folders, download files, upload into the current folder, create
// folders. Deliberately no delete/rename/move: that stays in Google Drive.
// Access: everyone except Aushilfen (`sub`), like the Postfach.
// Without the Google env vars (local dev) a small demo tree is shown.
import { GoogleScopeError, googleAccessToken, googleConfigured } from './google-auth';

const SCOPE = 'https://www.googleapis.com/auth/drive';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';

/** Upload limit: Vercel caps request bodies at 4.5 MB. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// Demo tree only in local dev; in prod without the Google env the page says "nicht eingerichtet".
export const driveMode: 'google' | 'demo' | 'off' = googleConfigured ? 'google' : import.meta.env.DEV ? 'demo' : 'off';
function ensureReady() {
  if (driveMode === 'off') throw new Error('Dokumente sind noch nicht eingerichtet');
}

export type DriveItem = {
  id: string;
  name: string;
  isFolder: boolean;
  mimeType: string;
  size: number | null; // bytes; null for folders / Google Docs
  modifiedAt: string; // ISO
  kind: string; // short German label (Ordner, PDF, Tabelle …)
};

export type Crumb = { id: string; name: string };

export type FolderView = {
  folder: Crumb;
  crumbs: Crumb[]; // root … parent (excluding the folder itself)
  items: DriveItem[];
};

// Drive views at the top: "Meine Ablage" (root) and "Für mich freigegeben".
export const ROOT: Crumb = { id: 'root', name: 'Meine Ablage' };
export const SHARED: Crumb = { id: 'shared', name: 'Für mich freigegeben' };

/** Drive ids are URL-safe base64-ish; anything else is rejected before it reaches Google. */
export const isDriveId = (id: string) => /^[A-Za-z0-9_-]{1,200}$/.test(id);

export { GoogleScopeError };

// ── Labels ───────────────────────────────────────────────────────────────────
const GOOGLE_KIND: Record<string, string> = {
  'application/vnd.google-apps.document': 'Google Doc',
  'application/vnd.google-apps.spreadsheet': 'Google Tabelle',
  'application/vnd.google-apps.presentation': 'Google Präsentation',
  'application/vnd.google-apps.drawing': 'Google Zeichnung',
  'application/vnd.google-apps.form': 'Google Formular',
  'application/vnd.google-apps.shortcut': 'Verknüpfung',
};
function kindOf(mime: string, name: string) {
  if (mime === FOLDER) return 'Ordner';
  if (GOOGLE_KIND[mime]) return GOOGLE_KIND[mime];
  if (mime === 'application/pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'Bild';
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.startsWith('video/')) return 'Video';
  if (/sheet|excel|csv/.test(mime)) return 'Tabelle';
  if (/word|document|text/.test(mime)) return 'Dokument';
  if (/zip|compressed/.test(mime)) return 'Archiv';
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase() : '';
  return ext || 'Datei';
}

// Google-native files have no bytes; they are exported on download.
const EXPORTS: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': { mime: 'application/pdf', ext: 'pdf' },
  'application/vnd.google-apps.spreadsheet': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  },
  'application/vnd.google-apps.presentation': { mime: 'application/pdf', ext: 'pdf' },
  'application/vnd.google-apps.drawing': { mime: 'application/pdf', ext: 'pdf' },
};
export const canDownload = (mime: string) => mime !== FOLDER && (!mime.startsWith('application/vnd.google-apps.') || !!EXPORTS[mime]);

// ── Google transport ─────────────────────────────────────────────────────────
type GFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime: string;
  parents?: string[];
  shortcutDetails?: { targetId: string; targetMimeType: string };
};
const FIELDS = 'id,name,mimeType,size,modifiedTime,parents,shortcutDetails';
const ALL_DRIVES = 'supportsAllDrives=true';

async function g(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${await googleAccessToken(SCOPE)}`, ...init?.headers },
  });
  return res;
}
async function gJson<T>(path: string, init?: RequestInit): Promise<T | null> {
  const res = await g(path, init);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Drive-Anfrage fehlgeschlagen (${res.status}) ${await res.text()}`);
  return (await res.json()) as T;
}

function toItem(f: GFile): DriveItem {
  // Shortcuts behave like their target (folder → navigable, file → downloadable).
  const id = f.shortcutDetails?.targetId ?? f.id;
  const mimeType = f.shortcutDetails?.targetMimeType ?? f.mimeType;
  return {
    id,
    name: f.name,
    isFolder: mimeType === FOLDER,
    mimeType,
    size: f.size ? Number(f.size) : null,
    modifiedAt: f.modifiedTime,
    kind: kindOf(mimeType, f.name),
  };
}

const sortItems = (items: DriveItem[]) =>
  items.sort((a, b) => (a.isFolder === b.isFolder ? a.name.localeCompare(b.name, 'de') : a.isFolder ? -1 : 1));

async function googleList(q: string) {
  const items: DriveItem[] = [];
  let pageToken = '';
  for (let i = 0; i < 10; i++) {
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: '200',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      ...(pageToken ? { pageToken } : {}),
    });
    const data = await gJson<{ files: GFile[]; nextPageToken?: string }>(`${API}/files?${params}`);
    items.push(...(data?.files ?? []).map(toItem));
    if (!data?.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return sortItems(items);
}

const getMeta = (id: string) => gJson<GFile>(`${API}/files/${id}?fields=${FIELDS}&${ALL_DRIVES}`);

async function googleFolder(id: string): Promise<FolderView | null> {
  if (id === SHARED.id) {
    return { folder: SHARED, crumbs: [], items: await googleList('sharedWithMe and trashed = false') };
  }
  const meta = id === ROOT.id ? null : await getMeta(id);
  if (id !== ROOT.id && (!meta || meta.mimeType !== FOLDER)) return null;

  // Walk up the parents for the breadcrumb (bounded).
  const crumbs: Crumb[] = [];
  let parent = meta?.parents?.[0];
  for (let i = 0; i < 12 && parent; i++) {
    const p = await getMeta(parent);
    if (!p) break;
    if (!p.parents?.length) {
      crumbs.unshift(ROOT); // reached "Meine Ablage"
      break;
    }
    crumbs.unshift({ id: p.id, name: p.name });
    parent = p.parents[0];
  }
  // A folder shared with info@ whose parents info@ can't see → hang it under "Freigegeben".
  if (meta && crumbs[0]?.id !== ROOT.id) crumbs.unshift(SHARED);

  const items = await googleList(`'${id}' in parents and trashed = false`);
  return { folder: meta ? { id: meta.id, name: meta.name } : ROOT, crumbs, items };
}

async function googleSearch(text: string) {
  const safe = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return googleList(`name contains '${safe}' and trashed = false`);
}

async function googleDownload(id: string) {
  const meta = await getMeta(id);
  if (!meta || meta.mimeType === FOLDER) return null;
  const exp = EXPORTS[meta.mimeType];
  if (meta.mimeType.startsWith('application/vnd.google-apps.') && !exp) return null;
  const res = exp
    ? await g(`${API}/files/${id}/export?mimeType=${encodeURIComponent(exp.mime)}`)
    : await g(`${API}/files/${id}?alt=media&${ALL_DRIVES}`);
  if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (${res.status})`);
  const name = exp && !meta.name.toLowerCase().endsWith(`.${exp.ext}`) ? `${meta.name}.${exp.ext}` : meta.name;
  return { name, mimeType: exp?.mime ?? meta.mimeType, body: res.body as ReadableStream<Uint8Array> };
}

async function googleUpload(folderId: string, file: { name: string; type: string; data: Uint8Array }) {
  const boundary = `sr${crypto.randomUUID()}`;
  const meta = JSON.stringify({ name: file.name, parents: [folderId] });
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const body = Buffer.concat([Buffer.from(head), Buffer.from(file.data), Buffer.from(tail)]);
  const res = await g(`${UPLOAD_API}/files?uploadType=multipart&${ALL_DRIVES}&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!res.ok) throw new Error(`Upload fehlgeschlagen (${res.status}) ${await res.text()}`);
}

async function googleCreateFolder(parentId: string, name: string) {
  const res = await g(`${API}/files?${ALL_DRIVES}&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
  });
  if (!res.ok) throw new Error(`Ordner anlegen fehlgeschlagen (${res.status}) ${await res.text()}`);
}

// ── Demo transport (local dev, no Google env) ────────────────────────────────
const d = (days: number) => new Date(Date.now() - days * 86400e3).toISOString();
const DEMO: Record<string, { name: string; parent: string; mime: string; size?: number; at: string }> = {
  belege: { name: 'Belege', parent: 'root', mime: FOLDER, at: d(3) },
  'belege-2026': { name: '2026', parent: 'belege', mime: FOLDER, at: d(3) },
  're-backstage': { name: 'RE 2026-001 Backstage.pdf', parent: 'belege-2026', mime: 'application/pdf', size: 84_210, at: d(20) },
  'tanken-a9': { name: 'Tankbeleg A9.jpg', parent: 'belege-2026', mime: 'image/jpeg', size: 412_003, at: d(9) },
  vertraege: { name: 'Verträge', parent: 'root', mime: FOLDER, at: d(40) },
  'uncle-m': { name: 'Uncle M Bandvertrag.pdf', parent: 'vertraege', mime: 'application/pdf', size: 233_100, at: d(300) },
  kasse: { name: 'Kassenbuch 2025', parent: 'root', mime: 'application/vnd.google-apps.spreadsheet', at: d(60) },
  rider: { name: 'Tech Rider.pdf', parent: 'root', mime: 'application/pdf', size: 150_400, at: d(12) },
};
const demoItem = (id: string): DriveItem => {
  const f = DEMO[id];
  return { id, name: f.name, isFolder: f.mime === FOLDER, mimeType: f.mime, size: f.size ?? null, modifiedAt: f.at, kind: kindOf(f.mime, f.name) };
};
function demoFolder(id: string): FolderView | null {
  if (id === SHARED.id) return { folder: SHARED, crumbs: [], items: [] };
  if (id !== ROOT.id && DEMO[id]?.mime !== FOLDER) return null;
  const crumbs: Crumb[] = [];
  let p = id === ROOT.id ? null : DEMO[id].parent;
  while (p) {
    crumbs.unshift(p === ROOT.id ? ROOT : { id: p, name: DEMO[p].name });
    p = p === ROOT.id ? null : DEMO[p].parent;
  }
  const items = sortItems(Object.keys(DEMO).filter((k) => DEMO[k].parent === id).map(demoItem));
  return { folder: id === ROOT.id ? ROOT : { id, name: DEMO[id].name }, crumbs, items };
}

// ── Public API ───────────────────────────────────────────────────────────────
export async function getFolder(id: string) {
  ensureReady();
  return driveMode === 'google' ? googleFolder(id) : demoFolder(id);
}

export async function searchFiles(text: string) {
  ensureReady();
  if (driveMode === 'google') return googleSearch(text);
  const t = text.toLowerCase();
  return sortItems(Object.keys(DEMO).filter((k) => DEMO[k].name.toLowerCase().includes(t)).map(demoItem));
}

export async function downloadFile(id: string) {
  ensureReady();
  if (driveMode === 'google') return googleDownload(id);
  const f = DEMO[id];
  if (!f || f.mime === FOLDER) return null;
  const body = new Blob([`Demo-Datei: ${f.name}`]).stream() as ReadableStream<Uint8Array>;
  return { name: `${f.name}.txt`, mimeType: 'text/plain', body };
}

export async function uploadFile(folderId: string, file: { name: string; type: string; data: Uint8Array }) {
  ensureReady();
  if (driveMode === 'google') return googleUpload(folderId, file);
  DEMO[`up-${Date.now()}`] = { name: file.name, parent: folderId, mime: file.type || 'application/octet-stream', size: file.data.length, at: new Date().toISOString() };
}

export async function createFolder(parentId: string, name: string) {
  ensureReady();
  if (driveMode === 'google') return googleCreateFolder(parentId, name);
  DEMO[`dir-${Date.now()}`] = { name, parent: parentId, mime: FOLDER, at: new Date().toISOString() };
}
