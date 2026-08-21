// Normalización de zonas para AGRUPAR y FILTRAR en la capa de presentación.
// El `location` crudo de cada fila nunca se muta ni se muestra modificado:
// aquí solo se deriva una llave canónica (colonia + municipio) para que la
// misma colonia real no aparezca fragmentada en varias llaves del dropdown,
// el ranking y las métricas.
//
// El dato llega con verbosidad muy dispar según la fuente: desde "Pocitos,
// Aguascalientes" hasta direcciones completas tipo "VALVANERA #183, Col.
// Rancho Santa Mónica, Aguascalientes, Aguascalientes, México, C.P. 20218".
// Orden de señales del parser (de más a menos confiable):
//   1. "Col. X" dentro del string — marca explícita de colonia.
//   2. Primer segmento antes de la coma, limpiando prefijos genéricos.
// Si no se identifica colonia, la fila queda confiable=false y se agrupa en el
// bucket "Otras zonas de {municipio} (ubicación aproximada)".
//
// `confiable` NO exige que el municipio venga explícito. Exigirlo apagaba en
// silencio dos funciones del Dashboard: ni un solo anuncio lo cumplía (0 de 45
// en la semilla, 0 de 469 en el scraper), así que el ranking "Precio por m² por
// Zona" quedaba oculto y el combobox colapsaba las 23 colonias en un único
// bucket "Otras zonas". La causa está aguas arriba: el pipeline guarda colonia
// y municipio en columnas separadas (colonia='Gral. Ignacio Zaragoza',
// zona='Jesús María') y a `Property.location` solo viaja la colonia, así que el
// municipio nunca puede venir en el string. Mientras eso no se corrija en el
// contrato de datos, asumir Aguascalientes —capital y grueso del mercado— y
// marcarlo con `municipioExplicito: false` es más útil y más honesto que
// declarar toda la base inutilizable. Es la misma decisión que ya tomaba
// utils/geo.ts para exportar el GeoJSON.
//
// Los casos que el parser no pueda resolver se corrigen a mano en
// overrides_zonas.json (llave = string crudo exacto), nunca hardcodeados aquí.
//
// Este módulo es la ÚNICA definición de zona de la app: lo consumen el
// Dashboard, yield, cap rate, liquidez, el modelo hedónico y el export a SIG,
// todos por medio de grupoDeZona(). El antiguo utils/location.ts quedó
// eliminado.

import overridesRaw from './overrides_zonas.json';

export interface ZonaNormalizada {
  colonia: string; // nombre para display: Title Case, con acentos ('' si no identificable)
  municipio: string;
  llave: string; // canónica: "colonia|municipio" en minúsculas sin acentos ('' si no hay colonia)
  confiable: boolean;
  // true = el municipio venía en el string; false = se asumió Aguascalientes.
  // Va aparte de `confiable` a propósito: que el municipio no venga explícito
  // NO invalida la zona (ver la nota sobre confiable más abajo), pero sí es
  // información que el usuario y el SIG deben poder ver y filtrar.
  municipioExplicito: boolean;
}

// Fila mínima que este módulo sabe clasificar (Property la cumple).
export interface FilaConZona {
  location: string;
  coloniaConfiable?: boolean | null;
}

export const sinAcentos = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const slug = (s: string): string => sinAcentos(s).toLowerCase().replace(/\s+/g, ' ').trim();

// "San Francisco de los Romo" (nombre oficial sin s) aparece así en el
// scraper; se canoniza a la forma con s usada en el resto de la app.
const MUNICIPIOS: { display: string; alias: string[] }[] = [
  { display: 'Jesús María', alias: ['jesus maria'] },
  { display: 'Rincón de Romos', alias: ['rincon de romos'] },
  { display: 'San Francisco de los Romos', alias: ['san francisco de los romos', 'san francisco de los romo'] },
  { display: 'Calvillo', alias: ['calvillo'] },
  { display: 'Pabellón de Arteaga', alias: ['pabellon de arteaga'] },
  { display: 'Aguascalientes', alias: ['aguascalientes'] },
];

