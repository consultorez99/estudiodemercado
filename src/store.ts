// Único punto de acceso a localStorage para los datos del estudio.
// Migra automáticamente el esquema legacy (price: "$4,700,000", sqm: "140 m²",
// statusColor persistido) al esquema numérico de types.ts, así los estudios
// guardados antes del refactor siguen funcionando sin intervención.

import type { MarketData, Property, PropertyStatus, SavedStudy } from './types';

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

const STATUSES: PropertyStatus[] = ['Preventa', 'Nuevo', 'Usado'];

export function migrateProperty(raw: any, fallbackId = 0): Property {
  return {
    id: typeof raw?.id === 'number' ? raw.id : fallbackId,
    project: String(raw?.project ?? '').trim() || 'N/A',
    location: String(raw?.location ?? '').trim() || 'Unknown',
    price: toNum(raw?.price),
    sqm: toNum(raw?.sqm),
    bedrooms: toNumOrNull(raw?.bedrooms),
    bathrooms: toNumOrNull(raw?.bathrooms),
    parking: toNumOrNull(raw?.parking),
    postalCode: raw?.postalCode ? String(raw.postalCode) : null,
    amenities: Array.isArray(raw?.amenities) ? raw.amenities.filter(Boolean).map(String) : [],
    status: STATUSES.includes(raw?.status) ? raw.status : 'Usado',
    operation: raw?.operation === 'renta' ? 'renta' : 'venta',
    daysOnMarket: typeof raw?.daysOnMarket === 'number' ? raw.daysOnMarket : null,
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
}

export function clearMarketData(key: string = MARKET_KEY): void {
  localStorage.removeItem(key);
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
