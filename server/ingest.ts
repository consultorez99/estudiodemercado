// ingest.ts — Endpoint de ingestión versionado del INVENTARIO hacia Supabase.
//
//   POST /ingest/v1/anuncios   (venta)
//   POST /ingest/v1/rentas     (renta)
//
// Contrato documentado en CONTRATO_DATOS_v1.md. Lo consume export_para_app.py
// (Fase A/B4) con un INGEST_TOKEN desde el entorno del launchd. El servidor
// escribe a Supabase con la SERVICE_ROLE key (server-side, nunca en el navegador).
//
// Comportamiento:
//   * Valida el payload con zod.
//   * UPSERT por hash_dedupe (llave estable = MD5(url) si no viene explícita).
//   * Ingest DIFERENCIAL (modo 'snapshot', default): por cada `fuente` del lote,
//     marca activo=false los anuncios de esa fuente que ya NO vinieron —en vez de
//     borrarlos— usando el timestamp del lote. En modo 'append' no desactiva nada
//     (para la importación manual de casos sueltos, que es un lote parcial).
//
// Versionado: la ruta lleva /v1/. Un cambio incompatible => /v2/ sin romper /v1/.

import crypto from 'crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

// ── Cliente Supabase (perezoso; service_role, server-side) ────────────────────
let _supa: SupabaseClient | null = null;

function getSupabase(): SupabaseClient | null {
  if (_supa) return _supa;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _supa = createClient(url, key, { auth: { persistSession: false } });
  return _supa;
}

const INGEST_TOKEN = process.env.INGEST_TOKEN;

// ── Validación del payload (zod) ──────────────────────────────────────────────
const numNullable = z.number().finite().nullable().optional();
const intNullable = z.number().int().nullable().optional();

const anuncioSchema = z.object({
  fuente: z.string().min(1),
  url: z.string().min(1),
  hash_dedupe: z.string().min(1).optional(), // si falta, se deriva de url
  precio: z.number().finite().positive(),
  operacion: z.enum(['venta']).optional(),
  tipo: z.string().nullable().optional(),
  area_m2: numNullable,
  area_lote_m2: numNullable,
  recamaras: intNullable,
  banos: numNullable,
  cajones: intNullable,
  colonia_canonica: z.string().nullable().optional(),
  colonia_confiable: z.boolean().nullable().optional(),
  zona: z.string().nullable().optional(),
  lat: numNullable,
  lng: numNullable,
  etapa_proyecto: z.enum(['preventa', 'nuevo', 'usado']).nullable().optional(),
  amenidades: z.array(z.string()).optional(),
  descripcion: z.string().nullable().optional(),
  fecha_publicacion: z.string().nullable().optional(),
  // Primera vez que el scraper vio el anuncio (ver CONTRATO_DATOS_v1.md).
  // Campo opcional: agregarlo no rompe /v1.
  fecha_primera_vista: z.string().nullable().optional(),
});

const rentaSchema = anuncioSchema
  .omit({ precio: true, operacion: true })
  .extend({
    renta_mensual: z.number().finite().positive(),
    operacion: z.enum(['renta']).optional(),
  });

const payloadSchema = (itemSchema: z.ZodTypeAny, key: 'anuncios' | 'rentas') =>
  z.object({
    modo: z.enum(['snapshot', 'append']).optional(), // default snapshot
    [key]: z.array(itemSchema).min(1),
  });

type AnuncioIn = z.infer<typeof anuncioSchema>;
type RentaIn = z.infer<typeof rentaSchema>;

const hashDedupe = (url: string, provided?: string): string =>
  provided && provided.trim()
    ? provided.trim()
    : crypto.createHash('md5').update(url.trim()).digest('hex');

// Mapea el item validado a la fila de la tabla, fijando el timestamp del lote.
function toRow(item: AnuncioIn | RentaIn, batchTs: string): Record<string, unknown> {
  const base = {
    fuente: item.fuente,
    url: item.url,
    hash_dedupe: hashDedupe(item.url, item.hash_dedupe),
    tipo: item.tipo ?? null,
    area_m2: item.area_m2 ?? null,
    area_lote_m2: item.area_lote_m2 ?? null,
    recamaras: item.recamaras ?? null,
    banos: item.banos ?? null,
    cajones: item.cajones ?? null,
    colonia_canonica: item.colonia_canonica ?? null,
    colonia_confiable: item.colonia_confiable ?? null,
    zona: item.zona ?? null,
    lat: item.lat ?? null,
    lng: item.lng ?? null,
    amenidades: item.amenidades ?? [],
    descripcion: item.descripcion ?? null,
    fecha_publicacion: item.fecha_publicacion ?? null,
    fecha_primera_vista: item.fecha_primera_vista ?? null,
    // fecha_captura = ÚLTIMA vez vista: se reescribe en cada UPSERT y es lo que
    // sostiene el ingest diferencial. La primera vista viaja aparte y es estable.
    fecha_captura: batchTs,
    activo: true,
  };
  if ('renta_mensual' in item) {
    return { ...base, renta_mensual: item.renta_mensual, operacion: 'renta' };
  }
  return {
    ...base,
    precio: (item as AnuncioIn).precio,
    operacion: 'venta',
    etapa_proyecto: (item as AnuncioIn).etapa_proyecto ?? null,
  };
}

