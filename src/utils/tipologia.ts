// Tramos de superficie construida.
//
// Existen porque el precio/m² NO es comparable entre productos de tamaño muy
// distinto: baja de forma sistemática con la superficie (la elasticidad de área
// del modelo hedónico calibrado sobre datos reales es 0.88, o sea +1 % de área
// da solo +0.88 % de precio). Comparar un departamento de 60 m² contra una casa
// de 400 m² no mide zona ni mercado, mide tamaño.
//
// Los usan la detección de atípicos (para medir dispersión dentro de producto
// comparable) y el cap rate (para no cruzar una renta de departamento contra un
// precio de venta de casa grande).

export interface TramoSuperficie {
  hasta: number;
  nombre: string;
}

export const TRAMOS: readonly TramoSuperficie[] = [
  { hasta: 100, nombre: 'hasta 100 m²' },
  { hasta: 200, nombre: '100-200 m²' },
  { hasta: 350, nombre: '200-350 m²' },
  { hasta: Infinity, nombre: 'más de 350 m²' },
];

export const tramoDe = (sqm: number): TramoSuperficie => TRAMOS.find((t) => sqm <= t.hasta) ?? TRAMOS[TRAMOS.length - 1];

export const nombreTramo = (sqm: number): string => tramoDe(sqm).nombre;
