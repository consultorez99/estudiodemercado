import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createFileInboxStore } from './inbox.ts';
import type { RawListing } from './parse.ts';

const listing = (overrides: Partial<RawListing> = {}): RawListing => ({
  project: 'P',
  location: 'Centro',
  price: 1000000,
  area: 100,
  lotSqm: null,
  bedrooms: null,
  bathrooms: null,
  parking: null,
  postalCode: null,
  amenities: [],
  status: null,
  operation: 'venta',
  daysOnMarket: null,
  coloniaConfiable: null,
  ...overrides,
});

describe('createFileInboxStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-test-'));
  });

  it('lista vacío cuando no existe el archivo', async () => {
    const store = createFileInboxStore(dir);
    expect(await store.list()).toEqual([]);
  });

  it('append acumula y devuelve el tamaño total', async () => {
    const store = createFileInboxStore(dir);
    expect(await store.append([listing({ project: 'A' })])).toBe(1);
    expect(await store.append([listing({ project: 'B' }), listing({ project: 'C' })])).toBe(3);
    const items = await store.list();
    expect(items.map((i) => i.project)).toEqual(['A', 'B', 'C']);
  });

  it('clear lo vacía', async () => {
    const store = createFileInboxStore(dir);
    await store.append([listing()]);
    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it('persiste entre instancias del store apuntando al mismo directorio', async () => {
    await createFileInboxStore(dir).append([listing({ project: 'X' })]);
    const items = await createFileInboxStore(dir).list();
    expect(items).toHaveLength(1);
  });
});
