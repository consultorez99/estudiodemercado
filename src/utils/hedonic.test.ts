import { describe, it, expect } from 'vitest';
import { calibrate, predict, contributions, shrinkColoniaEffects, featuresDe, rangoEstimado, DEMO_MODEL, NUMERIC_FEATURES, type TrainingRow, type HedonicModel } from './hedonic';

// Genera filas sintéticas desde un modelo lineal conocido (sin ruido), para
// verificar que calibrate() recupera los coeficientes.
const TRUE = {
  intercepto: 100000,
  area: 10000,
  edad: -5000,
  pisos: 20000,
  banos: 40000,
  lote: 500,
  anio: 30000,
  colonias: { Norte: 0, Centro: 150000, Sur: 300000 } as Record<string, number>,
};

function syntheticRow(area: number, edad: number, pisos: number, banos: number, lote: number, anio: number, colonia: string): TrainingRow {
  const precio =
    TRUE.intercepto +
    TRUE.area * area +
    TRUE.edad * edad +
    TRUE.pisos * pisos +
    TRUE.banos * banos +
    TRUE.lote * lote +
    TRUE.anio * anio +
    TRUE.colonias[colonia];
  return { area, edad, pisos, banos, lote, anio, colonia, precio };
}

function syntheticDataset(): TrainingRow[] {
  // LCG sembrado: features independientes entre sí (si dos features fueran
  // funciones lineales del mismo índice, la matriz sería singular y el ridge
  // repartiría el coeficiente arbitrariamente entre ellas).
  let s = 42;
  const rand = (max: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    // Bits altos: los bits bajos de un LCG módulo 2^31 tienen periodo corto y
    // producen columnas casi constantes (colineales con el intercepto).
    return Math.floor(s / 65536) % max;
  };
  const rows: TrainingRow[] = [];
  const colonias = ['Norte', 'Centro', 'Sur'];
  for (const colonia of colonias) {
    for (let k = 0; k < 8; k++) {
      rows.push(syntheticRow(80 + rand(150), rand(20), 1 + rand(3), 1 + rand(4), 100 + rand(200), rand(8), colonia));
    }
  }
  return rows;
}

