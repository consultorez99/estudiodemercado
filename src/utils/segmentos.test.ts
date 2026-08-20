import { describe, it, expect } from 'vitest';
import {
  cortesSugeridos,
  segmentar,
  redondearBonito,
  segmentoDominante,
  CONCENTRACION_ALTA,
} from './segmentos';

const fmt = (n: number) => `$${n.toLocaleString('es-MX')}`;
const ETIQ: [string, string, string] = ['bajo', 'medio', 'alto'];

describe('redondearBonito', () => {
  it('deja el corte en una cifra de mostrador', () => {
    expect(redondearBonito(3_847_221)).toBe(3_800_000);
    expect(redondearBonito(22_917)).toBe(23_000);
    expect(redondearBonito(1_234)).toBe(1_200);
  });

  it('tolera valores inválidos', () => {
    expect(redondearBonito(0)).toBe(0);
    expect(redondearBonito(-5)).toBe(0);
    expect(redondearBonito(NaN)).toBe(0);
  });
});

describe('cortesSugeridos', () => {
  it('propone los terciles del propio dataset', () => {
    const vals = Array.from({ length: 300 }, (_, i) => 1_000_000 + i * 10_000); // 1M a 3.99M
    const c = cortesSugeridos(vals)!;
    expect(c.bajo).toBeGreaterThan(1_900_000);
    expect(c.bajo).toBeLessThan(2_100_000);
    expect(c.alto).toBeGreaterThan(2_900_000);
    expect(c.alto).toBeLessThan(3_100_000);
  });

  it('devuelve null sin datos suficientes, en vez de inventar un corte', () => {
    expect(cortesSugeridos([])).toBeNull();
    expect(cortesSugeridos([1_000_000, 2_000_000])).toBeNull();
  });

  it('descarta ceros y negativos', () => {
    const c = cortesSugeridos([0, -1, 100, 200, 300, 400, 500, 600]);
    expect(c).not.toBeNull();
    expect(c!.bajo).toBeGreaterThan(0);
  });
});

describe('segmentar', () => {
  it('reparte y reporta el porcentaje junto al conteo', () => {
    const vals = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const segs = segmentar(vals, { bajo: 4, alto: 6 }, ETIQ, String);
    expect(segs.map((s) => s.n)).toEqual([3, 3, 3]); // <4 | 4..6 | >6
    expect(segs[0].pct).toBeCloseTo(1 / 3, 4);
  });

  it('muestra el rango de cada segmento', () => {
    const segs = segmentar([1, 2, 3], { bajo: 2, alto: 3 }, ETIQ, fmt);
    expect(segs[0].rango).toBe('< $2');
    expect(segs[1].rango).toBe('$2 – $3');
    expect(segs[2].rango).toBe('> $3');
  });

  it('los bordes son inclusivos en el segmento medio', () => {
    const segs = segmentar([2, 3], { bajo: 2, alto: 3 }, ETIQ, String);
    expect(segs.map((s) => s.n)).toEqual([0, 2, 0]);
  });

  it('ignora valores inválidos sin romper los porcentajes', () => {
    const segs = segmentar([0, NaN, 5, 15], { bajo: 10, alto: 20 }, ETIQ, String);
    expect(segs.reduce((a, s) => a + s.n, 0)).toBe(2);
    expect(segs.reduce((a, s) => a + s.pct, 0)).toBeCloseTo(1, 6);
  });

  it('no divide entre cero con lista vacía', () => {
    const segs = segmentar([], { bajo: 1, alto: 2 }, ETIQ, String);
    expect(segs.every((s) => s.n === 0 && s.pct === 0)).toBe(true);
  });
});

describe('segmentoDominante', () => {
  it('detecta el corte que no separa nada', () => {
    // El caso real: con los cortes clavados de $25k/$35k por m², el 66% del
    // inventario caía en un solo cubo y la tercera categoría quedaba casi vacía.
    const pm2 = [
      ...Array.from({ length: 217 }, () => 20_000),
      ...Array.from({ length: 78 }, () => 30_000),
      ...Array.from({ length: 34 }, () => 40_000),
    ];
    const segs = segmentar(pm2, { bajo: 25_000, alto: 35_000 }, ETIQ, fmt);
    expect(segs[0].pct).toBeGreaterThan(CONCENTRACION_ALTA);
    expect(segmentoDominante(segs)?.etiqueta).toBe('bajo');
  });

  it('no marca nada cuando el reparto es razonable', () => {
    const segs = segmentar([1, 2, 3, 4, 5, 6, 7, 8, 9], { bajo: 4, alto: 6 }, ETIQ, String);
    expect(segmentoDominante(segs)).toBeNull();
  });
});
