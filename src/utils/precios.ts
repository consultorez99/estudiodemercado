// Análisis del historial de precios (tabla `precio_historico`).
//
// El trigger de la migración 0004 escribe una fila por alta y una por cada
// CAMBIO de precio. Eso habilita tres cosas que antes no existían:
//
//   1. Descuento sobre precio de lista — cuánto baja de verdad el mercado entre
//      lo que se pide al publicar y lo que se pide hoy. Es la señal más
//      accionable que da un portal: en México no hay registro público de
//      precios de cierre, así que el ajuste sobre lista es lo más cerca que se
//      puede estar del descuento real de negociación.
//   2. Tiempo hasta el primer ajuste — cuánto aguanta un vendedor antes de
//      mover el precio. Informa la velocidad de absorción de la pro-forma.
//   3. Un índice de precios CONTINUO, sin depender de que alguien archive
//      estudios a mano (que es de lo que dependía utils/indice.ts).
//
// Sesgo que hay que declarar, el mismo de indice.ts: esto mide precios de
// LISTA de anuncios que siguen publicados. Los que se vendieron desaparecen del
// inventario, y los que bajan de precio tienden a quedarse más tiempo, así que
// la muestra sobre-representa lo que no se ha vendido. El descuento medido es
// un piso, no el descuento de negociación completo.

import { median, mediaRecortada } from './stats';
import { MS_POR_DIA } from './mercado';

export interface ObservacionPrecio {
  hash: string; // hash_dedupe: identidad estable del anuncio
  precio: number;
  precioPrevio: number | null; // null = alta del anuncio
  observadoEn: string; // ISO
}

export interface ResumenAjustes {
  nAnuncios: number; // anuncios con historial
  nConAjuste: number; // los que movieron el precio al menos una vez
  pctConAjuste: number;
  bajaron: number;
  subieron: number;
  // Mediana del cambio acumulado ENTRE LOS QUE AJUSTARON (negativo = bajada).
  // No se promedia con los que no se movieron: mezclarlos diluye la cifra y
  // responde otra pregunta ("cuánto se mueve el mercado" en vez de "cuánto
  // cede quien cede").
  cambioMedianoEntreAjustados: number | null;
  descuentoMedianoEntreBajadas: number | null;
  diasHastaPrimerAjuste: number | null; // mediana
}

// Agrupa las observaciones por anuncio y las ordena en el tiempo.
export function seriesPorAnuncio(obs: ObservacionPrecio[]): Map<string, ObservacionPrecio[]> {
  const porHash = new Map<string, ObservacionPrecio[]>();
  for (const o of obs) {
    if (!o.hash || !Number.isFinite(o.precio) || o.precio <= 0) continue;
    if (!Number.isFinite(Date.parse(o.observadoEn))) continue;
    porHash.set(o.hash, [...(porHash.get(o.hash) ?? []), o]);
  }
  for (const [hash, serie] of porHash) {
    porHash.set(hash, [...serie].sort((a, b) => Date.parse(a.observadoEn) - Date.parse(b.observadoEn)));
  }
  return porHash;
}

export function resumenAjustes(obs: ObservacionPrecio[]): ResumenAjustes {
  const series = seriesPorAnuncio(obs);

  const cambios: number[] = [];
  const bajadas: number[] = [];
  const diasPrimerAjuste: number[] = [];
  let bajaron = 0;
  let subieron = 0;

  for (const serie of series.values()) {
    if (serie.length < 2) continue; // solo el alta: nunca ajustó

    const inicial = serie[0];
    const actual = serie[serie.length - 1];
    const cambio = actual.precio / inicial.precio - 1;
    cambios.push(cambio);
    if (cambio < 0) {
      bajaron++;
      bajadas.push(cambio);
    } else if (cambio > 0) {
      subieron++;
    }

    const dias = (Date.parse(serie[1].observadoEn) - Date.parse(inicial.observadoEn)) / MS_POR_DIA;
    if (dias >= 0) diasPrimerAjuste.push(Math.floor(dias));
  }

  const nAnuncios = series.size;
  const nConAjuste = cambios.length;

  return {
    nAnuncios,
    nConAjuste,
    pctConAjuste: nAnuncios > 0 ? nConAjuste / nAnuncios : 0,
    bajaron,
    subieron,
    cambioMedianoEntreAjustados: nConAjuste > 0 ? median(cambios) : null,
    descuentoMedianoEntreBajadas: bajadas.length > 0 ? median(bajadas) : null,
    diasHastaPrimerAjuste: diasPrimerAjuste.length > 0 ? Math.round(median(diasPrimerAjuste)) : null,
  };
}

