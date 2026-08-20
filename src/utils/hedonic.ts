// Modelo hedónico lineal (OLS) para estimar precio de vivienda, adaptado al
// mercado mexicano. Metodología: Wan et al. (2025), Jha et al. (2025).
// Ver "Formula Prediccion corregida".
//
// Cambio clave vs. el paper: la ubicación se modela por COLONIA (categórica,
// one-hot), no por distancia al centro (que en México es bimodal y poco fiable).
// La distancia queda como variable secundaria OPCIONAL.
//
//   log(Precio) = β0 + Σ(βi·xi numéricas) + γ(colonia) + [opcional] β·dist_centro
//
// ESCALA (`escala`): la calibración es semi-logarítmica por defecto — se ajusta
// sobre log(precio) y se exponencia al predecir. Es la especificación estándar
// de la literatura hedónica (Rosen 1974) y aquí es obligatoria, no cosmética:
// en escala de NIVEL la colonia entra como un monto fijo en pesos, o sea el
// modelo se ve forzado a afirmar que una zona premium suma lo mismo a una casa
// de 80 m² que a una de 400 m². Como eso es falso, el OLS compensa deformando
// el resto de los coeficientes — con datos sintéticos de estructura conocida
// (baño = +$50,000) la versión en nivel devolvía −$150,080 por baño, signo
// invertido. En log el mismo dato da +2.3 % y los ajustes de colonia se leen
// como primas porcentuales, que además es como el usuario ya piensa la zona.
// `escala: 'nivel'` se conserva para modelos viejos guardados y para los tests
// que verifican la maquinaria OLS con datos aditivos.
//
// Al volver de log a pesos se aplica el factor de smearing de Duan (1983):
// exp(media de los log-residuos) subestima la media condicional, así que se
// corrige con el promedio de exp(residuo) del entrenamiento.
//
// Capa opcional: Random Forest sobre los residuos del OLS (ver fitResidualForest
// más abajo). El OLS se queda como base interpretable (waterfall de
// contribuciones); el forest solo corrige no-linealidades/interacciones que el
// modelo lineal no puede capturar. Es el híbrido que la literatura reporta con
// mejor desempeño de forecast que cualquiera de los dos modelos solos.

import { mean, median } from './stats';

export const NUMERIC_FEATURES = ['area', 'edad', 'pisos', 'banos', 'lote', 'anio'] as const;
export type NumericFeature = (typeof NUMERIC_FEATURES)[number];

// Superficies que entran al modelo en logaritmo cuando la escala es log, o sea
// forma log-log: su coeficiente es una ELASTICIDAD (+1 % de área ⇒ +β % de
// precio), no un premio porcentual por metro.
//
// No es una preferencia teórica, es un requisito: con el área lineal dentro de
// un modelo de log(precio), el precio crece EXPONENCIALMENTE con el tamaño.
// Medido sobre los 329 anuncios reales del scraper, esa forma da R²(test) de
// −7.53 (una sola casa grande en el conjunto de prueba basta para arruinarlo) y
// un precio/m² implícito no monótono: baja de $40,321 a 80 m² hasta $21,665 a
// 350 m² y vuelve a SUBIR a $24,382 a 500 m². Con el área en log, R²(test) sube
// a 0.669 y el precio/m² decrece de forma monótona ($28,351 → $21,796), que es
// el patrón que efectivamente se observa en el mercado.
//
// Se usa log1p y no log para admitir el 0 sin caso especial: el lote falta en
// el 62 % de los anuncios y ahí vale 0 legítimamente.
const LOG_FEATURES: readonly NumericFeature[] = ['area', 'lote'];

export interface NumericCoefficients {
  intercepto: number;
  area: number;
  edad: number;
  pisos: number;
  banos: number;
  lote: number;
  anio: number;
}

export interface Quality {
  r2: number;
  rmse: number;
  mnape: number;
  n_observaciones: number;
}

export type Escala = 'nivel' | 'log';