const matchMunicipio = (segmento: string): string | null => {
  const s = slug(segmento);
  for (const m of MUNICIPIOS) if (m.alias.includes(s)) return m.display;
  return null;
};

// "Col. X" / "Colonia X" como segmento: la señal explícita de colonia.
const MARCA_COLONIA = /^col(?:onia)?\.?\s+(.+)$/i;

// Prefijos de tipo de asentamiento — solo al inicio del nombre. "Residencial"
// y "Rancho" sueltos quedan fuera a propósito: son parte de nombres reales
// ("Residencial del Valle", "Rancho Santa Mónica"). "Rancho o rancheria" sí es
// genérico: es la etiqueta de INEGI para geocodificación sin colonia exacta.
const PREFIJO_GENERICO =
  /^(?:fraccionamiento|fracc\.?|condominio residencial|condominio|rancho o rancher[ií]a|privada|barrio|ejido|pueblo|colonia|col\.?)\s+/i;

// Un primer segmento que empieza con tipo de vialidad es dirección, no zona.
const TIPO_VIALIDAD =
  /^(?:av\.?|avenida|blvd\.?|blvrd\.?|boulevard|bulevar|calle|calz\.?|calzada|carr\.?|carretera|circuito|prol\.?|prolongaci[oó]n|camino|perif[eé]rico|anillo|glorieta|km\.?)\b/i;

