import { describe, it, expect } from 'vitest';
import { aProperty, ubicacion, type FilaInventario } from './inventario.ts';

const fila = (extra: Partial<FilaInventario> = {}): FilaInventario => ({
  id: 7,
  fuente: 'inmuebles24',
  url: 'https://www.inmuebles24.com/propiedades/x-1.html',
  precio: 4_650_000,
  tipo: 'casa',
  area_m2: 315,
  area_lote_m2: 480,
  recamaras: 3,
  banos: 4,
  cajones: 2,
  colonia_canonica: 'Centro SCT',
  colonia_confiable: true,
  zona: 'Aguascalientes',
  etapa_proyecto: 'usado',
  amenidades: ['alberca', 'gym'],
  fecha_publicacion: null,
  fecha_primera_vista: '2026-06-22T22:12:21+00:00',
  fecha_captura: '2026-08-17T15:23:48+00:00',
  ...extra,
});

describe('ubicacion', () => {
  it('arma "colonia, municipio" para que el parser de zonas lea el municipio', () => {
    // Sin el municipio en el string, la app tendría que asumirlo (ver
    // normalizarZona.municipioExplicito) — y el dato sí existe en la tabla.
    expect(ubicacion(fila())).toBe('Centro SCT, Aguascalientes');
    expect(ubicacion(fila({ zona: 'Jesús María' }))).toBe('Centro SCT, Jesús María');
  });

  it('tolera que falte cualquiera de los dos', () => {
    expect(ubicacion(fila({ zona: null }))).toBe('Centro SCT');
    expect(ubicacion(fila({ colonia_canonica: null }))).toBe('Aguascalientes');
    expect(ubicacion(fila({ colonia_canonica: null, zona: '  ' }))).toBe('Unknown');
  });
});

describe('aProperty', () => {
  it('mapea una fila de venta al esquema de la app', () => {
    const p = aProperty(fila(), 'venta');
    expect(p).toMatchObject({
      id: 7,
      project: 'casa',
      location: 'Centro SCT, Aguascalientes',
      price: 4_650_000,
      sqm: 315,
      lotSqm: 480,
      bedrooms: 3,
      bathrooms: 4,
      parking: 2,
      status: 'Usado',
      operation: 'venta',
      url: 'https://www.inmuebles24.com/propiedades/x-1.html',
    });
    expect(p.amenities).toEqual(['alberca', 'gym']);
  });

  it('toma renta_mensual como precio en la tabla de rentas', () => {
    const p = aProperty(fila({ precio: undefined, renta_mensual: 18_500 }), 'renta');
    expect(p.price).toBe(18_500);
    expect(p.operation).toBe('renta');
  });

  it('NO inventa días en mercado: manda las fechas y deja que la app calcule', () => {
    const p = aProperty(fila(), 'venta');
    expect(p.daysOnMarket).toBeNull();
    expect(p.fecha_primera_vista).toBe('2026-06-22T22:12:21+00:00');
    expect(p.fecha_captura).toBe('2026-08-17T15:23:48+00:00');
  });

  it('traduce la etapa de proyecto al enum de la app y cae a Usado si no viene', () => {
    expect(aProperty(fila({ etapa_proyecto: 'preventa' }), 'venta').status).toBe('Preventa');
    expect(aProperty(fila({ etapa_proyecto: 'NUEVO' }), 'venta').status).toBe('Nuevo');
    expect(aProperty(fila({ etapa_proyecto: null }), 'venta').status).toBe('Usado');
  });

  it('sobrevive a nulos: precio, área y amenidades ausentes', () => {
    const p = aProperty(
      fila({ precio: null, area_m2: null, amenidades: null, tipo: null, area_lote_m2: null }),
      'venta',
    );
    expect(p.price).toBe(0);
    expect(p.sqm).toBe(0);
    expect(p.amenities).toEqual([]);
    expect(p.project).toBe('Anuncio');
    expect(p.lotSqm).toBeNull();
  });
});