export interface HedonicModel {
  modelo: string;
  version: string;
  moneda: string;
  anio_base: number;
  usa_distancia: boolean;
  colonia_referencia: string;
  coeficientes_numericos: NumericCoefficients;
  ajuste_colonia: Record<string, number>;
  coeficiente_distancia_opcional: number | null;
  calidad: Quality;
  calibrado_en?: string;
  rangos?: Partial<Record<NumericFeature, { min: number; max: number }>>;
  usa_rf: boolean;
  rf?: RandomForestModel;
  // Ausente en modelos guardados antes del cambio de escala -> 'nivel'.
  escala?: Escala;
  factor_smearing?: number; // solo en escala log (corrección de Duan)
  // Variables que SÍ entraron a la regresión. Las que no varían en la base
  // (p. ej. "pisos" constante cuando el inventario no trae el dato) se
  // excluyen: son colineales con el intercepto, inflan las varianzas
  // estimadas —y con ellas el encogimiento de colonias— y en la UI aparecen
  // como campos que el usuario mueve sin que el estimado cambie.
  features_usadas?: NumericFeature[];
  features_log?: NumericFeature[]; // cuáles entran en log1p (ver LOG_FEATURES)
  // Inmueble típico de la base (mediana de cada variable estimada). Es el
  // ancla del desglose en escala log: el intercepto de un modelo log-log no
  // tiene lectura física —es el precio de una casa de 0 m²— así que un
  // waterfall que arranque ahí muestra "área +8213 %". Anclado a la mediana,
  // cada barra dice cuánto suma o resta este inmueble FRENTE AL TÍPICO, que es
  // como se sustenta un avalúo.
  referencia?: Partial<Record<NumericFeature, number>>;
}

// Las variables realmente estimadas. Los modelos viejos (sin el campo) usaban
// las seis, así que ese es el fallback correcto.
export const featuresDe = (model: HedonicModel): readonly NumericFeature[] =>
  model.features_usadas ?? NUMERIC_FEATURES;

const escalaDe = (model: HedonicModel): Escala => model.escala ?? 'nivel';

const featuresLogDe = (model: HedonicModel): readonly NumericFeature[] =>
  model.features_log ?? (escalaDe(model) === 'log' ? LOG_FEATURES : []);

// Valor con el que la variable entra a la regresión. El usuario siempre teclea
// y lee metros cuadrados; la transformación vive solo aquí adentro.
const valorRegresion = (v: number, f: NumericFeature, enLog: readonly NumericFeature[]): number =>
  enLog.includes(f) ? Math.log1p(Math.max(0, v)) : v;

// --- Random Forest sobre residuos --------------------------------------------
interface ForestNode {
  leaf: boolean;
  value?: number; // solo en hojas: media de residuos
  featureIdx?: number;
  threshold?: number;
  left?: ForestNode;
  right?: ForestNode;
}

export interface RandomForestModel {
  trees: ForestNode[];
  features: readonly NumericFeature[];
}

export interface PropertyFeatures {
  area: number;
  edad: number;
  pisos: number;
  banos: number;
  lote: number;
  anio: number;
  colonia: string;
  dist_centro?: number;
}

export interface TrainingRow extends PropertyFeatures {
  precio: number;
}

// --- Modelo demo del documento corregido (demo-2; datos sintéticos) ----------
export const DEMO_MODEL: HedonicModel = {
  modelo: 'hedonico_lineal_ols',
  version: 'demo-2',
  moneda: 'MXN',
  anio_base: 2019,
  usa_distancia: false,
  colonia_referencia: 'Pulgas Pandas',
  coeficientes_numericos: {
    intercepto: -88980.39,
    area: 9905.3,
    edad: -5734.0,
    pisos: 22742.92,
    banos: 38220.81,
    lote: 662.49,
    anio: 55072.76,
  },
  ajuste_colonia: {
    'Pulgas Pandas': 0,
    Centro: 116282,
    'Jardines de la Asuncion': 334991,
    'Las Americas': 424485,
    'Lomas del Campestre': 881103,
    'Bosques del Prado': 969113,
  },
  coeficiente_distancia_opcional: null,
  calidad: { r2: 0.984, rmse: 117354, mnape: 0.039, n_observaciones: 48 },
  usa_rf: false,
  escala: 'nivel', // el documento original ajustó en pesos, no en log
};