describe('calibrate', () => {
  it('recupera los coeficientes de un modelo lineal exacto', () => {
    const result = calibrate(syntheticDataset(), { escala: 'nivel' });
    expect(result).not.toHaveProperty('error');
    const model = result as HedonicModel;

    expect(model.coeficientes_numericos.area).toBeCloseTo(TRUE.area, 0);
    expect(model.coeficientes_numericos.banos).toBeCloseTo(TRUE.banos, 0);
    expect(model.coeficientes_numericos.edad).toBeCloseTo(TRUE.edad, 0);
    // Ajustes de colonia relativos a la referencia
    const ref = model.colonia_referencia;
    const offset = TRUE.colonias[ref];
    for (const [col, adj] of Object.entries(model.ajuste_colonia)) {
      expect(adj).toBeCloseTo(TRUE.colonias[col] - offset, 0);
    }
    // Con datos exactos, el R² out-of-sample debe ser ~1
    expect(model.calidad.r2).toBeGreaterThan(0.999);
    expect(model.calidad.mnape).toBeLessThan(0.001);
  });

  it('predice el precio exacto de una fila sintética', () => {
    const model = calibrate(syntheticDataset(), { escala: 'nivel' }) as HedonicModel;
    const row = syntheticRow(120, 5, 2, 2, 160, 7, 'Centro');
    const { precio, coloniaCalibrada } = predict(row, model);
    expect(coloniaCalibrada).toBe(true);
    expect(precio).toBeCloseTo(row.precio, 0);
  });

  it('rechaza datasets demasiado chicos con mensaje útil', () => {
    const result = calibrate(syntheticDataset().slice(0, 5), { escala: 'nivel' });
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toMatch(/transacciones/);
  });

  it('ignora filas sin precio o sin colonia', () => {
    const rows = syntheticDataset();
    rows.push({ ...syntheticRow(100, 1, 1, 1, 100, 1, 'Norte'), precio: 0 });
    rows.push({ ...syntheticRow(100, 1, 1, 1, 100, 1, 'Norte'), colonia: '  ' });
    const model = calibrate(rows, { escala: 'nivel' }) as HedonicModel;
    expect(model.coeficientes_numericos.area).toBeCloseTo(TRUE.area, 0);
  });

  it('encoge el ajuste de una colonia con muestra muy chica y ruidosa, sin dañar las bien muestreadas', () => {
    const rows = syntheticDataset();
    // "Poniente" no tiene ajuste real (mismo nivel que la referencia), pero
    // sus 2 únicas ventas traen un error grande — sin encogimiento, con n=2
    // su columna dummy absorbería ese ruido casi por completo.
    const p1 = syntheticRow(100, 5, 2, 2, 150, 5, 'Poniente');
    const p2 = syntheticRow(110, 4, 2, 2, 140, 6, 'Poniente');
    rows.push({ ...p1, precio: p1.precio + 2_000_000 });
    rows.push({ ...p2, precio: p2.precio - 1_800_000 });

    // testFraction bajo: solo 1 fila del total va a prueba, así que al menos
    // una de las 2 filas de "Poniente" queda garantizada en entrenamiento.
    const model = calibrate(rows, { testFraction: 0.01, escala: 'nivel' }) as HedonicModel;
    expect(model).not.toHaveProperty('error');

    // El ruido inyectado es de ~$2M; encogido, el ajuste debe quedar muy por
    // debajo de eso (una OLS sin encoger lo absorbería casi completo).
    expect(Math.abs(model.ajuste_colonia['Poniente'] ?? 0)).toBeLessThan(500_000);

    // Las colonias bien muestreadas (n=8) no deben resentirse por el encogimiento.
    const ref = model.colonia_referencia;
    const offset = TRUE.colonias[ref] ?? 0;
    for (const col of ['Centro', 'Sur']) {
      if (col === ref) continue;
      const esperado = TRUE.colonias[col] - offset;
      expect(Math.abs(model.ajuste_colonia[col] - esperado)).toBeLessThan(5000);
    }
  });

  it('una colonia sin NINGUNA venta en el split de entrenamiento no arrastra a las demás', () => {
    // Reproduce un bug real: con el split test/train aleatorio (80/20), una
    // colonia de 1 sola venta puede caer entera en "test", quedando con
    // varianza estimada astronómica. Promediar esa varianza para estimar el
    // "ruido típico" contaminaba el cálculo y sobre-encogía TODAS las
    // colonias a 0, incluidas las bien muestreadas. Aquí se fuerza ese caso
    // con datos aditivos (coherentes con la forma del modelo) y un
    // testFraction alto para garantizar que la colonia de 1 venta caiga en
    // "test" con la semilla fija de seededShuffle.
    const zonas = [
      { colonia: 'Centro', premio: 0 },
      { colonia: 'Pocitos', premio: 800000 },
      { colonia: 'Jesus Maria', premio: -500000 },
    ];
    const rows: TrainingRow[] = [];
    let s = 7;
    const rand = (max: number) => {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return Math.floor(s / 65536) % max;
    };
    for (const z of zonas) {
      for (let k = 0; k < 10; k++) {
        const area = 100 + rand(60);
        rows.push({ area, edad: 0, pisos: 0, banos: 2, lote: 0, anio: 0, colonia: z.colonia, precio: 25000 * area + z.premio + rand(100000) });
      }
    }
    rows.push({ area: 150, edad: 0, pisos: 0, banos: 3, lote: 0, anio: 0, colonia: 'Aislada', precio: 25000 * 150 + 6_000_000 });

    const model = calibrate(rows, { testFraction: 0.5, escala: 'nivel' }) as HedonicModel;
    expect(model).not.toHaveProperty('error');

    // Las colonias bien muestreadas deben conservar su ajuste real pese a que
    // "Aislada" haya quedado sin representación en entrenamiento.
    const ref = model.colonia_referencia;
    for (const [col, premioReal] of [['Pocitos', 800000], ['Jesus Maria', -500000]] as const) {
      if (col === ref) continue;
      const esperado = premioReal - (zonas.find((z) => z.colonia === ref)?.premio ?? 0);
      expect(Math.abs(model.ajuste_colonia[col] - esperado)).toBeLessThan(150_000);
    }
  });
});

