// Segmentación del inventario por precio y por precio/m².
//
// Los cortes estaban clavados en el código ($3.5M/$5.5M y $25k/$35k por m²) y
// envejecieron: medidos sobre los 329 anuncios reales, los de precio/m²
// reparten 66 % / 24 % / 10 %, o sea dos tercios del inventario en un solo
// cubo y una tercera categoría casi vacía. Un corte que no separa nada no
// informa nada.
//
// La corrección aparente sería derivarlos de los terciles del dataset. Pero eso
// los vuelve tautológicos: si el corte es el tercil, los conteos salen 33/33/33
// SIEMPRE, y el número deja de hablar del mercado para hablar solo del orden.
// Se perdería justo lo que hace útil a un corte fijo — poder decir "esta zona
// tiene más inventario premium que aquella", o "cuánto compite con mi producto
// de $4M".
//
// Así que los cortes son EDITABLES y su valor por defecto se calcula del propio
// dataset (terciles redondeados a una cifra legible). El usuario los mueve a lo
// que le interese comparar, la app recuerda su elección, y siempre se muestran
// el corte y el porcentaje junto al conteo.

export interface Corte {
  bajo: number;
  alto: number;
}

export interface Segmento {
  etiqueta: string;
  rango: string;
  n: number;
  pct: number;
}

// Redondeo a una cifra "de mostrador": $3,847,221 -> $3,800,000. Un corte con
// siete cifras significativas parece calculado con una precisión que no tiene.
export function redondearBonito(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  const magnitud = Math.pow(10, Math.floor(Math.log10(v)) - 1);
  return Math.round(v / magnitud) * magnitud;
}

const cuantil = (ordenados: number[], q: number): number => {
  if (ordenados.length === 0) return 0;
  const i = Math.min(ordenados.length - 1, Math.max(0, Math.floor(ordenados.length * q)));
  return ordenados[i];
};

// Terciles redondeados del dataset: el punto de partida, no la respuesta.
export function cortesSugeridos(valores: number[]): Corte | null {
  const ord = valores.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (ord.length < 3) return null;
  const bajo = redondearBonito(cuantil(ord, 1 / 3));
  const alto = redondearBonito(cuantil(ord, 2 / 3));
  if (bajo <= 0 || alto <= bajo) return null;
  return { bajo, alto };
}

export function segmentar(
  valores: number[],
  corte: Corte,
  etiquetas: [string, string, string],
  formato: (n: number) => string,
): Segmento[] {
  const validos = valores.filter((v) => Number.isFinite(v) && v > 0);
  const total = validos.length;
  const cuenta = [
    validos.filter((v) => v < corte.bajo).length,
    validos.filter((v) => v >= corte.bajo && v <= corte.alto).length,
    validos.filter((v) => v > corte.alto).length,
  ];
  const rangos = [
    `< ${formato(corte.bajo)}`,
    `${formato(corte.bajo)} – ${formato(corte.alto)}`,
    `> ${formato(corte.alto)}`,
  ];
  return etiquetas.map((etiqueta, i) => ({
    etiqueta,
    rango: rangos[i],
    n: cuenta[i],
    pct: total > 0 ? cuenta[i] / total : 0,
  }));
}

// Un corte que deja casi todo de un lado no separa nada. Sirve para avisar al
// usuario en vez de dejarle una categoría vacía sin explicación.
export const CONCENTRACION_ALTA = 0.6;

export const segmentoDominante = (segs: Segmento[]): Segmento | null =>
  segs.find((s) => s.pct >= CONCENTRACION_ALTA) ?? null;