// --- Predicción -------------------------------------------------------------

// Términos del predictor lineal, en el orden en que se presentan. En escala
// log cada uno es un efecto multiplicativo (exp(term)); en nivel, un sumando.
function terminos(prop: PropertyFeatures, model: HedonicModel): { key: string; term: number }[] {
  const c = model.coeficientes_numericos;
  const enLog = featuresLogDe(model);
  const out = featuresDe(model).map((k) => ({
    key: k as string,
    term: c[k] * valorRegresion(prop[k] || 0, k, enLog),
  }));
  out.push({ key: `Zona: ${prop.colonia || '—'}`, term: model.ajuste_colonia[prop.colonia] ?? 0 });
  if (model.usa_distancia && model.coeficiente_distancia_opcional) {
    out.push({ key: 'Distancia centro', term: model.coeficiente_distancia_opcional * (prop.dist_centro || 0) });
  }
  // El RF no tiene atribución limpia por feature (no es lineal); se reporta
  // como un único ajuste agregado, no desglosado como el resto de las barras.
  if (model.usa_rf && model.rf) {
    out.push({ key: 'Ajuste no lineal (RF)', term: predictForest(model.rf, prop, enLog) });
  }
  return out;
}

// Devuelve { precio, coloniaCalibrada }: la zona desconocida usa el ajuste de
// referencia (0) y se marca como baja confianza.
export function predict(prop: PropertyFeatures, model: HedonicModel): { precio: number; coloniaCalibrada: boolean } {
  const coloniaCalibrada = Object.prototype.hasOwnProperty.call(model.ajuste_colonia, prop.colonia);
  const suma =
    model.coeficientes_numericos.intercepto +
    terminos(prop, model).reduce((s, t) => s + t.term, 0);

  const precio =
    escalaDe(model) === 'log'
      ? Math.exp(suma) * (model.factor_smearing ?? 1)
      : Math.max(suma, 0);

  return { precio, coloniaCalibrada };
}

// Rango típico del estimado, derivado del MnAPE del conjunto de PRUEBA.
//
// MnAPE es la MEDIANA del error porcentual absoluto out-of-sample, así que la
// lectura es literal y verificable: la mitad de los estimados del modelo caen
// dentro de esta banda. No es un intervalo de confianza formal (eso exigiría la
// varianza de predicción de la regresión, y con el forest encima ya no hay una
// forma cerrada), y por eso se rotula como "rango típico de error" y no como
// "95 % de confianza".
//
// Sin esto el usuario ve "$3,807,610" —siete cifras significativas— sobre un
// modelo cuyo error mediano es del 22 %. La precisión aparente del número es la
// que engaña, no el número.
export function rangoEstimado(precio: number, model: HedonicModel): { min: number; max: number; mnape: number } | null {
  const mnape = model.calidad?.mnape;
  if (!Number.isFinite(mnape) || mnape <= 0 || precio <= 0) return null;
  return { min: precio * (1 - mnape), max: precio * (1 + mnape), mnape };
}