// --- Índice continuo ---------------------------------------------------------

export interface PuntoIndicePrecios {
  periodo: string; // 'YYYY-MM'
  indice: number; // base 100 en el primer periodo con muestra
  nEmparejados: number;
  cambioPeriodo: number | null; // media recortada del cambio vs. el periodo previo
}

// Mínimo de anuncios comparables para publicar un movimiento; mismo criterio
// que utils/indice.ts, para que las dos series se lean igual.
export const MIN_EMPAREJADOS_PRECIOS = 5;

const periodoDe = (iso: string): string => iso.slice(0, 7);

// Precio vigente de cada anuncio al CIERRE de cada periodo. El historial solo
// tiene filas en los cambios, así que el precio se arrastra hacia adelante: un
// anuncio que no se movió sigue valiendo lo mismo, y eso es justo lo que
// permite compararlo consigo mismo en el periodo siguiente.
export function preciosPorPeriodo(obs: ObservacionPrecio[]): Map<string, Map<string, number>> {
  const series = seriesPorAnuncio(obs);
  const periodos = [...new Set(obs.map((o) => periodoDe(o.observadoEn)))].sort();
  const salida = new Map<string, Map<string, number>>();

  for (const periodo of periodos) {
    const corte = new Map<string, number>();
    for (const [hash, serie] of series) {
      // Última observación con periodo <= el actual.
      let vigente: number | null = null;
      for (const o of serie) {
        if (periodoDe(o.observadoEn) <= periodo) vigente = o.precio;
        else break;
      }
      if (vigente !== null) corte.set(hash, vigente);
    }
    salida.set(periodo, corte);
  }
  return salida;
}

// Índice encadenado de anuncios repetidos, construido desde el historial en vez
// de desde estudios archivados a mano. Misma metodología que utils/indice.ts
// (media recortada de los cambios individuales, sin mover el índice cuando no
// hay muestra suficiente), pero continuo y sin intervención del usuario.
export function indiceDesdeHistorial(obs: ObservacionPrecio[]): PuntoIndicePrecios[] {
  const porPeriodo = preciosPorPeriodo(obs);
  const periodos = [...porPeriodo.keys()];
  if (periodos.length === 0) return [];

  const puntos: PuntoIndicePrecios[] = [];
  let indice = 100;

  periodos.forEach((periodo, i) => {
    let cambioPeriodo: number | null = null;
    let nEmparejados = 0;

    if (i > 0) {
      const previo = porPeriodo.get(periodos[i - 1])!;
      const actual = porPeriodo.get(periodo)!;
      const cambios: number[] = [];
      for (const [hash, precio] of actual) {
        const antes = previo.get(hash);
        if (antes && antes > 0) cambios.push(precio / antes - 1);
      }
      nEmparejados = cambios.length;
      if (nEmparejados >= MIN_EMPAREJADOS_PRECIOS) {
        // Media recortada y no mediana: ver la nota en stats.ts — la mediana
        // deja el índice clavado en 0 mientras menos de la mitad del inventario
        // se mueva, que es el caso normal mes a mes.
        cambioPeriodo = mediaRecortada(cambios);
        indice *= 1 + cambioPeriodo;
      }
    }

    puntos.push({ periodo, indice, nEmparejados, cambioPeriodo });
  });

  return puntos;
}
