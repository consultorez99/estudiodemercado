import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createFileStore, toStudyRecord } from './studies.ts';

describe('toStudyRecord', () => {
  it('normaliza un estudio válido', () => {
    const s = toStudyRecord({ id: 7, name: ' Q1 2026 ', date: '2026-01-15T00:00:00.000Z', data: { properties: [{ price: 1 }] } });
    expect(s).not.toBeNull();
    expect(s!.id).toBe('7');
    expect(s!.name).toBe('Q1 2026');
    expect(s!.data.properties).toHaveLength(1);
  });

  it('rechaza estudios sin nombre o sin propiedades', () => {
    expect(toStudyRecord({ name: '', data: { properties: [] } })).toBeNull();
    expect(toStudyRecord({ name: 'X', data: {} })).toBeNull();
    expect(toStudyRecord(null)).toBeNull();
  });

  it('genera id y fecha cuando faltan', () => {
    const s = toStudyRecord({ name: 'X', data: { properties: [] } });
    expect(s!.id).toMatch(/^\d+$/);
    expect(new Date(s!.date).getTime()).not.toBeNaN();
  });
});

describe('createFileStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studies-test-'));
  });

  it('guarda, lista (desc por fecha) y borra', async () => {
    const store = createFileStore(dir);
    await store.save({ id: 'a', name: 'Viejo', date: '2026-01-01T00:00:00.000Z', data: { properties: [] } });
    await store.save({ id: 'b', name: 'Nuevo', date: '2026-06-01T00:00:00.000Z', data: { properties: [{ price: 1 }] } });

    let list = await store.list();
    expect(list.map((s) => s.name)).toEqual(['Nuevo', 'Viejo']);

    await store.remove('b');
    list = await store.list();
    expect(list.map((s) => s.id)).toEqual(['a']);
  });

  it('guardar con el mismo id reemplaza (upsert)', async () => {
    const store = createFileStore(dir);
    await store.save({ id: 'a', name: 'v1', date: '2026-01-01T00:00:00.000Z', data: { properties: [] } });
    await store.save({ id: 'a', name: 'v2', date: '2026-01-02T00:00:00.000Z', data: { properties: [] } });
    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('v2');
  });

  it('lista vacía cuando no existe el archivo', async () => {
    const store = createFileStore(path.join(dir, 'no-existe'));
    expect(await store.list()).toEqual([]);
  });
});
