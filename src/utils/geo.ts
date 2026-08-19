// Exportación geoespacial del estudio: un punto por zona (colonia + municipio)
// con las métricas agregadas de esa zona, en GeoJSON (RFC 7946, WGS84).
//
// Por qué es por ZONA y no por anuncio: los anuncios no traen coordenadas. El
// mapa anterior se quitó justamente porque las inventaba. Lo único que se
// puede ubicar con dato real es la colonia, y el punto sale del catálogo
// colonias_centroides.json (mediana de los establecimientos del DENUE/INEGI en
// esa colonia; ver scraper_ags/geocodificar_colonias.py).
//
// Regla que no se rompe: una zona sin centroide NO se exporta con coordenadas
// aproximadas ni se apila en el centro del municipio — queda fuera del
// FeatureCollection y se reporta en `metadata.zonas_sin_centroide` para que
// quien abra el archivo sepa exactamente qué falta.

import { zonaDeFila } from './normalizarZona';
import { meanOrNull as promedio, medianOrNull as mediana } from './stats';
import { diasEnMercado, diasEnMercadoNum } from './mercado';
import type { Property } from '../types';

export interface Centroide {
  colonia: string;
  municipio: string;
  lat: number;
  lon: number;
  precision: 'colonia' | 'aproximada';
  metodo: string;
  fuente: string;
  asentamiento_denue?: string;
  n_establecimientos?: number;
  dispersion_m?: number;
}

interface Catalogo {
  centroides: Record<string, Centroide>;
  _fuente?: { nombre?: string };
}

// El catálogo son ~1600 colonias del estado (≈650 KB) y solo hace falta al
// exportar, así que se carga bajo demanda para que no entre al bundle inicial.
let catalogoPendiente: Promise<Catalogo> | null = null;

export const cargarCatalogo = (): Promise<Catalogo> => {
  if (!catalogoPendiente) {
    catalogoPendiente = import('./colonias_centroides.json').then(
      (m) => (m.default ?? m) as unknown as Catalogo,
    );
  }
  return catalogoPendiente;
};

export async function centroideDeZona(llave: string): Promise<Centroide | null> {
  const { centroides } = await cargarCatalogo();
  return centroides[llave] ?? null;
}

// --- Agregados por zona -------------------------------------------------------

const redondear = (n: number | null, decimales = 0): number | null =>
  n === null ? null : Number(n.toFixed(decimales));

export interface ZonaSinCentroide {
  colonia: string;
  municipio: string;
  n_anuncios: number;
  motivo: 'sin_centroide' | 'zona_no_identificada';
}

// Para exportar basta que la llave sea resoluble; NO se exige zona.confiable.
// El flag `confiable` de normalizarZona es más estricto a propósito (exige que
// el municipio venga explícito en el string) porque alimenta el dropdown y el
// ranking. Muchos worksets traen la ubicación como "Arroyo El Molino" a secas:
// la llave sale bien, el municipio se asume Aguascalientes y el centroide es
// correcto. Se exporta, pero el punto lleva `zona_confiable: false` para que en
// el SIG se pueda filtrar.

export interface FeatureZona {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: Record<string, string | number | null>;
}

export interface GeoJSONEstudio {
  type: 'FeatureCollection';
  name: string;
  metadata: {
    generado: string;
    unidad: string;
    fuente_geometria: string;
    anuncios_totales: number;
    anuncios_exportados: number;
    zonas_exportadas: number;
    zonas_sin_centroide: ZonaSinCentroide[];
  };
  features: FeatureZona[];
}

/**
 * Construye el FeatureCollection del estudio activo. Devuelve también el
 * recuento de lo que quedó fuera para poder avisarlo en la UI.
 */
