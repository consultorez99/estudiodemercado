import { describe, it, expect } from 'vitest';
import { indiceAnunciosRepetidos, identidad, MIN_EMPAREJADOS } from './indice';
import { migrateProperty } from '../store';
import type { SavedStudy } from '../types';

const anuncio = (url: string, price: number, sqm = 120) =>
  migrateProperty({ id: Number(url.replace(/\D/g, '')) || 1, url, price, sqm, location: 'Pocitos, Aguascalientes' });

const estudio = (name: string, date: string, props: ReturnType<typeof anuncio>[]): SavedStudy => ({
  id: name,
  name,
  date,
  data: { properties: props },
});

describe('indiceAnunciosRepetidos', () => {
  it('mide el cambio de los MISMOS anuncios, no el de la composición', () => {
    // Los 6 anuncios repetidos suben 10 %. En el segundo periodo entran además
    // anuncios mucho más caros de otra colonia: el promedio simple se dispara,
    // pero el mercado real solo subió 10 %.
    const base = Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, 3_000_000));
    const subieron = Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, 3_300_000));
    const nuevosCaros = Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/n${i + 1}`, 12_000_000));

    const r = indiceAnunciosRepetidos([
      estudio('marzo', '2026-03-01T00:00:00Z', base),
      estudio('agosto', '2026-08-01T00:00:00Z', [...subieron, ...nuevosCaros]),
    ]);

    expect(r.puntos[1].nEmparejados).toBe(6);
    expect(r.apreciacion).toBeCloseTo(0.1, 4);
    // El cálculo anterior habría reportado más del doble.
    expect(r.apreciacionIngenua!).toBeGreaterThan(1);
  });

  it('un error de captura corregido no arrastra el índice (media recortada)', () => {
    const antes = [
      ...Array.from({ length: 5 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, 3_000_000)),
      anuncio('https://p.mx/99', 450_000), // precio mal capturado
    ];
    const despues = [
      ...Array.from({ length: 5 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, 3_000_000)),
      anuncio('https://p.mx/99', 4_500_000), // corregido: x10
    ];
    const r = indiceAnunciosRepetidos([
      estudio('a', '2026-01-01T00:00:00Z', antes),
      estudio('b', '2026-02-01T00:00:00Z', despues),
    ]);
    // La media daría +150 %; la mediana ve que 5 de 6 no cambiaron.
    expect(r.apreciacion).toBeCloseTo(0, 4);
  });

  it('no mueve el índice cuando no hay suficientes anuncios repetidos', () => {
    const a = Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, 3_000_000));
    const b = Array.from({ length: 6 }, (_, i) => anuncio(`https://otro.mx/${i + 1}`, 9_000_000));
    const r = indiceAnunciosRepetidos([
      estudio('a', '2026-01-01T00:00:00Z', a),
      estudio('b', '2026-02-01T00:00:00Z', b),
    ]);
    expect(r.puntos[1].nEmparejados).toBe(0);
    expect(r.puntos[1].indice).toBe(100);
    expect(r.tramosSinMuestra).toBe(1);
    expect(r.apreciacion).toBe(0);
  });

  it('encadena varios periodos', () => {
    const set = (precio: number) => Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, precio));
    const r = indiceAnunciosRepetidos([
      estudio('a', '2026-01-01T00:00:00Z', set(1_000_000)),
      estudio('b', '2026-02-01T00:00:00Z', set(1_100_000)),
      estudio('c', '2026-03-01T00:00:00Z', set(1_210_000)),
    ]);
    expect(r.puntos.map((p) => Math.round(p.indice))).toEqual([100, 110, 121]);
    expect(r.apreciacion).toBeCloseTo(0.21, 3);
  });

  it('ordena por fecha aunque lleguen desordenados', () => {
    const set = (precio: number) => Array.from({ length: 6 }, (_, i) => anuncio(`https://p.mx/${i + 1}`, precio));
    const r = indiceAnunciosRepetidos([
      estudio('nuevo', '2026-08-01T00:00:00Z', set(1_200_000)),
      estudio('viejo', '2026-01-01T00:00:00Z', set(1_000_000)),
    ]);
    expect(r.puntos[0].etiqueta).toBe('viejo');
    expect(r.apreciacion).toBeCloseTo(0.2, 4);
  });

  it('tolera un solo estudio o ninguno', () => {
    expect(indiceAnunciosRepetidos([]).puntos).toHaveLength(0);
    const uno = indiceAnunciosRepetidos([estudio('a', '2026-01-01T00:00:00Z', [anuncio('https://p.mx/1', 1)])]);
    expect(uno.puntos).toHaveLength(1);
    expect(uno.apreciacion).toBeNull();
  });
});

describe('identidad', () => {
  it('empareja por URL y NO incluye el precio (si no, nada emparejaría al cambiar)', () => {
    expect(identidad(anuncio('https://p.mx/1', 3_000_000))).toBe(identidad(anuncio('https://p.mx/1', 4_000_000)));
  });

  it('cae a una huella de atributos cuando no hay URL', () => {
    const sinUrl = migrateProperty({ project: 'Torre', location: 'L', sqm: 100, bedrooms: 2, price: 1 });
    const mismo = migrateProperty({ project: 'Torre', location: 'L', sqm: 100, bedrooms: 2, price: 999 });
    expect(identidad(sinUrl)).toBe(identidad(mismo));
  });
});

describe('MIN_EMPAREJADOS', () => {
  it('exige una muestra mínima para publicar un cambio', () => {
    expect(MIN_EMPAREJADOS).toBeGreaterThanOrEqual(5);
  });
});
