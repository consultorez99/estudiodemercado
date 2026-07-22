// Genera data/mapeo_zonas.json: para cada string crudo distinto de ubicación,
// qué llave canónica produce el parser (src/utils/normalizarZona.ts) y con qué
// confianza. Es el artefacto de auditoría del mapeo — si una colonia sale mal,
// se corrige en src/utils/overrides_zonas.json y se regenera este archivo.
//
// Fuentes (solo lectura):
//   * data/workset-market.json — el workset exportado de la app.
//   * scraper_ags/listings_ags.db — la base del scraper; el string crudo se
//     compone "colonia, zona" igual que lo ve la app al importar.
//
// Uso: npm run mapeo:zonas

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizarZona } from '../src/utils/normalizarZona.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const conteo = new Map<string, { n: number; flagFalse: boolean }>();
const acumular = (raw: string, n: number, flagFalse: boolean): void => {
  const k = raw.trim();
  const prev = conteo.get(k) ?? { n: 0, flagFalse: false };
  conteo.set(k, { n: prev.n + n, flagFalse: prev.flagFalse || flagFalse });
};

// 1. Workset exportado de la app.
const worksetPath = join(ROOT, 'data', 'workset-market.json');
if (existsSync(worksetPath)) {
  const ws = JSON.parse(readFileSync(worksetPath, 'utf8'));
  for (const p of ws?.data?.properties ?? []) {
    acumular(String(p?.location ?? ''), 1, p?.coloniaConfiable === false || p?.colonia_confiable === 0);
  }
}

// 2. Base del scraper (si está presente en este checkout).
const dbPath = join(ROOT, 'scraper_ags', 'listings_ags.db');
if (existsSync(dbPath)) {
  const salida = execFileSync('sqlite3', [
    '-json',
    '-readonly',
    dbPath,
    "SELECT COALESCE(colonia,'') AS colonia, COALESCE(zona,'') AS zona, COALESCE(colonia_confiable,1) AS flag, COUNT(*) AS n FROM listings GROUP BY colonia, zona, colonia_confiable",
  ]).toString();
  const filas: { colonia: string; zona: string; flag: number; n: number }[] = salida.trim()
    ? JSON.parse(salida)
    : [];
  for (const f of filas) {
    const raw = f.zona ? `${f.colonia}, ${f.zona}` : f.colonia;
    acumular(raw, f.n, f.flag === 0);
  }
}

const entradas = [...conteo.entries()]
  .map(([raw, { n, flagFalse }]) => {
    const z = normalizarZona(raw);
    return {
      raw,
      llave: z.llave,
      colonia: z.colonia,
      municipio: z.municipio,
      confiable: z.confiable && !flagFalse,
      n,
    };
  })
  .sort((a, b) => b.n - a.n || a.raw.localeCompare(b.raw));

const destino = join(ROOT, 'data', 'mapeo_zonas.json');
writeFileSync(destino, JSON.stringify(entradas, null, 2) + '\n');

const confiables = entradas.filter((e) => e.confiable);
const noConfiables = entradas.filter((e) => !e.confiable);
const llaves = new Set(confiables.map((e) => e.llave));
const filasBucket = noConfiables.reduce((s, e) => s + e.n, 0);
const filasTotal = entradas.reduce((s, e) => s + e.n, 0);

console.log(`Mapeo escrito en ${destino}`);
console.log(`  Strings crudos distintos:   ${entradas.length}`);
console.log(`  Zonas canónicas (llaves):   ${llaves.size}`);
console.log(`  Strings no confiables:      ${noConfiables.length}`);
console.log(`  Filas en buckets "Otras":   ${filasBucket} de ${filasTotal}`);