// Aporte de cada componente al precio (para desglose tipo waterfall). En ambas
// escalas se cumple que base + Σ(value) == precio predicho, así que el
// waterfall sigue cuadrando exactamente.
//
// En log el modelo es multiplicativo, no aditivo: repartir el precio en
// sumandos independientes no tiene sentido. Se descompone en cadena — cada
// componente aporta lo que agrega SOBRE lo acumulado hasta él — y se expone
// también su efecto relativo (`pct`), que es la lectura natural: "esta zona
// vale 28 % más que la de referencia".
export function contributions(
  prop: PropertyFeatures,
  model: HedonicModel,
): { key: string; value: number; pct?: number }[] {
  const c = model.coeficientes_numericos;
  const partes = terminos(prop, model);

  if (escalaDe(model) !== 'log') {
    return [{ key: 'Base (intercepto)', value: c.intercepto }, ...partes.map(({ key, term }) => ({ key, value: term }))];
  }

  // Inmueble de referencia: la mediana de la base, en la colonia de referencia.
  const ref: PropertyFeatures = {
    area: 0, edad: 0, pisos: 0, banos: 0, lote: 0, anio: 0,
    ...(model.referencia ?? {}),
    colonia: model.colonia_referencia,
    dist_centro: 0,
  };
  const partesRef = terminos(ref, model);
  const sumaRef = c.intercepto + partesRef.reduce((s, t) => s + t.term, 0);

  // El smearing va dentro de la base para que la suma cierre con predict().
  let acumulado = Math.exp(sumaRef) * (model.factor_smearing ?? 1);
  const out: { key: string; value: number; pct?: number }[] = [
    { key: 'Inmueble típico de la base', value: acumulado },
  ];
  // Cada barra es la DIFERENCIA contra el típico, encadenada: así el total
  // sigue cuadrando exacto con predict() y ningún porcentaje se dispara.
  partes.forEach(({ key, term }, i) => {
    const factor = Math.exp(term - (partesRef[i]?.term ?? 0));
    const aporte = acumulado * (factor - 1);
    out.push({ key, value: aporte, pct: factor - 1 });
    acumulado += aporte;
  });
  return out;
}

// --- Álgebra lineal mínima (matrices densas pequeñas) -----------------------
function transpose(m: number[][]): number[][] {
  return m[0].map((_, j) => m.map((row) => row[j]));
}
function matMul(a: number[][], b: number[][]): number[][] {
  const n = a.length;
  const k = b[0].length;
  const inner = b.length;
  const out: number[][] = Array.from({ length: n }, () => new Array(k).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let t = 0; t < inner; t++) s += a[i][t] * b[t][j];
      out[i][j] = s;
    }
  return out;
}
function invert(mat: number[][]): number[][] | null {
  const n = mat.length;
  const a = mat.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const pv = a[col][col];
    for (let j = 0; j < 2 * n; j++) a[col][j] /= pv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      for (let j = 0; j < 2 * n; j++) a[r][j] -= factor * a[col][j];
    }
  }
  return a.map((row) => row.slice(n));
}

// --- Métricas ---------------------------------------------------------------
function metricsOn(rows: TrainingRow[], model: HedonicModel): Quality {
  if (!rows.length) return { r2: 0, rmse: 0, mnape: 0, n_observaciones: 0 };
  const real = rows.map((r) => r.precio);
  const est = rows.map((r) => predict(r, model).precio);
  const mean = real.reduce((a, b) => a + b, 0) / real.length;
  let ssRes = 0;
  let ssTot = 0;
  const apes: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    ssRes += (real[i] - est[i]) ** 2;
    ssTot += (real[i] - mean) ** 2;
    if (real[i] !== 0) apes.push(Math.abs(real[i] - est[i]) / Math.abs(real[i]));
  }
  return {
    r2: ssTot > 0 ? 1 - ssRes / ssTot : 0,
    rmse: Math.sqrt(ssRes / rows.length),
    mnape: median(apes),
    n_observaciones: rows.length,
  };
}

// --- Encogimiento empírico-Bayes de los ajustes de colonia ------------------
// Las colonias con pocas ventas (n=1-2) dan coeficientes OLS ruidosos —
// literalmente ajustados a esas pocas observaciones. En vez de exigir que el
// usuario las agrupe a mano en "Otras", se encogen hacia 0 (el nivel de la
// colonia de referencia) en proporción a qué tan poco confiables son: entre
// mayor su varianza estimada frente a la variación real observada entre
// colonias, más se atenúan; las de muestra abundante casi no se tocan.
// Método de un factor común (James-Stein / empírico-Bayes, Efron & Morris 1977).