describe('shrinkColoniaEffects', () => {
  it('no encoge cuando las varianzas son cero y hay variación real entre colonias', () => {
    expect(shrinkColoniaEffects([100, -50, 30], [0, 0, 0])).toEqual([100, -50, 30]);
  });

  it('encoge todo a 0 cuando no hay variación real detectable (todo es ruido)', () => {
    expect(shrinkColoniaEffects([100, 100, 100], [10, 10, 10])).toEqual([0, 0, 0]);
  });

  it('encoge más los coeficientes menos confiables (mayor varianza)', () => {
    const [reliable1, reliable2, unreliable] = shrinkColoniaEffects([100, 120, 300], [1, 1, 10000]);
    expect(reliable1).toBeCloseTo(100, 0);
    expect(reliable2).toBeCloseTo(120, 0);
    expect(Math.abs(unreliable)).toBeLessThan(300 * 0.5);
  });

  it('no encoge con menos de 2 colonias (no hay con qué comparar variación)', () => {
    expect(shrinkColoniaEffects([50], [10])).toEqual([50]);
    expect(shrinkColoniaEffects([], [])).toEqual([]);
  });
});

describe('predict', () => {
  it('marca colonia desconocida como no calibrada y usa ajuste 0', () => {
    const known = predict({ area: 100, edad: 5, pisos: 2, banos: 2, lote: 0, anio: 7, colonia: 'Centro' }, DEMO_MODEL);
    const unknown = predict({ area: 100, edad: 5, pisos: 2, banos: 2, lote: 0, anio: 7, colonia: 'Colonia Inventada' }, DEMO_MODEL);
    expect(known.coloniaCalibrada).toBe(true);
    expect(unknown.coloniaCalibrada).toBe(false);
    expect(known.precio - unknown.precio).toBeCloseTo(DEMO_MODEL.ajuste_colonia['Centro'], 5);
  });

  it('nunca devuelve precio negativo', () => {
    const { precio } = predict({ area: 0, edad: 100, pisos: 0, banos: 0, lote: 0, anio: 0, colonia: 'Centro' }, DEMO_MODEL);
    expect(precio).toBeGreaterThanOrEqual(0);
  });
});

describe('contributions', () => {
  it('el desglose suma el precio predicho (sin el piso de 0)', () => {
    const prop = { area: 120, edad: 5, pisos: 2, banos: 2, lote: 160, anio: 7, colonia: 'Centro' };
    const parts = contributions(prop, DEMO_MODEL);
    const total = parts.reduce((a, b) => a + b.value, 0);
    expect(total).toBeCloseTo(predict(prop, DEMO_MODEL).precio, 5);
  });
});

// Dataset con no-linealidades que un OLS global no puede representar: un
// salto al cruzar area>150, y una interacción banos>=3 & lote>150. El forest
// residual debería reducir el error out-of-sample frente al OLS puro.
function nonlinearRow(area: number, edad: number, pisos: number, banos: number, lote: number, anio: number, colonia: string): TrainingRow {
  let precio =
    TRUE.intercepto +
    TRUE.area * area +
    TRUE.edad * edad +
    TRUE.pisos * pisos +
    TRUE.banos * banos +
    TRUE.lote * lote +
    TRUE.anio * anio +
    TRUE.colonias[colonia];
  if (area > 150) precio += 500000;
  if (banos >= 3 && lote > 150) precio += 300000;
  return { area, edad, pisos, banos, lote, anio, colonia, precio };
}

function nonlinearDataset(): TrainingRow[] {
  let s = 99;
  const rand = (max: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor(s / 65536) % max;
  };
  const rows: TrainingRow[] = [];
  const colonias = ['Norte', 'Centro', 'Sur'];
  for (const colonia of colonias) {
    for (let k = 0; k < 40; k++) {
      rows.push(nonlinearRow(80 + rand(150), rand(20), 1 + rand(3), 1 + rand(4), 100 + rand(200), rand(8), colonia));
    }
  }
  return rows;
}

