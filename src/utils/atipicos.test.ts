import { describe, it, expect } from 'vitest';
import { detectarAtipicos, BANDA_PRECIO_M2 } from './atipicos';
import { migrateProperty } from '../store';

const prop = (price: number, sqm: number, id = 0) => migrateProperty({ id, price, sqm });

// Vivienda normal: 30 anuncios alrededor de $23,000/m² (la mediana real).
const normales = () =>
  Array.from({ length: 30 }, (_, i) => prop(Math.round((22_000 + i * 60) * 130), 130, i + 1));

describe('detectarAtipicos — banda de validez', () => {
  it('marca el terreno barato con un motivo legible', () => {
    // Caso real del inventario: 274 m² por $361,622 = 1,320 $/m².
    const terreno = prop(361_622, 274, 99);
    const { limpios, atipicos } = detectarAtipicos([...normales(), terreno]);

    expect(atipicos).toHaveLength(1);
    expect(atipicos[0].property.id).toBe(99);
    expect(atipicos[0].motivo).toBe('fuera_de_banda');
    expect(atipicos[0].detalle).toMatch(/terreno o local/);
    expect(limpios).toHaveLength(30);
  });

  it('marca la confusión lote/construida con su propio motivo', () => {
    // Caso real: 180 m² por $20,000,000 = 111,111 $/m².
    const mezcla = prop(20_000_000, 180, 98);
    const { atipicos } = detectarAtipicos([...normales(), mezcla]);
    expect(atipicos[0].motivo).toBe('fuera_de_banda');
    expect(atipicos[0].detalle).toMatch(/área capturada es del lote/);
  });

  it('respeta los bordes de la banda', () => {
    const justoDentroAbajo = prop(BANDA_PRECIO_M2.min * 100, 100, 1);
    const justoDentroArriba = prop(BANDA_PRECIO_M2.max * 100, 100, 2);
    const { atipicos } = detectarAtipicos([justoDentroAbajo, justoDentroArriba]);
    expect(atipicos).toHaveLength(0);
  });
});

describe('detectarAtipicos — dispersión', () => {
  it('no quita nada cuando los datos son homogéneos (a diferencia del percentil)', () => {
    // Es la diferencia clave: el recorte 5/95 borraba 3 anuncios de estos 30
    // aunque no hubiera ninguna anomalía.
    const { limpios, atipicos } = detectarAtipicos(normales());
    expect(atipicos).toHaveLength(0);
    expect(limpios).toHaveLength(30);
  });

  it('marca lo que se aparta del tramo aunque esté dentro de la banda', () => {
    const caro = prop(55_000 * 130, 130, 77); // dentro de banda, lejos del grupo
    const { atipicos } = detectarAtipicos([...normales(), caro]);
    expect(atipicos.map((a) => a.property.id)).toContain(77);
    expect(atipicos.find((a) => a.property.id === 77)?.motivo).toBe('disperso');
  });

  it('no aplica la prueba de dispersión con muestra chica', () => {
    // Con n<8 la mediana y el MAD no son estimables: mejor no excluir nada.
    const pocos = [prop(23_000 * 130, 130, 1), prop(50_000 * 130, 130, 2), prop(30_000 * 130, 130, 3)];
    const { atipicos } = detectarAtipicos(pocos);
    expect(atipicos).toHaveLength(0);
  });

  it('compara dentro del tramo de superficie, no contra todo el inventario', () => {
    // Casas grandes con $/m² más bajo son NORMALES (el $/m² baja con el
    // tamaño). No deben marcarse por compararlas con departamentos chicos.
    const chicos = Array.from({ length: 12 }, (_, i) => prop(Math.round(30_000 * 70), 70, i + 1));
    const grandes = Array.from({ length: 12 }, (_, i) => prop(Math.round(15_000 * 400), 400, i + 20));
    const { atipicos } = detectarAtipicos([...chicos, ...grandes]);
    expect(atipicos).toHaveLength(0);
  });
});

describe('detectarAtipicos — anuncios sin superficie', () => {
  it('no los excluye ni los evalúa, y los reporta aparte', () => {
    const sinM2 = migrateProperty({ id: 50, price: 3_000_000, sqm: 0 });
    const { limpios, atipicos, sinSuperficie } = detectarAtipicos([...normales(), sinM2]);
    expect(sinSuperficie).toBe(1);
    expect(atipicos).toHaveLength(0);
    expect(limpios.map((p) => p.id)).toContain(50);
  });
});