// ── Núcleo del ingest: upsert + diferencial ───────────────────────────────────
async function ingest(
  supa: SupabaseClient,
  tabla: 'anuncios' | 'rentas',
  rows: Record<string, unknown>[],
  modo: 'snapshot' | 'append',
  batchTs: string,
): Promise<{ upserted: number; deactivated: number; por_fuente: Record<string, number> }> {
  const { data: up, error } = await supa
    .from(tabla)
    .upsert(rows, { onConflict: 'hash_dedupe' })
    .select('id');
  if (error) throw new Error(`upsert ${tabla}: ${error.message}`);
  const upserted = up?.length ?? 0;

  const por_fuente: Record<string, number> = {};
  let deactivated = 0;
  if (modo === 'snapshot') {
    // Por cada fuente del lote, desactiva lo que ya no vino (fecha_captura < lote).
    const fuentes = [...new Set(rows.map((r) => String(r.fuente)))];
    for (const f of fuentes) {
      const { data: off, error: eOff } = await supa
        .from(tabla)
        .update({ activo: false })
        .eq('fuente', f)
        .eq('activo', true)
        .lt('fecha_captura', batchTs)
        .select('id');
      if (eOff) throw new Error(`diferencial ${tabla}/${f}: ${eOff.message}`);
      por_fuente[f] = off?.length ?? 0;
      deactivated += off?.length ?? 0;
    }
  }
  return { upserted, deactivated, por_fuente };
}

// ── Auth del endpoint (Bearer INGEST_TOKEN) ───────────────────────────────────
function requireToken(req: Request, res: Response, next: NextFunction): void {
  if (!INGEST_TOKEN) return next(); // dev local: abierto (se advierte al arrancar)
  const auth = req.get('authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const token = bearer || req.get('x-ingest-token') || '';
  if (token !== INGEST_TOKEN) {
    res.status(401).json({ error: 'INGEST_TOKEN inválido o ausente.' });
    return;
  }
  next();
}

// Handler genérico para anuncios/rentas.
function makeHandler(tabla: 'anuncios' | 'rentas', key: 'anuncios' | 'rentas', schema: z.ZodTypeAny) {
  return async (req: Request, res: Response) => {
    // Validar el payload ANTES de tocar Supabase: una petición malformada
    // debe recibir 400 aunque la DB esté mal configurada.
    const parsed = payloadSchema(schema, key).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido', detalles: parsed.error.issues.slice(0, 10) });
    }
    const supa = getSupabase();
    if (!supa) {
      return res.status(500).json({
        error: 'Supabase no configurado (faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
      });
    }
    const body = parsed.data as { modo?: 'snapshot' | 'append' } & Record<string, unknown[]>;
    const modo = body.modo ?? 'snapshot';
    const batchTs = new Date().toISOString();
    const rows = (body[key] as (AnuncioIn | RentaIn)[]).map((it) => toRow(it, batchTs));
    try {
      const result = await ingest(supa, tabla, rows, modo, batchTs);
      return res.json({ ok: true, tabla, modo, lote: batchTs, ...result });
    } catch (err) {
      console.error(`Error en /ingest/v1/${key}:`, err);
      return res.status(500).json({ error: `No se pudo ingerir en ${tabla}.`, detalle: String(err) });
    }
  };
}

export function createIngestRouter(): Router {
  const router = Router();
  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Ingest-Token');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  router.get('/v1/health', (_req, res) =>
    res.json({ ok: true, supabase: !!getSupabase(), auth: !!INGEST_TOKEN }));
  router.post('/v1/anuncios', requireToken, makeHandler('anuncios', 'anuncios', anuncioSchema));
  router.post('/v1/rentas', requireToken, makeHandler('rentas', 'rentas', rentaSchema));
  return router;
}

export const ingestWarnings = (): string[] => {
  const w: string[] = [];
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    w.push('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY no definidos: /ingest/v1 responderá 500.');
  }
  if (!INGEST_TOKEN) {
    w.push('INGEST_TOKEN no definido: /ingest/v1 queda abierto (solo recomendable en dev local).');
  }
  return w;
};
