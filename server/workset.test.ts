import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createFileWorksetStore, toWorksetRecord } from './workset.ts';

describe('toWorksetRecord', () => {
  it('normaliza un workset válido', () => {
    const r = toWorksetRecord({ updatedAt: '2026-07-01T00:00:00.000Z', data: { properties: [{ price: 1 }] } });
    expect(r).not.toBeNull();
    expect(r!.updatedAt).toBe('2026-07-01T00:00:00.000Z');
    expect(r!.data.properties).toHaveLength(1);
  });

  it('acepta el workset vacío (Borrar Todo / Start New Study)', () => {
    const r = toWorksetRecord({ updatedAt: '2026-07-01T00:00:00.000Z', data: { properties: [] } });
    expect(r).not.toBeNull();
    expect(r!.data.properties).toEqual([]);
  });

  it('rechaza cuerpos sin arreglo de propiedades', () => {
    expect(toWorksetRecord({ updatedAt: 'x', data: {} })).toBeNull();
    expect(toWorksetRecord({})).toBeNull();
    expect(toWorksetRecord(null)).toBeNull();
  });

  it('sustituye timestamps inválidos por ahora', () => {
    const r = toWorksetRecord({ updatedAt: 'no-es-fecha', data: { properties: [] } });
    expect(new Date(r!.updatedAt).getTime()).not.toBeNaN();
  });
});

describe('createFileWorksetStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workset-test-'));
  });

  it('get devuelve null cuando no hay nada', async () => {
    const store = createFileWorksetStore(dir);
    expect(await store.get('market')).toBeNull();
  });

  it('set/get roundtrip por clave independiente', async () => {
    const store = createFileWorksetStore(dir);
    await store.set('market', { updatedAt: '2026-07-01T00:00:00.000Z', data: { properties: [{ price: 1 }] } });
    await store.set('rental', { updatedAt: '2026-07-02T00:00:00.000Z', data: { properties: [] } });

    const market = await store.get('market');
    expect(market!.data.properties).toHaveLength(1);
    const rental = await store.get('rental');
    expect(rental!.updatedAt).toBe('2026-07-02T00:00:00.000Z');
  });

  it('set reemplaza el contenido anterior', async () => {
    const store = createFileWorksetStore(dir);
    await store.set('market', { updatedAt: '2026-07-01T00:00:00.000Z', data: { properties: [{ price: 1 }] } });
    await store.set('market', { updatedAt: '2026-07-03T00:00:00.000Z', data: { properties: [] } });
    const rec = await store.get('market');
    expect(rec!.data.properties).toEqual([]);
    expect(rec!.updatedAt).toBe('2026-07-03T00:00:00.000Z');
  });
});