// Grupos mínimos para que el modo robusto tenga poder (ver la nota adentro).
export const MIN_GRUPOS_ROBUSTO = 4;
export function shrinkColoniaEffects(
  rawEffects: number[],
  variances: number[],
  opts: { robusto?: boolean } = {},
): number[] {
  const k = rawEffects.length;
  if (k < 2) return rawEffects; // no hay con qué comparar variación entre colonias

  // El empírico-Bayes necesita suficientes grupos para estimar la distribución
  // de la que salen los efectos. Con dos o tres no tiene poder: un grupo
  // legítimamente distinto y un grupo ruidoso son indistinguibles, y el
  // estimador o aplasta a los dos o no toca a ninguno según cuál domine la
  // varianza. (Medido: con dos zonas, una con n=16 de cada lado y un cap rate
  // real de 3.9 %, quedaba aplastada contra el 7.4 % del mercado.)
  // Con muestra insuficiente se devuelven los efectos crudos y se deja que la
  // UI marque el tamaño de muestra, que es más honesto que un encogimiento
  // arbitrario.
  if (opts.robusto && k < MIN_GRUPOS_ROBUSTO) return rawEffects;

  // `spread` es la variación observada entre grupos, el insumo de tau².
  //
  // En su forma simple la infla el propio grupo atípico que se quiere encoger:
  // un grupo sostenido por un solo comparable y con un valor extremo agranda
  // spread, y con tau² grande el encogimiento casi no actúa — al revés de lo
  // que hace falta. (Medido: una zona con n=1 y un cap rate de 14.5% frente a
  // un mercado de 5.7% apenas bajaba a 13.6%.)
  //
  // Estimarlo por MAD tiene el defecto contrario y es peor: con pocos grupos el
  // MAD vale 0 en cuanto dos coinciden, tau² se vuelve 0 y se aplasta TODO,
  // incluida una zona bien muestreada que de verdad es distinta.
  //
  // `robusto` estima la variación entre grupos usando solo los que están BIEN
  // MEDIDOS (varianza propia por debajo de la mediana). Es lo natural: la
  // dispersión real entre grupos se mide donde el error de medición es chico, y
  // los grupos ruidosos se limitan a recibir el encogimiento, no a definirlo.
  const mean = rawEffects.reduce((a, b) => a + b, 0) / k;
  const spread = opts.robusto
    ? (() => {
        const corte = median(variances);
        const confiables = rawEffects.filter((_, i) => variances[i] <= corte);
        if (confiables.length < 2) return 0;
        const m = confiables.reduce((a, b) => a + b, 0) / confiables.length;
        return confiables.reduce((a, b) => a + (b - m) ** 2, 0) / confiables.length;
      })()
    : rawEffects.reduce((a, b) => a + (b - mean) ** 2, 0) / k;
  // Mediana, no promedio: una sola colonia sin ninguna venta en el split de
  // entrenamiento (el split test/train es aleatorio) tiene varianza estimada
  // astronómica; promediarla arrastraría el "nivel de ruido típico" y
  // sobre-encogería TODAS las colonias, no solo esa. La mediana ignora ese
  // outlier y refleja la confiabilidad típica real de la base.
  const avgVar = opts.robusto
    ? (() => {
        const corte = median(variances);
        const confiables = variances.filter((v) => v <= corte);
        return confiables.length ? confiables.reduce((a, b) => a + b, 0) / confiables.length : median(variances);
      })()
    : median(variances);
  const tau2 = Math.max(0, spread - avgVar); // varianza "real" entre colonias, neta del ruido

  if (tau2 === 0) return rawEffects.map(() => 0); // sin señal real detectable -> pooling completo

  return rawEffects.map((effect, i) => {
    const variance = Math.max(variances[i], 0);
    const b = tau2 / (tau2 + variance); // 1 = sin encoger, 0 = encoger del todo a 0
    return b * effect;
  });
}

