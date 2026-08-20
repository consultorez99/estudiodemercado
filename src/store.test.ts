import { describe, it, expect } from 'vitest';
import { migrateProperty, migrateMarketData } from './store';

describe('migrateProperty', () => {
  it('convierte el esquema legacy (strings formateados) a números', () => {
    const legacy = {
      id: 7,
      project: 'Torre X',
      location: 'Centro',
      price: '$4,700,000',
      sqm: '140 m²',
      amenities: ['pool'],
      status: 'Nuevo',
      statusColor: 'bg-blue-100 text-blue-700', // debe descartarse
    };
    const p = migrateProperty(legacy);
    expect(p.price).toBe(4700000);
    expect(p.sqm).toBe(140);
    expect(p.status).toBe('Nuevo');
    expect(p).not.toHaveProperty('statusColor');
    expect(p.operation).toBe('venta');
    expect(p.bedrooms).toBeNull();
  });

  it('deja pasar el esquema numérico actual sin alterarlo', () => {
    const modern = {
      id: 1,
      project: 'P',
      location: 'L',
      price: 3500000,
      sqm: 100,
      lotSqm: 200,
      bedrooms: 2,
      bathrooms: 2.5,
      parking: 1,
      postalCode: '20000',
      amenities: [],
      status: 'Preventa',
      operation: 'renta',
      daysOnMarket: 45,
      importedAt: '2026-07-02T12:00:00.000Z',
      fechaPublicacion: '2026-06-01T00:00:00.000Z',
      primeraVezVisto: '2026-06-22T22:12:21.000Z',
      ultimaVezVisto: '2026-08-17T15:23:48.000Z',
      coloniaConfiable: true,
      hashDedupe: 'a1b2c3',
      url: 'https://x.mx/1',
    };
    const p = migrateProperty(modern);
    expect(p).toEqual(modern);
  });

  it('normaliza las fechas del scraper a ISO y descarta las inválidas', () => {
    const p = migrateProperty({
      price: 1,
      fecha_primera_vista: '2026-06-22T16:12:21-06:00', // con offset, como el SQLite
      fecha_captura: '2026-08-17T09:23:48-06:00',
      fecha_publicacion: 'no es una fecha',
    });
    expect(p.primeraVezVisto).toBe('2026-06-22T22:12:21.000Z');
    expect(p.ultimaVezVisto).toBe('2026-08-17T15:23:48.000Z');
    expect(p.fechaPublicacion).toBeNull();
  });

  it('acepta colonia_confiable del scraper como 0/1 y lo deja null si falta', () => {
    expect(migrateProperty({ price: 1, colonia_confiable: 0 }).coloniaConfiable).toBe(false);
    expect(migrateProperty({ price: 1, colonia_confiable: 1 }).coloniaConfiable).toBe(true);
    expect(migrateProperty({ price: 1, coloniaConfiable: false }).coloniaConfiable).toBe(false);
    expect(migrateProperty({ price: 1 }).coloniaConfiable).toBeNull();
  });

  it('los datos previos sin fecha de importación quedan con null', () => {
    expect(migrateProperty({ price: 1 }).importedAt).toBeNull();
  });

  it('rellena defaults ante datos incompletos o corruptos', () => {
    const p = migrateProperty({ price: 'no-numérico', status: 'Remate' }, 9);
    expect(p.id).toBe(9);
    expect(p.project).toBe('N/A');
    expect(p.location).toBe('Unknown');
    expect(p.price).toBe(0);
    expect(p.sqm).toBe(0);
    expect(p.status).toBe('Usado');
    expect(p.amenities).toEqual([]);
  });

  it('conserva medios baños', () => {
    expect(migrateProperty({ price: 1, bathrooms: '2.5' }).bathrooms).toBe(2.5);
  });

  it('lotSqm queda null cuando el dato no existe (datos previos a esta función)', () => {
    expect(migrateProperty({ price: 1 }).lotSqm).toBeNull();
  });

  it('acepta lotSqm como string formateado', () => {
    expect(migrateProperty({ price: 1, lotSqm: '180 m²' }).lotSqm).toBe(180);
  });
});

describe('migrateMarketData', () => {
  it('tolera estructuras inesperadas', () => {
    expect(migrateMarketData(null)).toEqual({ properties: [] });
    expect(migrateMarketData({})).toEqual({ properties: [] });
    expect(migrateMarketData({ properties: 'no-array' })).toEqual({ properties: [] });
  });

  it('asigna ids consecutivos a filas sin id', () => {
    const data = migrateMarketData({ properties: [{ price: 1 }, { price: 2 }] });
    expect(data.properties.map((p) => p.id)).toEqual([1, 2]);
  });
});
