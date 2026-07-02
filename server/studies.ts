// Almacén de estudios de mercado con dos backends intercambiables:
//   - Firestore (producción en App Hosting/Cloud Run, credenciales ADC)
//   - Archivo JSON local (dev sin credenciales de Google Cloud)
// La selección es automática (ver createStudiesStore) u forzable con
// STUDIES_BACKEND=firestore|file.

import path from 'path';
import fs from 'fs';
import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export interface StudyRecord {
  id: string;
  name: string;
  date: string; // ISO
  data: { properties: any[] };
}

export interface StudiesStore {
  backend: 'firestore' | 'file';
  list(): Promise<StudyRecord[]>;
  save(study: StudyRecord): Promise<void>;
  remove(id: string): Promise<void>;
}

// Valida/normaliza lo que llega del cliente antes de persistir.
export function toStudyRecord(raw: any): StudyRecord | null {
  const name = String(raw?.name ?? '').trim();
  const properties = raw?.data?.properties;
  if (!name || !Array.isArray(properties)) return null;
  return {
    id: String(raw?.id ?? '').trim() || Date.now().toString(),
    name,
    date: typeof raw?.date === 'string' && raw.date ? raw.date : new Date().toISOString(),
    data: { properties },
  };
}

// --- Backend de archivo (dev local) -----------------------------------------

export function createFileStore(dir: string): StudiesStore {
  const file = path.join(dir, 'studies.json');
  const read = (): StudyRecord[] => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return [];
    }
  };
  const write = (items: StudyRecord[]) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(items, null, 2));
  };
  return {
    backend: 'file',
    async list() {
      return read().sort((a, b) => b.date.localeCompare(a.date));
    },
    async save(study) {
      const items = read().filter((s) => s.id !== study.id);
      items.push(study);
      write(items);
    },
    async remove(id) {
      write(read().filter((s) => s.id !== id));
    },
  };
}

// --- Backend Firestore (producción) ------------------------------------------

export function createFirestoreStore(): StudiesStore {
  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault() });
  }
  const col = getFirestore().collection('studies');
  return {
    backend: 'firestore',
    async list() {
      const snap = await col.orderBy('date', 'desc').get();
      return snap.docs.map((d) => d.data() as StudyRecord);
    },
    async save(study) {
      // Límite de Firestore: 1 MiB por documento (~3,000 propiedades).
      await col.doc(study.id).set(study);
    },
    async remove(id) {
      await col.doc(id).delete();
    },
  };
}

// --- Selección ----------------------------------------------------------------

export function createStudiesStore(dataDir: string): StudiesStore {
  const pref = process.env.STUDIES_BACKEND;
  // K_SERVICE la inyecta Cloud Run; GOOGLE_APPLICATION_CREDENTIALS es ADC manual.
  const hasCloudCreds = !!process.env.K_SERVICE || !!process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const useFirestore = pref === 'firestore' || (pref !== 'file' && hasCloudCreds);

  if (useFirestore) {
    try {
      return createFirestoreStore();
    } catch (err) {
      console.error('Firestore no disponible; usando almacén de archivo:', err);
    }
  }
  return createFileStore(dataDir);
}