export async function estudioAGeoJSON(
  properties: Property[],
  nombre = 'estudio_mercado_zonas',
): Promise<GeoJSONEstudio> {
  const catalogo = await cargarCatalogo();
  const centroideDe = (llave: string): Centroide | null => catalogo.centroides[llave] ?? null;

  const porZona = new Map<
    string,
    { colonia: string; municipio: string; confiable: boolean; municipioExplicito: boolean; filas: Property[] }
  >();
  const sinZona: ZonaSinCentroide[] = [];
  let anunciosSinZona = 0;

  for (const p of properties) {
    const z = zonaDeFila(p);
    if (!z.llave) {
      anunciosSinZona++;
      continue;
    }
    let grupo = porZona.get(z.llave);
    if (!grupo) {
      grupo = { colonia: z.colonia, municipio: z.municipio, confiable: true, municipioExplicito: true, filas: [] };
      porZona.set(z.llave, grupo);
    }
    grupo.confiable = grupo.confiable && z.confiable;
    grupo.municipioExplicito = grupo.municipioExplicito && z.municipioExplicito;
    grupo.filas.push(p);
  }

  if (anunciosSinZona > 0) {
    sinZona.push({
      colonia: '(sin colonia identificable)',
      municipio: '—',
      n_anuncios: anunciosSinZona,
      motivo: 'zona_no_identificada',
    });
  }

  const features: FeatureZona[] = [];
  let exportados = 0;

  for (const [llave, grupo] of porZona) {
    const centro = centroideDe(llave);
    if (!centro) {
      sinZona.push({
        colonia: grupo.colonia,
        municipio: grupo.municipio,
        n_anuncios: grupo.filas.length,
        motivo: 'sin_centroide',
      });
      continue;
    }

    const precios = grupo.filas.map((p) => p.price).filter((n) => n > 0);
    const metros = grupo.filas.map((p) => p.sqm).filter((n) => n > 0);
    const precioM2 = grupo.filas.filter((p) => p.price > 0 && p.sqm > 0).map((p) => p.price / p.sqm);
    const dias = grupo.filas
      .map((p) => diasEnMercadoNum(p))
      .filter((n): n is number => n !== null);
    // Si algún anuncio de la zona solo tiene límite inferior, la mediana de la
    // zona también lo es: el SIG debe poder distinguirlo.
    const diasSonMinimo = grupo.filas.some((p) => diasEnMercado(p)?.esMinimo);

    exportados += grupo.filas.length;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [centro.lon, centro.lat] },
      properties: {
        llave,
        colonia: grupo.colonia,
        municipio: grupo.municipio,
        zona_confiable: grupo.confiable ? 1 : 0,
        // 0 = el municipio no venía en el dato y se asumió Aguascalientes.
        // Permite filtrar en el SIG los puntos con municipio inferido.
        municipio_explicito: grupo.municipioExplicito ? 1 : 0,
        n_anuncios: grupo.filas.length,
        n_venta: grupo.filas.filter((p) => p.operation === 'venta').length,
        n_renta: grupo.filas.filter((p) => p.operation === 'renta').length,
        precio_promedio: redondear(promedio(precios)),
        precio_mediana: redondear(mediana(precios)),
        m2_promedio: redondear(promedio(metros), 1),
        m2_mediana: redondear(mediana(metros), 1),
        precio_m2_promedio: redondear(promedio(precioM2)),
        precio_m2_mediana: redondear(mediana(precioM2)),
        dias_mercado_mediana: redondear(mediana(dias)),
        dias_mercado_es_minimo: dias.length > 0 && diasSonMinimo ? 1 : 0,
        precision_geo: centro.precision,
        metodo_geo: centro.metodo,
        fuente_geo: centro.fuente,
        asentamiento_geo: centro.asentamiento_denue ?? null,
        n_establec_geo: centro.n_establecimientos ?? null,
        dispersion_m: centro.dispersion_m ?? null,
      },
    });
  }

  features.sort(
    (a, b) =>
      (b.properties.n_anuncios as number) - (a.properties.n_anuncios as number) ||
      String(a.properties.colonia).localeCompare(String(b.properties.colonia)),
  );

  return {
    type: 'FeatureCollection',
    name: nombre,
    metadata: {
      generado: new Date().toISOString(),
      unidad: 'zona (colonia + municipio); un punto representativo por zona, no la ubicación del inmueble',
      fuente_geometria: catalogo._fuente?.nombre ?? 'DENUE (INEGI)',
      anuncios_totales: properties.length,
      anuncios_exportados: exportados,
      zonas_exportadas: features.length,
      zonas_sin_centroide: sinZona.sort((a, b) => b.n_anuncios - a.n_anuncios),
    },
    features,
  };
}