// Ruido de dirección que se elimina antes de segmentar: números de calle
// (#183, #s/n), códigos postales (C.P. 20218 y el "20218" pegado al
// municipio) y la abreviatura del estado ("Ags.").
const limpiar = (raw: string): string =>
  raw
    .replace(/#\s*(?:s\/n|\d+\w*)/gi, ' ')
    .replace(/,?\s*c\.?\s?p\.?\s*\d{4,5}/gi, ' ')
    .replace(/\b\d{5}\b/g, ' ')
    .replace(/\bags\.?(?=[\s,]|$)/gi, ' ')
    .replace(/\s+/g, ' ');

const MINUSCULAS = new Set(['de', 'del', 'y', 'a', 'en']);
const ROMANO = /^[ivx]{2,3}$/i;

// Title Case consistente conservando acentos: "TROJES DE ALONSO" → "Trojes de
// Alonso", "LindaVIsta" → "Lindavista". Los artículos El/La/Los/Las se dejan
// capitalizados ("Arroyo El Molino"), igual que en los datos existentes.
const titleCase = (nombre: string): string =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      if (ROMANO.test(w) && !MINUSCULAS.has(w.toLowerCase())) return w.toUpperCase();
      if (w === w.toUpperCase() && w.length <= 3 && !/[aeiouáéíóú]/i.test(w)) return w; // siglas: SCT
      if (i > 0 && MINUSCULAS.has(w.toLowerCase())) return w.toLowerCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');

interface Override {
  colonia: string;
  municipio: string;
  confiable?: boolean;
}

const OVERRIDES: Record<string, Override> = Object.fromEntries(
  Object.entries(overridesRaw as Record<string, unknown>).filter(
    ([k, v]) =>
      !k.startsWith('_') &&
      typeof (v as Override)?.colonia === 'string' &&
      typeof (v as Override)?.municipio === 'string',
  ),
) as Record<string, Override>;

export function normalizarZona(raw: string): ZonaNormalizada {
  const original = (raw ?? '').trim();

  const override = OVERRIDES[original];
  if (override) {
    return {
      colonia: override.colonia,
      municipio: override.municipio,
      llave: `${slug(override.colonia)}|${slug(override.municipio)}`,
      confiable: override.confiable ?? true,
      municipioExplicito: true, // el override lo declara a mano
    };
  }

  const segmentos = limpiar(original)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && slug(s) !== 'mexico');

  if (segmentos.length === 0) {
    return { colonia: '', municipio: 'Aguascalientes', llave: '', confiable: false, municipioExplicito: false };
  }

  // Señal 1: el último segmento "Col. X" (en direcciones completas es la
  // colonia postal, aunque antes aparezcan calle o condominio).
  let idxColonia = -1;
  let nombre = '';
  let viaMarcaCol = false;
  for (let i = segmentos.length - 1; i >= 0; i--) {
    const m = segmentos[i].match(MARCA_COLONIA);
    if (m) {
      idxColonia = i;
      nombre = m[1];
      viaMarcaCol = true;
      break;
    }
  }

  // Señal 2: primer segmento. Si parece calle, el string era pura dirección.
  let esDireccion = false;
  if (!viaMarcaCol) {
    idxColonia = 0;
    nombre = segmentos[0];
    esDireccion = TIPO_VIALIDAD.test(nombre);
  }

  // Prefijos genéricos solo como prefijo inicial (en bucle: "Fracc. Col. X").
  let antes = '';
  while (antes !== nombre) {
    antes = nombre;
    nombre = nombre.replace(PREFIJO_GENERICO, '').trim();
  }

  // Municipio: solo en los segmentos DESPUÉS de la colonia (un "jesus maria"
  // que precede a "Col. X" es ruido, no el municipio). "Aguascalientes" es a
  // la vez capital y estado, así que un municipio no-capital siempre gana.
  let municipio: string | null = null;
  for (let i = idxColonia + 1; i < segmentos.length; i++) {
    const m = matchMunicipio(segmentos[i]);
    if (m && m !== 'Aguascalientes') {
      municipio = m;
      break;
    }
    if (m && municipio === null) municipio = m;
  }
  const municipioDetectado = municipio !== null;

  // "Jesús María, Aguascalientes": el "nombre" es un municipio, no una
  // colonia — no hay colonia identificable y el bucket debe ser el suyo.
  const muniComoColonia = matchMunicipio(nombre);
  if (!viaMarcaCol && muniComoColonia) {
    return { colonia: '', municipio: muniComoColonia, llave: '', confiable: false, municipioExplicito: true };
  }

  const colonia = titleCase(nombre);
  const municipioFinal = municipio ?? 'Aguascalientes';
  // Confiable = se identificó una colonia y el string no era una dirección de
  // calle. El municipio explícito se reporta aparte (ver la nota de cabecera).
  const confiable = colonia !== '' && !esDireccion;

  return {
    colonia,
    municipio: municipioFinal,
    llave: colonia ? `${slug(colonia)}|${slug(municipioFinal)}` : '',
    confiable,
    municipioExplicito: municipioDetectado,
  };
}

// --- Clasificación de filas ---------------------------------------------------

const cache = new Map<string, ZonaNormalizada>();

// Combina el veredicto del parser con el flag colonia_confiable que trae la
// fila del scraper: basta que uno diga "no confiable" para excluir la fila del
// ranking/dropdown como zona propia (sí cuenta en métricas globales).
export function zonaDeFila(fila: FilaConZona): ZonaNormalizada {
  const raw = fila.location ?? '';
  let z = cache.get(raw);
  if (!z) {
    z = normalizarZona(raw);
    cache.set(raw, z);
  }
  return fila.coloniaConfiable === false && z.confiable ? { ...z, confiable: false } : z;
}

// --- Buckets "Otras zonas" ----------------------------------------------------

export const ZONA_TODAS = 'All';
const OTRAS_PREFIX = '__otras__|';

export const llaveOtras = (municipio: string): string => `${OTRAS_PREFIX}${slug(municipio)}`;

export const etiquetaOtras = (municipio: string, aproximada = false): string =>
  `Otras zonas de ${municipio}${aproximada ? ' (ubicación aproximada)' : ''}`;

