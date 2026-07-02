// Mesa de trabajo activa (borrador del inventario) sincronizada entre
// dispositivos. Un documento por clave ('market' | 'rental') con timestamp;
// el cliente resuelve conflictos por last-write-wins.
// Mismos backends que los estudios: Firestore en producción, archivo en dev.

import path from 'path';
import fs from 'fs';
import { chooseBackend, getAdminDb } from './studies.ts';

export const WORKSET_KEYS = ['market', 'rental'] as const;
export type WorksetKey = (typeof WORKSET_KEYS)[number];

export interface WorksetRecord {
  updatedAt: string; // ISO
  data: { properties: any[] };
}

export interface WorksetStore {
  backend: 'firestore' | 'file';
  get(key: WorksetKey): Promise<WorksetRecord | null>;
  set(key: WorksetKey, record: WorksetRecord): Promise<void>;
}

// Valida/normaliza lo que llega del cliente antes de persistir.
export function toWorksetRecord(raw: any): WorksetRecord | null {
  const properties = raw?.data?.properties;
  if (!Array.isArray(properties)) return null;
  const updatedAt =
    typeof raw?.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : new Date().toISOString();
  return { updatedAt, data: { properties } };
}

// --- Backend de archivo (dev local) -----------------------------------------

export function createFileWorksetStore(dir: string): WorksetStore {
  const fileFor = (key: WorksetKey) => path.join(dir, `workset-${key}.json`);
  return {
    backend: 'file',
    async get(key) {
      try {
        return JSON.parse(fs.readFileSync(fileFor(key), 'utf-8'));
      } catch {
        return null;
      }
    },
    async set(key, record) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fileFor(key), JSON.stringify(record, null, 2));
    },
  };
}

// --- Backend Firestore (producción) ------------------------------------------

export function createFirestoreWorksetStore(): WorksetStore {
  const col = getAdminDb().collection('worksets');
  return {
    backend: 'firestore',
    async get(key) {
      const snap = await col.doc(key).get();
      return snap.exists ? (snap.data() as WorksetRecord) : null;
    },
    async set(key, record) {
      // Límite de Firestore: 1 MiB por documento (~3,000 propiedades).
      await col.doc(key).set(record);
    },
  };
}

// --- Selección ----------------------------------------------------------------

export function createWorksetStore(dataDir: string): WorksetStore {
  if (chooseBackend() === 'firestore') {
    try {
      return createFirestoreWorksetStore();
    } catch (err) {
      console.error('Firestore no disponible; usando almacén de archivo:', err);
    }
  }
  return createFileWorksetStore(dataDir);
}
