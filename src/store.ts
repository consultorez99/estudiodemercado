// Único punto de acceso a localStorage para los datos del estudio.
// Migra automáticamente el esquema legacy (price: "$4,700,000", sqm: "140 m²",
// statusColor persistido) al esquema numérico de types.ts, así los estudios
// guardados antes del refactor siguen funcionando sin intervención.

import type { MarketData, Property, PropertyStatus, SavedStudy } from './types';
import { apiFetch } from './api';

export const MARKET_KEY = 'real_estate_market_data';
export const RENTAL_KEY = 'rental_data';
export const HISTORY_KEY = 'archivist_history';

// Acepta números o strings formateados ("$4,700,000", "140 m²").
const toNum = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/[^0-9.-]+/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const toNumOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = toNum(v);
  return n === 0 && String(v).trim() !== '0' ? null : n;
};

// Acepta boolean, 0/1 del scraper o strings ("0", "false").
const toBoolOrNull = (v: unknown): boolean | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  return !(v === 0 || v === '0' || v === 'false');
};

// Acepta ISO o cualquier fecha parseable; descarta lo que no lo sea (un string
// basura guardado como fecha produciría "Invalid Date" en toda la UI).
const toIsoOrNull = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const STATUSES: PropertyStatus[] = ['Preventa', 'Nuevo', 'Usado'];

export function migrateProperty(raw: any, fallbackId = 0): Property {
  return {
    id: typeof raw?.id === 'number' ? raw.id : fallbackId,
    project: String(raw?.project ?? '').trim() || 'N/A',
    location: String(raw?.location ?? '').trim() || 'Unknown',
    price: toNum(raw?.price),
    sqm: toNum(raw?.sqm),
    lotSqm: toNumOrNull(raw?.lotSqm),
    bedrooms: toNumOrNull(raw?.bedrooms),
    bathrooms: toNumOrNull(raw?.bathrooms),
    parking: toNumOrNull(raw?.parking),
    postalCode: raw?.postalCode ? String(raw.postalCode) : null,
    amenities: Array.isArray(raw?.amenities) ? raw.amenities.filter(Boolean).map(String) : [],
    status: STATUSES.includes(raw?.status) ? raw.status : 'Usado',
    operation: raw?.operation === 'renta' ? 'renta' : 'venta',
    daysOnMarket: typeof raw?.daysOnMarket === 'number' ? raw.daysOnMarket : null,
    importedAt: typeof raw?.importedAt === 'string' ? raw.importedAt : null,
    fechaPublicacion: toIsoOrNull(raw?.fechaPublicacion ?? raw?.fecha_publicacion),
    primeraVezVisto: toIsoOrNull(raw?.primeraVezVisto ?? raw?.fecha_primera_vista),
    ultimaVezVisto: toIsoOrNull(raw?.ultimaVezVisto ?? raw?.fecha_captura),
    coloniaConfiable: toBoolOrNull(raw?.coloniaConfiable ?? raw?.colonia_confiable),
    hashDedupe: raw?.hashDedupe ?? raw?.hash_dedupe ? String(raw.hashDedupe ?? raw.hash_dedupe) : null,
    url: raw?.url ? String(raw.url) : undefined,
  };
}

export function migrateMarketData(raw: any): MarketData {
  const list = Array.isArray(raw?.properties) ? raw.properties : [];
  return { properties: list.map((p: any, i: number) => migrateProperty(p, i + 1)) };
}

export function loadMarketData(key: string = MARKET_KEY): MarketData | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return migrateMarketData(JSON.parse(raw));
  } catch (e) {
    console.error(`No se pudo leer ${key} de localStorage`, e);
    return null;
  }
}

export function saveMarketData(data: MarketData, key: string = MARKET_KEY): void {
  localStorage.setItem(key, JSON.stringify(data));
  localStorage.setItem(updatedAtKey(key), new Date().toISOString());
  schedulePush(key);
}

