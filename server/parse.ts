// Parseo y normalización de listings (puro, sin Express ni red) — separado de
// index.ts para poder testearlo sin arrancar el servidor.

import { lookupCp } from './cp-table.ts';

// Canonical raw listing shape consumed by the frontend importer.
export interface RawListing {
  project: string;
  location: string;
  price: number; // MXN, integer
  area: number; // m², integer (área construida)
  lotSqm: number | null; // m² de lote/terreno, distinto del área construida
  bedrooms: number | null;
  bathrooms: number | null;
  parking: number | null;
  postalCode: string | null;
  amenities: string[];
  status: 'Preventa' | 'Nuevo' | 'Usado' | null;
  operation: 'venta' | 'renta';
  daysOnMarket: number | null;
  // Flag colonia_confiable del scraper (0/1); null si la fuente no lo trae.
  coloniaConfiable: boolean | null;
  url?: string;
}

export const toNumber = (v: unknown): number => {
  if (v == null) return 0;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
};

export const toIntOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
};

// Como toIntOrNull pero conserva decimales (baños: 2.5 es un dato real).
export const toNumOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// Acepta boolean, 0/1 del scraper o strings ("0", "false").
export const toBoolOrNull = (v: unknown): boolean | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  return !(v === 0 || v === '0' || v === 'false');
};

// Tolerant parse: strips code fences and tries to recover a truncated array.
export function parseModelJson(rawText: string): any[] {
  const cleaned = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    const lastBrace = cleaned.lastIndexOf('}');
    if (lastBrace !== -1) {
      try {
        const parsed = JSON.parse(cleaned.substring(0, lastBrace + 1) + ']');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }
}

// Coerce a Gemini or JSON-LD item into the canonical RawListing shape.
export function normalizeListing(item: any): RawListing | null {
  const allowed = ['Preventa', 'Nuevo', 'Usado'];
  const status = allowed.includes(item?.status) ? item.status : null;
  const location = String(item?.location ?? '').trim() || 'Unknown';
  // Prefer an explicit CP (e.g. from a detail-page capture); otherwise derive
  // it from the colonia via the editable lookup table.
  const postalCode = item?.postalCode ? String(item.postalCode).trim() : lookupCp(location);
  const listing: RawListing = {
    project: String(item?.project ?? item?.name ?? '').trim() || 'N/A',
    location,
    price: toNumber(item?.price),
    area: toNumber(item?.area),
    lotSqm: toIntOrNull(item?.lotSqm),
    bedrooms: toIntOrNull(item?.bedrooms),
    bathrooms: toNumOrNull(item?.bathrooms),
    parking: toIntOrNull(item?.parking),
    postalCode,
    amenities: Array.isArray(item?.amenities) ? item.amenities.filter(Boolean).map(String) : [],
    status,
    operation: item?.operation === 'renta' ? 'renta' : 'venta',
    daysOnMarket: Number.isFinite(item?.daysOnMarket) ? item.daysOnMarket : null,
    coloniaConfiable: toBoolOrNull(item?.colonia_confiable ?? item?.coloniaConfiable),
    url: item?.url ? String(item.url) : undefined,
  };
  // Drop rows with no usable price — they pollute every average downstream.
  if (listing.price <= 0) return null;
  return listing;
}
