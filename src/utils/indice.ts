// Índice de precios por ANUNCIOS REPETIDOS.
//
// El problema que resuelve: comparar el precio/m² promedio de dos estudios mide
// sobre todo el cambio de COMPOSICIÓN de la muestra, no la plusvalía. Si en
// marzo el estudio traía sobre todo Centro y en agosto sobre todo Bosques del
// Prado, el "+18 %" resultante no dice nada del mercado — dice que se scrapearon
// colonias distintas.
//
// La solución estándar (Bailey-Muth-Nourse 1963, y la familia Case-Shiller que
// deriva de ella) es medir solo lo que se puede comparar consigo mismo: los
// mismos inmuebles en ambos periodos. Aquí el emparejamiento es por URL, que es
// la identidad estable del anuncio en el portal.
//
// Se usa una MEDIA RECORTADA de los cambios individuales: el promedio simple
// lo multiplica un anuncio que corrige un error de captura (de $450,000 a
// $4,500,000), y la mediana da exactamente 0 mientras menos de la mitad del
// inventario se mueva, que es el caso normal. Ver stats.ts.
//
// Limitación honesta que la UI debe comunicar: esto mide cambios de precio de
// LISTA sobre anuncios que siguen publicados. Los que se vendieron desaparecen
// de la muestra, y los que bajan de precio tienden a quedarse más tiempo — o
// sea el índice tiende a subestimar la apreciación real. No hay forma de
// corregirlo sin datos de cierre, que en México no son públicos.

import { mediaRecortada } from './stats';
import type { Property, SavedStudy } from '../types';

export interface PuntoIndice {
  fecha: string; // ISO del estudio
  etiqueta: string;
  indice: number; // base 100 en el primer periodo
  nEmparejados: number; // anuncios comparables con el periodo anterior
  cambioPeriodo: number | null; // variación (media recortada) vs. el periodo anterior
  // Promedio simple de precio/m², el cálculo anterior. Se conserva para poder
  // mostrar la diferencia entre ambos: es la evidencia del sesgo de composición.
  promedioM2: number;
  nTotal: number;
}

export interface ResultadoIndice {
  puntos: PuntoIndice[];
  // Apreciación acumulada del índice emparejado, de punta a punta.
  apreciacion: number | null;
  // La misma cifra calculada como antes (promedios simples), para contraste.
  apreciacionIngenua: number | null;
  // true si en algún tramo no hubo suficientes anuncios repetidos.
  tramosSinMuestra: number;
}

// Identidad del anuncio entre estudios. La URL es la llave fuerte; sin ella se
// arma una huella con los atributos que no cambian (el precio SÍ cambia, así
// que no puede entrar en la huella o ningún anuncio emparejaría nunca).
export const identidad = (p: Property): string =>
  p.url ? `url:${p.url}` : `f:${p.project}|${p.location}|${p.sqm}|${p.bedrooms ?? ''}`;

// Mínimo de anuncios repetidos para que la mediana signifique algo.
export const MIN_EMPAREJADOS = 5;

const promedioM2 = (props: Property[]): number => {
  const vals = props.filter((p) => p.sqm > 0 && p.price > 0).map((p) => p.price / p.sqm);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
};

export function indiceAnunciosRepetidos(estudios: SavedStudy[]): ResultadoIndice {
  const ordenados = [...estudios]
    .filter((e) => Array.isArray(e.data?.properties) && e.data.properties.length > 0)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  if (ordenados.length === 0) {
    return { puntos: [], apreciacion: null, apreciacionIngenua: null, tramosSinMuestra: 0 };
  }

  const puntos: PuntoIndice[] = [];
  let indice = 100;
  let tramosSinMuestra = 0;

  for (let i = 0; i < ordenados.length; i++) {
    const actual = ordenados[i];
    const props = actual.data.properties;
    let cambioPeriodo: number | null = null;
    let nEmparejados = 0;

    if (i > 0) {
      const previo = new Map<string, Property>();
      for (const p of ordenados[i - 1].data.properties) {
        if (p.price > 0) previo.set(identidad(p), p);
      }

      const cambios: number[] = [];
      for (const p of props) {
        if (p.price <= 0) continue;
        const antes = previo.get(identidad(p));
        if (!antes) continue;
        cambios.push(p.price / antes.price - 1);
      }
      nEmparejados = cambios.length;

      if (nEmparejados >= MIN_EMPAREJADOS) {
        // Media recortada: robusta al dato corrupto pero sensible a que solo
        // una parte del inventario se mueva (ver stats.ts).
        cambioPeriodo = mediaRecortada(cambios);
        indice *= 1 + cambioPeriodo;
      } else {
        // Sin muestra emparejada el índice NO se mueve: es mejor una serie
        // plana y declarada que un salto inventado con dos anuncios.
        tramosSinMuestra++;
      }
    }

    puntos.push({
      fecha: actual.date,
      etiqueta: actual.name,
      indice,
      nEmparejados,
      cambioPeriodo,
      promedioM2: promedioM2(props),
      nTotal: props.length,
    });
  }

  const primero = puntos[0];
  const ultimo = puntos[puntos.length - 1];
  const apreciacion = puntos.length >= 2 ? ultimo.indice / primero.indice - 1 : null;
  const apreciacionIngenua =
    puntos.length >= 2 && primero.promedioM2 > 0 ? ultimo.promedioM2 / primero.promedioM2 - 1 : null;

  return { puntos, apreciacion, apreciacionIngenua, tramosSinMuestra };
}
