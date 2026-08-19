// Días en mercado: se CALCULAN al renderizar, no se guardan.
//
// Antes el número lo infería Gemini del texto del anuncio ("daysOnMarket") y se
// guardaba como entero fijo. Eso lo congelaba: un anuncio importado con 40 días
// seguía diciendo 40 días medio año después. De ese número dependen el filtro
// "ocultar estancado" y todo el panel de liquidez.
//
// Las tres fuentes, de mejor a peor:
//   1. fechaPublicacion  — la fecha que declara el portal. Días exactos.
//   2. primeraVezVisto   — la primera corrida del scraper que vio el anuncio.
//      Da un LÍMITE INFERIOR: el anuncio ya existía antes de que lo viéramos,
//      solo no sabemos desde cuándo. Se marca como tal (`esMinimo`).
//   3. daysOnMarket      — el entero heredado. Se respeta para no perder los
//      datos viejos, pero no envejece; también se marca.
//
// Sobre el límite inferior: con el histórico actual (primera corrida el
// 2026-06-22) ningún anuncio puede mostrar más de ~57 días aunque lleve años
// publicado. Es censura por ventana de observación, y por eso la UI dice
// "≥ N días" en vez de "N días": afirmar lo segundo sería inventar precisión.

import type { Property } from '../types';

export const MS_POR_DIA = 86_400_000;

export type OrigenDias = 'publicacion' | 'primera_vista' | 'heredado';

export interface DiasEnMercado {
  dias: number;
  origen: OrigenDias;
  esMinimo: boolean; // true = "al menos" estos días, no exactamente
}

const diasDesde = (iso: string, ahora: number): number | null => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((ahora - t) / MS_POR_DIA));
};

export function diasEnMercado(p: Property, ahora: number = Date.now()): DiasEnMercado | null {
  if (p.fechaPublicacion) {
    const d = diasDesde(p.fechaPublicacion, ahora);
    if (d !== null) return { dias: d, origen: 'publicacion', esMinimo: false };
  }
  if (p.primeraVezVisto) {
    const d = diasDesde(p.primeraVezVisto, ahora);
    if (d !== null) return { dias: d, origen: 'primera_vista', esMinimo: true };
  }
  if (typeof p.daysOnMarket === 'number' && p.daysOnMarket >= 0) {
    return { dias: p.daysOnMarket, origen: 'heredado', esMinimo: true };
  }
  return null;
}

// Atajo para filtros y agregados; null = sin dato (que NO es lo mismo que 0).
export const diasEnMercadoNum = (p: Property, ahora?: number): number | null =>
  diasEnMercado(p, ahora)?.dias ?? null;

// Formato honesto para la UI: "≥ 43 días" cuando solo hay límite inferior.
export const formatDias = (d: DiasEnMercado | null): string =>
  d === null ? '—' : `${d.esMinimo ? '≥ ' : ''}${d.dias} días`;
