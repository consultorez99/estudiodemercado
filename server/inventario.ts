// inventario.ts — Lectura del inventario que vive en Supabase.
//
//   GET /api/inventario  ->  { venta: Property[], renta: Property[], meta }
//
// Cierra el lazo que faltaba: `/ingest/v1` escribía el inventario semanal a
// Supabase (deduplicado, con marca temporal y flag `activo`) y la app no lo leía
// nunca — se alimentaba solo de localStorage y del inbox de la extensión. O sea
// que el scraping desatendido llenaba una base que nadie consultaba mientras el
// usuario seguía importando a mano.
//
// La lectura pasa por el servidor y no por supabase-js en el navegador, aunque
// la RLS permita SELECT con la anon key: así el navegador no carga ninguna
// credencial y la app mantiene la misma forma que ya usa para Firestore (el
// cliente nunca habla directo con la base).
//
// El mapeo a `Property` vive aquí, junto al esquema de la tabla, para que la app
// reciba exactamente su forma canónica y no tenga que conocer nombres de
// columnas de Postgres.

import { Router, type Request, type Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let _supa: SupabaseClient | null = null;

// Se prefiere la anon key: esta ruta SOLO lee, y la RLS ya abre SELECT a anon
// (ver 0002_rls.sql). Si no está definida, cae a la service_role que el ingest
// ya necesita, para no exigir configuración nueva en un despliegue existente.
function getSupabase(): SupabaseClient | null {
  if (_supa) return _supa;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _supa = createClient(url, key, { auth: { persistSession: false } });
  return _supa;
}

// Tope de filas por consulta. Supabase corta en 1000 por defecto; se pagina
// explícitamente para no devolver un inventario truncado en silencio.
const PAGINA = 1000;
const MAX_FILAS = 20000;

export type Operacion = 'venta' | 'renta';

// Fila tal como la devuelve Postgres (subconjunto que la app usa).
export interface FilaInventario {
  id: number;
  hash_dedupe?: string | null;
  fuente: string | null;
  url: string | null;
  precio?: number | null;
  renta_mensual?: number | null;
  tipo: string | null;
  area_m2: number | null;
  area_lote_m2: number | null;
  recamaras: number | null;
  banos: number | null;
  cajones: number | null;
  colonia_canonica: string | null;
  colonia_confiable: boolean | null;
  zona: string | null;
  etapa_proyecto?: string | null;
  amenidades: unknown;
  fecha_publicacion: string | null;
  fecha_primera_vista: string | null;
  fecha_captura: string | null;
}

const COLUMNAS_COMUNES =
  'id, hash_dedupe, fuente, url, tipo, area_m2, area_lote_m2, recamaras, banos, cajones, ' +
  'colonia_canonica, colonia_confiable, zona, amenidades, fecha_publicacion, ' +
  'fecha_primera_vista, fecha_captura';

const ETAPAS: Record<string, string> = { preventa: 'Preventa', nuevo: 'Nuevo', usado: 'Usado' };

// `location` de la app = el texto con el que se agrupa por zona. Se arma
// "colonia, municipio" cuando hay ambos porque el parser de zonas de la app lee
// el municipio del string; mandar solo la colonia lo obligaría a asumirlo.
export function ubicacion(fila: FilaInventario): string {
  const colonia = (fila.colonia_canonica ?? '').trim();
  const municipio = (fila.zona ?? '').trim();
  if (colonia && municipio) return `${colonia}, ${municipio}`;
  return colonia || municipio || 'Unknown';
}

export function aProperty(fila: FilaInventario, operacion: Operacion, idx = 0) {
  const precio = operacion === 'renta' ? fila.renta_mensual : fila.precio;
  return {
    id: fila.id ?? idx + 1,
    // Los portales no dan nombre de proyecto; se usa el tipo para que la tabla
    // muestre algo informativo en vez de "N/A" repetido.
    project: (fila.tipo ?? '').trim() || 'Anuncio',
    location: ubicacion(fila),
    price: Number(precio) || 0,
    sqm: Number(fila.area_m2) || 0,
    lotSqm: fila.area_lote_m2 ?? null,
    bedrooms: fila.recamaras ?? null,
    bathrooms: fila.banos ?? null,
    parking: fila.cajones ?? null,
    postalCode: null,
    amenities: Array.isArray(fila.amenidades) ? fila.amenidades.map(String) : [],
    status: ETAPAS[String(fila.etapa_proyecto ?? '').toLowerCase()] ?? 'Usado',
    operation: operacion,
    // Nunca un entero congelado: la app deriva los días de las fechas.
    daysOnMarket: null,
    importedAt: null,
    fecha_publicacion: fila.fecha_publicacion,
    fecha_primera_vista: fila.fecha_primera_vista,
    fecha_captura: fila.fecha_captura,
    colonia_confiable: fila.colonia_confiable,
    // Identidad estable del anuncio: con ella la app cruza el inventario con
    // el historial de precios (/api/precios) sin depender de la URL.
    hash_dedupe: fila.hash_dedupe ?? null,
    url: fila.url ?? undefined,
  };
}

async function leerTabla(
  supa: SupabaseClient,
  tabla: 'anuncios' | 'rentas',
  operacion: Operacion,
): Promise<{ filas: ReturnType<typeof aProperty>[]; truncado: boolean }> {
  const columnas = `${COLUMNAS_COMUNES}, ${operacion === 'renta' ? 'renta_mensual' : 'precio, etapa_proyecto'}`;
  const acumulado: FilaInventario[] = [];

  for (let desde = 0; desde < MAX_FILAS; desde += PAGINA) {
    const { data, error } = await supa
      .from(tabla)
      .select(columnas)
      .eq('activo', true)
      .order('id', { ascending: true })
      .range(desde, desde + PAGINA - 1);
    if (error) throw new Error(`select ${tabla}: ${error.message}`);
    const lote = (data ?? []) as unknown as FilaInventario[];
    acumulado.push(...lote);
    if (lote.length < PAGINA) {
      return { filas: acumulado.map((f, i) => aProperty(f, operacion, i)), truncado: false };
    }
  }
  return { filas: acumulado.map((f, i) => aProperty(f, operacion, i)), truncado: true };
}

export function createInventarioRouter(): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    const supa = getSupabase();
    if (!supa) {
      // 503 y no 500: no es un fallo, es una capacidad no configurada. El
      // cliente lo usa para ocultar el botón en vez de mostrar un error.
      return res.status(503).json({
        error: 'Inventario en Supabase no configurado (faltan SUPABASE_URL y una key).',
        configurado: false,
      });
    }
    try {
      const [venta, renta] = await Promise.all([
        leerTabla(supa, 'anuncios', 'venta'),
        leerTabla(supa, 'rentas', 'renta'),
      ]);
      const fechas = [...venta.filas, ...renta.filas]
        .map((f) => f.fecha_captura)
        .filter((f): f is string => !!f);
      return res.json({
        configurado: true,
        venta: venta.filas,
        renta: renta.filas,
        meta: {
          n_venta: venta.filas.length,
          n_renta: renta.filas.length,
          truncado: venta.truncado || renta.truncado,
          ultima_captura: fechas.length ? fechas.reduce((a, b) => (a > b ? a : b)) : null,
        },
      });
    } catch (err) {
      console.error('Error leyendo el inventario de Supabase:', err);
      return res.status(500).json({ error: 'No se pudo leer el inventario.', detalle: String(err) });
    }
  });

  return router;
}