describe('Random Forest sobre residuos', () => {
  it('se activa con dataset suficiente y reduce el error out-of-sample frente al OLS puro', () => {
    const rows = nonlinearDataset();
    const hybrid = calibrate(rows, { useRf: true, escala: 'nivel' }) as HedonicModel;
    const olsOnly = calibrate(rows, { useRf: false, escala: 'nivel' }) as HedonicModel;
    expect(hybrid).not.toHaveProperty('error');
    expect(olsOnly).not.toHaveProperty('error');

    expect(hybrid.usa_rf).toBe(true);
    expect(hybrid.rf?.trees.length).toBe(60);
    expect(olsOnly.usa_rf).toBe(false);
    expect(olsOnly.rf).toBeUndefined();

    // Mismo split train/test (misma semilla) en ambas llamadas: el único
    // cambio es la corrección RF, así que la comparación aísla su efecto.
    expect(hybrid.calidad.rmse).toBeLessThan(olsOnly.calidad.rmse);
  });

  it('no se activa por debajo de RF_MIN_TRAIN aunque useRf sea true', () => {
    const model = calibrate(syntheticDataset(), { useRf: true, escala: 'nivel' }) as HedonicModel;
    expect(model.usa_rf).toBe(false);
    expect(model.rf).toBeUndefined();
  });

  it('aparece en contributions() como un único renglón y la suma sigue cuadrando con el precio', () => {
    const model = calibrate(nonlinearDataset(), { useRf: true, escala: 'nivel' }) as HedonicModel;
    const prop = nonlinearRow(200, 5, 2, 3, 200, 5, 'Centro');
    const parts = contributions(prop, model);
    expect(parts.some((p) => p.key === 'Ajuste no lineal (RF)')).toBe(true);
    const total = parts.reduce((a, b) => a + b.value, 0);
    expect(total).toBeCloseTo(predict(prop, model).precio, 5);
  });
});

// --- Escala semi-log (default) ----------------------------------------------
// Estructura MULTIPLICATIVA, que es como se comporta el mercado real: la zona
// premium no suma un monto fijo, encarece el metro. Es justo lo que la escala
// de nivel no puede representar (ver el comentario de cabecera de hedonic.ts).
const LOG_TRUE = {
  base: 12000, // $/m² de la colonia de referencia
  primaBano: 0.05, // +5% por baño
  primaColonia: { Norte: 0, Centro: 0.3, Sur: 0.8 } as Record<string, number>,
};

function logDataset(): TrainingRow[] {
  let s = 2024;
  const rand = (max: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor(s / 65536) % max;
  };
  const rows: TrainingRow[] = [];
  for (const colonia of ['Norte', 'Centro', 'Sur']) {
    for (let k = 0; k < 25; k++) {
      const area = 80 + rand(180);
      const banos = 1 + rand(4);
      const precio =
        LOG_TRUE.base *
        area *
        Math.exp(LOG_TRUE.primaBano * banos) *
        Math.exp(LOG_TRUE.primaColonia[colonia]);
      // pisos/edad/anio/lote constantes: el caso real del inventario.
      rows.push({ area, edad: 0, pisos: 2, banos, lote: 0, anio: 0, colonia, precio });
    }
  }
  return rows;
}

describe('calibrate en escala log (default)', () => {
  it('es la escala por defecto y lo declara en el modelo', () => {
    const model = calibrate(logDataset()) as HedonicModel;
    expect(model).not.toHaveProperty('error');
    expect(model.escala).toBe('log');
    expect(model.modelo).toBe('hedonico_semilog_ols');
  });

  it('recupera la prima porcentual de zona en vez de un monto fijo', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    const ref = model.colonia_referencia;
    const offset = LOG_TRUE.primaColonia[ref];
    for (const [col, adj] of Object.entries(model.ajuste_colonia)) {
      // exp(coef) - 1 = prima relativa frente a la colonia de referencia.
      const primaEstimada = Math.expm1(adj);
      const primaReal = Math.expm1(LOG_TRUE.primaColonia[col] - offset);
      expect(primaEstimada).toBeCloseTo(primaReal, 2);
    }
  });

  it('estima el efecto de baños con el signo correcto (en nivel salía invertido)', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    expect(model.coeficientes_numericos.banos).toBeGreaterThan(0);
    expect(Math.expm1(model.coeficientes_numericos.banos)).toBeCloseTo(
      Math.expm1(LOG_TRUE.primaBano),
      2,
    );
  });

  it('predice en pesos, no en log', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    const fila = logDataset()[0];
    const { precio } = predict(fila, model);
    expect(precio).toBeGreaterThan(fila.precio * 0.85);
    expect(precio).toBeLessThan(fila.precio * 1.15);
  });

  it('aplica el factor de smearing al volver de log a pesos', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    expect(model.factor_smearing).toBeGreaterThan(0);
    // Sin corrección, exponenciar subestima: el factor nunca debe achicar.
    expect(model.factor_smearing!).toBeGreaterThanOrEqual(0.999);
  });

  it('el desglose multiplicativo sigue sumando el precio predicho', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    const prop = { area: 140, edad: 0, pisos: 2, banos: 3, lote: 0, anio: 0, colonia: 'Centro' };
    const parts = contributions(prop, model);
    const total = parts.reduce((a, b) => a + b.value, 0);
    expect(total).toBeCloseTo(predict(prop, model).precio, 4);
    // Cada componente (menos la base) expone su efecto relativo.
    expect(parts.slice(1).every((p) => typeof p.pct === 'number')).toBe(true);
  });
});

