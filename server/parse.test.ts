import { describe, it, expect } from 'vitest';
import { parseModelJson, normalizeListing } from './parse.ts';

describe('parseModelJson', () => {
  it('parsea un arreglo JSON limpio', () => {
    expect(parseModelJson('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  it('quita code fences de markdown', () => {
    expect(parseModelJson('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
  });

  it('recupera un arreglo truncado a mitad de objeto', () => {
    const truncated = '[{"project":"A","price":100},{"project":"B","price":200},{"proj';
    expect(parseModelJson(truncated)).toEqual([
      { project: 'A', price: 100 },
      { project: 'B', price: 200 },
    ]);
  });

  it('devuelve [] ante basura', () => {
    expect(parseModelJson('no es json')).toEqual([]);
    expect(parseModelJson('{"objeto":"no arreglo"}')).toEqual([]);
  });
});

describe('normalizeListing', () => {
  it('descarta listings sin precio', () => {
    expect(normalizeListing({ project: 'X', price: 0 })).toBeNull();
    expect(normalizeListing({ project: 'X' })).toBeNull();
  });

  it('normaliza un listing típico de Gemini', () => {
    const l = normalizeListing({
      project: ' Torre Y ',
      location: 'Centro',
      price: '4,700,000',
      area: 140,
      bedrooms: '3',
      bathrooms: 2.5,
      status: 'Preventa',
      amenities: ['pool', null, 'gym'],
    });
    expect(l).not.toBeNull();
    expect(l!.project).toBe('Torre Y');
    expect(l!.price).toBe(4700000);
    expect(l!.bedrooms).toBe(3);
    expect(l!.bathrooms).toBe(2.5); // conserva medios baños
    expect(l!.amenities).toEqual(['pool', 'gym']);
    expect(l!.operation).toBe('venta');
  });

  it('rechaza status fuera del catálogo', () => {
    expect(normalizeListing({ price: 1, status: 'Remate' })!.status).toBeNull();
  });

  it('etiqueta renta solo cuando viene explícita', () => {
    expect(normalizeListing({ price: 1, operation: 'renta' })!.operation).toBe('renta');
    expect(normalizeListing({ price: 1, operation: 'otra' })!.operation).toBe('venta');
  });

  it('normaliza lotSqm (m² de lote, distinto del área construida) y lo deja null si falta', () => {
    expect(normalizeListing({ price: 1, lotSqm: '180' })!.lotSqm).toBe(180);
    expect(normalizeListing({ price: 1 })!.lotSqm).toBeNull();
  });
});