export function clearMarketData(key: string = MARKET_KEY): void {
  localStorage.removeItem(key);
  localStorage.setItem(updatedAtKey(key), new Date().toISOString());
  // Empuja el estado vacío para que otro dispositivo no resucite el borrador.
  schedulePush(key);
}

// --- Sincronización del workset entre dispositivos ---------------------------
// localStorage es la copia inmediata (la app nunca se bloquea por red); el
// servidor guarda un espejo con timestamp en /api/workset/:key. Al arrancar
// gana el más reciente (last-write-wins); cada edición hace push con debounce.

const REMOTE_KEYS: Record<string, 'market' | 'rental'> = {
  [MARKET_KEY]: 'market',
  [RENTAL_KEY]: 'rental',
};

const updatedAtKey = (key: string) => `${key}__updatedAt`;

// Timestamp de la última sync del workset a este dispositivo — se usa como
// fallback de "última actualización" cuando las filas no traen fecha propia.
export function loadUpdatedAt(key: string = MARKET_KEY): string | null {
  return localStorage.getItem(updatedAtKey(key));
}

const pushTimers: Record<string, ReturnType<typeof setTimeout>> = {};

function schedulePush(key: string): void {
  if (!REMOTE_KEYS[key]) return;
  clearTimeout(pushTimers[key]);
  pushTimers[key] = setTimeout(() => {
    pushWorkset(key).catch((err) => console.warn('No se pudo sincronizar el workset:', err));
  }, 1500);
}

export async function pushWorkset(key: string): Promise<void> {
  const remote = REMOTE_KEYS[key];
  if (!remote) return;
  const data = loadMarketData(key) ?? { properties: [] };
  const updatedAt = localStorage.getItem(updatedAtKey(key)) ?? new Date().toISOString();
  const res = await apiFetch(`/api/workset/${remote}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updatedAt, data }),
  });
  if (!res.ok) throw new Error(`PUT /api/workset/${remote} -> ${res.status}`);
}

// Sincroniza al arrancar la app. Devuelve los worksets en los que el servidor
// era más reciente (para que App refresque su estado). Reglas:
//   - servidor vacío + local con datos  -> sube el local
//   - local vacío o sin timestamp       -> baja el del servidor
//   - ambos con timestamp               -> gana el más reciente
export async function syncWorksets(): Promise<{ market: MarketData | null; rental: MarketData | null }> {
  const fresher: { market: MarketData | null; rental: MarketData | null } = { market: null, rental: null };
  for (const [localKey, remoteKey] of Object.entries(REMOTE_KEYS)) {
    try {
      const res = await apiFetch(`/api/workset/${remoteKey}`);
      if (!res.ok) continue;
      const body = await res.json();
      const hasServer = typeof body?.updatedAt === 'string' && body?.data;
      const hasLocal = !!localStorage.getItem(localKey);

      if (!hasServer) {
        if (hasLocal) await pushWorkset(localKey);
        continue;
      }

      const serverAt = Date.parse(body.updatedAt);
      const localAtRaw = localStorage.getItem(updatedAtKey(localKey));
      const localAt = localAtRaw ? Date.parse(localAtRaw) : NaN;

      if (!hasLocal || !Number.isFinite(localAt) || serverAt > localAt) {
        const migrated = migrateMarketData(body.data);
        localStorage.setItem(localKey, JSON.stringify(migrated));
        localStorage.setItem(updatedAtKey(localKey), body.updatedAt);
        fresher[remoteKey] = migrated;
      } else if (localAt > serverAt) {
        await pushWorkset(localKey);
      }
    } catch {
      // Servidor no disponible: la app sigue funcionando con la copia local.
    }
  }
  return fresher;
}

export function loadHistory(): SavedStudy[] {
  const raw = localStorage.getItem(HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((s: any) => ({ ...s, data: migrateMarketData(s?.data) }));
  } catch (e) {
    console.error('No se pudo leer el historial de estudios', e);
    return [];
  }
}

export function saveHistory(history: SavedStudy[]): void {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}
