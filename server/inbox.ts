// Inbox de capturas de la extensión: buffer entre "capturar en el portal" e
// "Importar capturas" en la SPA. Mismos backends que estudios/worksets —
// Firestore en producción, archivo en dev — para que no dependa del
// filesystem efímero del contenedor (se perdía en cada deploy).

import path from 'path';
import fs from 'fs';
import { chooseBackend, getAdminDb } from './studies.ts';
import type { RawListing } from './parse.ts';

export interface InboxStore {
  backend: 'firestore' | 'file';
  list(): Promise<RawListing[]>;
  append(items: RawListing[]): Promise<number>; // devuelve el tamaño total tras agregar
  clear(): Promise<void>;
}

// --- Backend de archivo (dev local) -----------------------------------------

export function createFileInboxStore(dir: string): InboxStore {
  const file = path.join(dir, 'inbox.json');
  const read = (): RawListing[] => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return [];
    }
  };
  const write = (items: RawListing[]): void => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(items, null, 2));
  };
  return {
    backend: 'file',
    async list() {
      return read();
    },
    async append(items) {
      const next = [...read(), ...items];
      write(next);
      return next.length;
    },
    async clear() {
      write([]);
    },
  };
}

// --- Backend Firestore (producción) ------------------------------------------
// No hay múltiples inboxes: un solo documento con el arreglo completo.

export function createFirestoreInboxStore(): InboxStore {
  const doc = getAdminDb().collection('inbox').doc('current');
  const list = async (): Promise<RawListing[]> => {
    const snap = await doc.get();
    return snap.exists ? ((snap.data()?.items as RawListing[]) ?? []) : [];
  };
  return {
    backend: 'firestore',
    list,
    async append(items) {
      // Límite de Firestore: 1 MiB por documento. El inbox es un buffer
      // efímero (se vacía al "Importar capturas"), no debería crecer sin
      // límite, pero si algún día se acerca al tope conviene revisar aquí.
      const next = [...(await list()), ...items];
      await doc.set({ items: next });
      return next.length;
    },
    async clear() {
      await doc.set({ items: [] });
    },
  };
}

// --- Selección ----------------------------------------------------------------

export function createInboxStore(dataDir: string): InboxStore {
  if (chooseBackend() === 'firestore') {
    try {
      return createFirestoreInboxStore();
    } catch (err) {
      console.error('Firestore no disponible; usando almacén de archivo:', err);
    }
  }
  return createFileInboxStore(dataDir);
}