// Etiqueta de display de una zona. El municipio solo se muestra cuando NO es
// la capital, que es el caso por defecto y añadirlo a todas sería ruido.
export const etiquetaZona = (z: ZonaNormalizada): string =>
  z.municipio === 'Aguascalientes' ? z.colonia : `${z.colonia} · ${z.municipio}`;

export interface GrupoZonaFila {
  llave: string; // con qué agrupar
  etiqueta: string; // cómo mostrarlo
  confiable: boolean;
}

// Criterio ÚNICO de agrupación por zona para todas las vistas analíticas
// (ranking, yield, cap rate, liquidez, modelo hedónico). Antes cada vista
// derivaba su propia zona: unas con este módulo y otras con canonicalZone
// —"primer segmento antes de la coma"—, así que la misma colonia podía quedar
// agrupada distinto según la pantalla. Las filas sin colonia utilizable caen al
// bucket del municipio en vez de inventarles una zona propia.
export function grupoDeZona(fila: FilaConZona): GrupoZonaFila {
  const z = zonaDeFila(fila);
  if (z.confiable && z.llave) {
    return { llave: z.llave, etiqueta: etiquetaZona(z), confiable: true };
  }
  return { llave: llaveOtras(z.municipio), etiqueta: etiquetaOtras(z.municipio, true), confiable: false };
}

// Predicado único de filtrado por zona: valor = ZONA_TODAS, una llave canónica
// o una llave de bucket llaveOtras(municipio).
export function coincideConZona(fila: FilaConZona, valor: string): boolean {
  if (valor === ZONA_TODAS) return true;
  const z = zonaDeFila(fila);
  if (valor.startsWith(OTRAS_PREFIX)) return !z.confiable && llaveOtras(z.municipio) === valor;
  return z.confiable && z.llave === valor;
}

// --- Agrupación ---------------------------------------------------------------

export interface ZonaAgrupada<T> {
  llave: string;
  colonia: string;
  municipio: string;
  n: number;
  filas: T[];
}

export interface OtrasZonas<T> {
  llave: string;
  municipio: string;
  etiqueta: string;
  n: number;
  filas: T[];
}

export interface AgrupacionZonas<T> {
  zonas: ZonaAgrupada<T>[]; // solo confiables, ordenadas por n desc
  otras: OtrasZonas<T>[]; // buckets por municipio con las filas no confiables
  totalCrudos: number; // strings crudos distintos vistos
  crudosNoConfiables: number;
}

export function agruparZonas<T extends FilaConZona>(filas: T[]): AgrupacionZonas<T> {
  const porLlave = new Map<string, ZonaAgrupada<T>>();
  const porMunicipio = new Map<string, OtrasZonas<T>>();
  const crudos = new Map<string, boolean>();

  for (const fila of filas) {
    const z = zonaDeFila(fila);
    crudos.set(fila.location ?? '', z.confiable && (crudos.get(fila.location ?? '') ?? true));

    if (z.confiable) {
      let grupo = porLlave.get(z.llave);
      if (!grupo) {
        grupo = { llave: z.llave, colonia: z.colonia, municipio: z.municipio, n: 0, filas: [] };
        porLlave.set(z.llave, grupo);
      }
      grupo.n++;
      grupo.filas.push(fila);
    } else {
      const llave = llaveOtras(z.municipio);
      let bucket = porMunicipio.get(llave);
      if (!bucket) {
        bucket = {
          llave,
          municipio: z.municipio,
          etiqueta: etiquetaOtras(z.municipio, true),
          n: 0,
          filas: [],
        };
        porMunicipio.set(llave, bucket);
      }
      bucket.n++;
      bucket.filas.push(fila);
    }
  }

  return {
    zonas: [...porLlave.values()].sort((a, b) => b.n - a.n || a.colonia.localeCompare(b.colonia)),
    otras: [...porMunicipio.values()].sort((a, b) => b.n - a.n),
    totalCrudos: crudos.size,
    crudosNoConfiables: [...crudos.values()].filter((c) => !c).length,
  };
}