describe('variables sin varianza', () => {
  it('descarta las columnas constantes y las declara en features_usadas', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    // logDataset deja pisos=2, edad=0, lote=0, anio=0 constantes.
    expect(model.features_usadas).toEqual(['area', 'banos']);
    for (const f of ['edad', 'pisos', 'lote', 'anio'] as const) {
      expect(model.coeficientes_numericos[f]).toBe(0);
    }
  });

  it('no publica rangos de las variables descartadas', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    expect(model.rangos?.area).toBeDefined();
    expect(model.rangos?.pisos).toBeUndefined();
  });

  it('mover una variable descartada no cambia el estimado', () => {
    const model = calibrate(logDataset(), { useRf: false }) as HedonicModel;
    const base = { area: 140, edad: 0, pisos: 2, banos: 3, lote: 0, anio: 0, colonia: 'Centro' };
    expect(predict({ ...base, pisos: 5 }, model).precio).toBe(predict(base, model).precio);
  });

  it('rechaza una base donde ninguna variable numérica varía', () => {
    const rows: TrainingRow[] = ['Norte', 'Centro', 'Sur'].flatMap((colonia) =>
      Array.from({ length: 6 }, (_, k) => ({
        area: 100, edad: 0, pisos: 1, banos: 2, lote: 0, anio: 0,
        colonia, precio: 2_000_000 + k,
      })),
    );
    const result = calibrate(rows);
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toMatch(/varía/);
  });
});

describe('compatibilidad con modelos guardados', () => {
  it('un modelo sin campo escala se interpreta en nivel (comportamiento previo)', () => {
    const { escala, ...sinEscala } = DEMO_MODEL;
    const prop = { area: 120, edad: 5, pisos: 2, banos: 2, lote: 160, anio: 7, colonia: 'Centro' };
    expect(predict(prop, sinEscala as HedonicModel).precio).toBeCloseTo(
      predict(prop, DEMO_MODEL).precio,
      5,
    );
  });

  it('un modelo sin features_usadas usa las seis variables', () => {
    const { features_usadas, ...viejo } = DEMO_MODEL;
    expect(featuresDe(viejo as HedonicModel)).toEqual(NUMERIC_FEATURES);
  });
});

describe('rangoEstimado', () => {
  it('deriva la banda del MnAPE del modelo', () => {
    const model = { ...DEMO_MODEL, calidad: { r2: 0.9, rmse: 1000, mnape: 0.22, n_observaciones: 20 } };
    const r = rangoEstimado(1_000_000, model);
    expect(r).not.toBeNull();
    expect(r!.min).toBeCloseTo(780_000, 0);
    expect(r!.max).toBeCloseTo(1_220_000, 0);
    expect(r!.mnape).toBe(0.22);
  });

  it('devuelve null cuando no hay error medido o el precio no es válido', () => {
    const sinMnape = { ...DEMO_MODEL, calidad: { r2: 0, rmse: 0, mnape: 0, n_observaciones: 0 } };
    expect(rangoEstimado(1_000_000, sinMnape)).toBeNull();
    expect(rangoEstimado(0, DEMO_MODEL)).toBeNull();
  });

  it('la banda de un modelo calibrado con datos reales no es simbólica', () => {
    // Con el inventario real el MnAPE ronda 20 %: la banda debe ser ancha, que
    // es justo la información que faltaba junto al número de 7 cifras.
    const model = { ...DEMO_MODEL, calidad: { r2: 0.67, rmse: 900_000, mnape: 0.2, n_observaciones: 60 } };
    const r = rangoEstimado(3_800_000, model)!;
    expect(r.max - r.min).toBeGreaterThan(1_000_000);
  });
});