function seededShuffle<T>(arr: T[], seed = 12345): T[] {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function shuffleIndices(arr: number[], rng: () => number): number[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sse(nums: number[]): number {
  if (!nums.length) return 0;
  const m = mean(nums);
  return nums.reduce((s, v) => s + (v - m) ** 2, 0);
}

// Un árbol CART de regresión (splits por umbral, MSE). `indices` puede tener
// repetidos: así se representa el bootstrap sample de cada árbol del forest.
function buildTree(
  X: number[][],
  y: number[],
  indices: number[],
  depth: number,
  opts: { maxDepth: number; minLeaf: number; mtry: number; rng: () => number },
): ForestNode {
  const yy = indices.map((i) => y[i]);
  if (depth >= opts.maxDepth || indices.length < 2 * opts.minLeaf) {
    return { leaf: true, value: mean(yy) };
  }

  // Subconjunto aleatorio de features candidatas por split: es lo que hace
  // "random" al forest (de lo contrario sería solo bagging de árboles iguales).
  const allFeatures = X[0].map((_, j) => j);
  const candidates = shuffleIndices(allFeatures, opts.rng).slice(0, opts.mtry);

  const baseSse = sse(yy);
  let best: { featureIdx: number; threshold: number; gain: number } | null = null;
  for (const f of candidates) {
    const values = [...new Set(indices.map((i) => X[i][f]))].sort((a, b) => a - b);
    for (let k = 0; k < values.length - 1; k++) {
      const threshold = (values[k] + values[k + 1]) / 2;
      const leftIdx = indices.filter((i) => X[i][f] <= threshold);
      const rightIdx = indices.filter((i) => X[i][f] > threshold);
      if (leftIdx.length < opts.minLeaf || rightIdx.length < opts.minLeaf) continue;
      const gain = baseSse - sse(leftIdx.map((i) => y[i])) - sse(rightIdx.map((i) => y[i]));
      if (gain > 0 && (!best || gain > best.gain)) best = { featureIdx: f, threshold, gain };
    }
  }
  if (!best) return { leaf: true, value: mean(yy) };

  const leftIdx = indices.filter((i) => X[i][best!.featureIdx] <= best!.threshold);
  const rightIdx = indices.filter((i) => X[i][best!.featureIdx] > best!.threshold);
  return {
    leaf: false,
    featureIdx: best.featureIdx,
    threshold: best.threshold,
    left: buildTree(X, y, leftIdx, depth + 1, opts),
    right: buildTree(X, y, rightIdx, depth + 1, opts),
  };
}

function predictTree(node: ForestNode, x: number[]): number {
  let n = node;
  while (!n.leaf) n = x[n.featureIdx!] <= n.threshold! ? n.left! : n.right!;
  return n.value ?? 0;
}

function predictForest(
  rf: RandomForestModel,
  prop: PropertyFeatures,
  enLog: readonly NumericFeature[],
): number {
  if (!rf.trees.length) return 0;
  const x = rf.features.map((f) => valorRegresion(prop[f] || 0, f, enLog));
  return mean(rf.trees.map((t) => predictTree(t, x)));
}

// Entrena un Random Forest sobre los RESIDUOS del OLS (no sobre el precio).
// El OLS ya explica la parte lineal + el efecto de colonia (con encogimiento);
// este forest solo usa las features numéricas para cachar no-linealidades e
// interacciones entre ellas que el modelo lineal no puede representar
// (p.ej. "área grande + lote grande" vale más que la suma de sus partes).
// minLeaf crece con el tamaño de la base para frenar el sobreajuste: con
// pocas transacciones, un forest sin este freno memoriza ruido (R² in-sample
// alto, out-of-sample bajo — es justo lo que se observó comparando contra
// OLS en scraper_ags/build_notebook.py con datos reales de Aguascalientes).
function fitResidualForest(
  rows: TrainingRow[],
  residuals: number[],
  features: readonly NumericFeature[],
  featuresLog: readonly NumericFeature[],
  opts: { nEstimators: number; maxDepth: number; seed: number },
): RandomForestModel {
  const X = rows.map((r) => features.map((f) => valorRegresion(r[f] || 0, f, featuresLog)));
  const p = features.length;
  const mtry = Math.max(1, Math.round(Math.sqrt(p)));
  const minLeaf = Math.max(3, Math.floor(rows.length / 15));
  const rng = makeRng(opts.seed);
  const trees: ForestNode[] = [];
  for (let t = 0; t < opts.nEstimators; t++) {
    const bootstrap = Array.from({ length: rows.length }, () => Math.floor(rng() * rows.length));
    trees.push(buildTree(X, residuals, bootstrap, 0, { maxDepth: opts.maxDepth, minLeaf, mtry, rng }));
  }
  return { trees, features };
}

// --- Calibración: OLS con one-hot de colonia --------------------------------
const RF_MIN_TRAIN = 30; // debajo de esto, el forest sobreajusta más de lo que aporta (ver fitResidualForest)

export function calibrate(
  data: TrainingRow[],
  opts: {
    anioBase?: number;
    testFraction?: number;
    usaDistancia?: boolean;
    useRf?: boolean;
    escala?: Escala;
  } = {},
): HedonicModel | { error: string } {
  const clean = data.filter((r) => Number.isFinite(r.precio) && r.precio > 0 && (r.colonia ?? '').toString().trim());
  const usaDistancia = opts.usaDistancia ?? false;
  const escala = opts.escala ?? 'log';

  // Catálogo de colonias ordenado por frecuencia; la más frecuente es referencia.
  const freq = new Map<string, number>();
  clean.forEach((r) => freq.set(r.colonia, (freq.get(r.colonia) ?? 0) + 1));
  const colonias = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  if (colonias.length === 0) return { error: 'No hay columna de colonia con datos.' };
  const reference = colonias[0];
  const dummyColonias = colonias.slice(1); // one-hot omitiendo la referencia

  // Solo entran las variables que de verdad varían en esta base. Una columna
  // constante es colineal con el intercepto: el ridge evita la matriz singular
  // pero no la varianza inflada que arrastra al encogimiento de colonias, y en
  // la UI produce un campo que el usuario mueve sin efecto alguno.
  const features = NUMERIC_FEATURES.filter((f) => {
    const vals = clean.map((r) => r[f] || 0);
    return vals.some((v) => v !== vals[0]);
  });
  if (features.length === 0) {
    return { error: 'Ninguna variable numérica (área, baños, lote…) varía en la base: no hay nada que estimar.' };
  }

  const nCols = 1 + features.length + (usaDistancia ? 1 : 0) + dummyColonias.length;
  if (clean.length < nCols + 2) {
    return { error: `Se necesitan al menos ${nCols + 2} transacciones para ${colonias.length} colonias; hay ${clean.length}. Agrupa colonias o aporta más datos.` };
  }

  const shuffled = seededShuffle(clean);
  const nTest = Math.max(1, Math.floor(shuffled.length * (opts.testFraction ?? 0.2)));
  const test = shuffled.slice(0, nTest);
  const train = shuffled.slice(nTest);

  // En escala log, área y lote entran como log1p (ver LOG_FEATURES).
  const featuresLog = escala === 'log' ? LOG_FEATURES.filter((f) => features.includes(f)) : [];

  const buildRow = (r: TrainingRow) => [
    1,
    ...features.map((f) => valorRegresion(r[f] || 0, f, featuresLog)),
    ...(usaDistancia ? [r.dist_centro || 0] : []),
    ...dummyColonias.map((col) => (r.colonia === col ? 1 : 0)),
  ];

  // En escala log la variable dependiente es log(precio); `clean` ya garantiza
  // precio > 0, así que el logaritmo siempre está definido.
  const objetivo = (r: TrainingRow) => (escala === 'log' ? Math.log(r.precio) : r.precio);

  const X = train.map(buildRow);
  const y = train.map((r) => [objetivo(r)]);
  const Xt = transpose(X);
  const XtX = matMul(Xt, X);
  for (let i = 1; i < XtX.length; i++) XtX[i][i] += 1e-6; // ridge mínimo (estabilidad)
  const inv = invert(XtX);
  if (!inv) return { error: 'Matriz singular (colonias colineales o sin variación). Agrupa zonas o aporta más datos.' };
  const beta = matMul(matMul(inv, Xt), y).map((row) => row[0]);

  // Varianza residual de entrenamiento: Var(beta_i) = sigma² · diag((X'X)⁻¹)_ii.
  // Es el insumo del encogimiento — cuánto "confiar" en el coeficiente de cada
  // colonia según cuántas ventas realmente lo sostienen.
  const trainPreds = X.map((row) => row.reduce((s, x, j) => s + x * beta[j], 0));
  const residuosTrain = train.map((r, i) => objetivo(r) - trainPreds[i]);
  const ssResTrain = residuosTrain.reduce((s, e) => s + e ** 2, 0);
  const sigma2 = ssResTrain / Math.max(1, train.length - nCols);

  let idx = 0;
  // Las variables descartadas por no variar quedan en 0: no aportan al
  // predictor y `features_usadas` le dice a la UI cuáles ocultar.
  const coeficientes_numericos: NumericCoefficients = {
    intercepto: beta[idx++],
    area: 0,
    edad: 0,
    pisos: 0,
    banos: 0,
    lote: 0,
    anio: 0,
  };
  for (const f of features) coeficientes_numericos[f] = beta[idx++];
  const coeficiente_distancia_opcional = usaDistancia ? beta[idx++] : null;

  const coloniaStart = idx;
  const rawColoniaEffects = dummyColonias.map((_, i) => beta[coloniaStart + i]);
  const coloniaVariances = dummyColonias.map((_, i) => sigma2 * inv[coloniaStart + i][coloniaStart + i]);
  const shrunkColoniaEffects = shrinkColoniaEffects(rawColoniaEffects, coloniaVariances);

  const ajuste_colonia: Record<string, number> = { [reference]: 0 };
  dummyColonias.forEach((col, i) => (ajuste_colonia[col] = shrunkColoniaEffects[i]));

  // Solo de las variables estimadas: un rango {min:0,max:0} de una variable
  // descartada haría que la UI marcara "fuera de rango" cualquier valor.
  const rangos: Partial<Record<NumericFeature, { min: number; max: number }>> = {};
  const referencia: Partial<Record<NumericFeature, number>> = {};
  for (const f of features) {
    const vals = clean.map((r) => r[f] || 0);
    rangos[f] = { min: Math.min(...vals), max: Math.max(...vals) };
    referencia[f] = median(vals); // el "inmueble típico" que ancla el desglose
  }

  const model: HedonicModel = {
    modelo: escala === 'log' ? 'hedonico_semilog_ols' : 'hedonico_lineal_ols',
    version: `cal-${new Date().toISOString().slice(0, 10)}`,
    moneda: 'MXN',
    anio_base: opts.anioBase ?? new Date().getFullYear(),
    usa_distancia: usaDistancia,
    colonia_referencia: reference,
    coeficientes_numericos,
    ajuste_colonia,
    coeficiente_distancia_opcional,
    calidad: { r2: 0, rmse: 0, mnape: 0, n_observaciones: 0 },
    calibrado_en: new Date().toISOString(),
    rangos,
    usa_rf: false,
    escala,
    factor_smearing: escala === 'log' ? 1 : undefined, // se estima abajo
    features_usadas: [...features],
    features_log: [...featuresLog],
    referencia,
  };

  // Residuos de TRAIN contra el OLS puro (model.rf aún no existe, así que
  // predict() de esta línea es solo la parte lineal) — es lo que el forest
  // debe aprender a corregir. Se calculan en la ESCALA del ajuste: en log el
  // forest corrige log-residuos, que es donde luego se suma su predicción.
  if ((opts.useRf ?? true) && train.length >= RF_MIN_TRAIN) {
    model.rf = fitResidualForest(train, residuosTrain, features, featuresLog, {
      nEstimators: 60,
      maxDepth: 4,
      seed: 20260709,
    });
    model.usa_rf = true;
  }

  // Smearing (Duan 1983) al final, ya con el forest dentro si se activó:
  // es el promedio de precio_real / precio_estimado en entrenamiento, o sea
  // cuánto subestima sistemáticamente la exponenciación.
  if (escala === 'log') {
    const razones = train
      .map((r) => r.precio / predict(r, model).precio)
      .filter((v) => Number.isFinite(v) && v > 0);
    model.factor_smearing = razones.length ? mean(razones) : 1;
  }

  model.calidad = metricsOn(test, model);
  return model;
}
