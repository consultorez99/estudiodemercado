// precios.ts — Lectura del historial de precios.
//
//   GET /api/precios  ->  { observaciones: [{ hash, precio, precioPrevio, observadoEn }] }
//
// La tabla `precio_historico` (migración 0004) se llenaba por trigger desde el
// primer ingest, pero nadie la leía: exactamente el mismo problema que tenía el
// inventario antes de /api/inventario. Esto lo cierra.
//
// Devuelve las observaciones crudas y no agregados, a propósito: el análisis
// (descuento sobre lista, tiempo hasta el primer ajuste, índice encadenado)
// vive en src/utils/precios.ts junto al resto del análisis de la app, donde se
// puede filtrar por zona y probar sin base de datos. La tabla es chica por
// diseño — solo tiene filas en los CAMBIOS, no una por corrida.

import { Router, type Request, type Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let _supa: SupabaseClient | null = null;

function getSupabase(): SupabaseClient | null {
  if (_supa) return _supa;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _supa = createClient(url, key, { auth: { persistSession: false } });
  return _supa;
}

const PAGINA = 1000;
const MAX_FILAS = 50000;

export interface FilaHistorico {
  tabla: string;
  hash_dedupe: string;
  precio: number | string;
  precio_previo: number | string | null;
  observado_en: string;
}

// Postgres devuelve `numeric` como string para no perder precisión; la app
// trabaja con números, así que la conversión se hace aquí y no en el cliente.
const aNumero = (v: number | string | null): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

export function aObservacion(fila: FilaHistorico) {
  return {
    hash: fila.hash_dedupe,
    tabla: fila.tabla,
    precio: aNumero(fila.precio) ?? 0,
    precioPrevio: aNumero(fila.precio_previo),
    observadoEn: fila.observado_en,
  };
}

export function createPreciosRouter(): Router {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const supa = getSupabase();
    if (!supa) {
      return res.status(503).json({
        error: 'Historial de precios no disponible (Supabase no configurado).',
        configurado: false,
      });
    }

    // Por defecto solo el historial de VENTA: mezclar rentas mensuales con
    // precios de venta en el mismo índice no tendría lectura.
    const tabla = req.query.tabla === 'rentas' ? 'rentas' : 'anuncios';

    try {
      const acumulado: FilaHistorico[] = [];
      let truncado = true;
      for (let desde = 0; desde < MAX_FILAS; desde += PAGINA) {
        const { data, error } = await supa
          .from('precio_historico')
          .select('tabla, hash_dedupe, precio, precio_previo, observado_en')
          .eq('tabla', tabla)
          .order('observado_en', { ascending: true })
          .range(desde, desde + PAGINA - 1);
        if (error) throw new Error(`select precio_historico: ${error.message}`);
        const lote = (data ?? []) as unknown as FilaHistorico[];
        acumulado.push(...lote);
        if (lote.length < PAGINA) {
          truncado = false;
          break;
        }
      }

      const observaciones = acumulado.map(aObservacion);
      return res.json({
        configurado: true,
        tabla,
        observaciones,
        meta: {
          n_observaciones: observaciones.length,
          n_anuncios: new Set(observaciones.map((o) => o.hash)).size,
          truncado,
        },
      });
    } catch (err) {
      console.error('Error leyendo el historial de precios:', err);
      return res.status(500).json({ error: 'No se pudo leer el historial de precios.', detalle: String(err) });
    }
  });

  return router;
}
