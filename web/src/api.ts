// Cliente HTTP. Las reglas viven en el servidor: aquí solo se envía y se muestran sus mensajes.
const TERM_KEY = 'ryyco-pos-terminal';
function readTerminal() {
  try {
    let t = localStorage.getItem(TERM_KEY);
    if (!t) { t = 'Equipo ' + Math.random().toString(36).slice(2, 6).toUpperCase(); localStorage.setItem(TERM_KEY, t) }
    return t;
  } catch { return 'Equipo web' }
}
export let terminal = readTerminal();
export function setTerminal(name: string) { terminal = name.trim().slice(0, 40) || terminal; try { localStorage.setItem(TERM_KEY, terminal) } catch { /* sin almacenamiento */ } }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, any> = {}) { super(message) }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn }

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + url, {
      method, credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-pos': '1', 'x-terminal': terminal },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Sin conexión con el servidor. Revisa internet e intenta de nuevo.');
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  if (!res.ok) {
    const e = json?.error || {};
    if (res.status === 401 && !url.startsWith('/public')) onUnauthorized();
    const { code, message, ...extra } = e;
    throw new ApiError(res.status, code || 'ERROR', message || 'No se pudo completar la acción', extra);
  }
  return json as T;
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

/** Reduce una foto antes de subirla (máx. 1200 px, JPEG). */
export async function fileToDataUrl(file: File, max = 1200): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.84);
  } finally { URL.revokeObjectURL(url) }
}
export async function uploadImage(file: File) {
  const dataUrl = await fileToDataUrl(file);
  return (await api<{ url: string }>('POST', '/uploads', { dataUrl })).url;
}
