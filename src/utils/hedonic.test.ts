import { describe, it, expect } from 'vitest';
import { calibrate, predict, contributions, DEMO_MODEL, type TrainingRow, type HedonicModel } from './hedonic';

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
    const result = calibrate(syntheticDataset());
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
    const model = calibrate(syntheticDataset()) as HedonicModel;
    const row = syntheticRow(120, 5, 2, 2, 160, 7, 'Centro');
    const { precio, coloniaCalibrada } = predict(row, model);
    expect(coloniaCalibrada).toBe(true);
    expect(precio).toBeCloseTo(row.precio, 0);
  });

  it('rechaza datasets demasiado chicos con mensaje útil', () => {
    const result = calibrate(syntheticDataset().slice(0, 5));
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toMatch(/transacciones/);
  });

  it('ignora filas sin precio o sin colonia', () => {
    const rows = syntheticDataset();
    rows.push({ ...syntheticRow(100, 1, 1, 1, 100, 1, 'Norte'), precio: 0 });
    rows.push({ ...syntheticRow(100, 1, 1, 1, 100, 1, 'Norte'), colonia: '  ' });
    const model = calibrate(rows) as HedonicModel;
    expect(model.coeficientes_numericos.area).toBeCloseTo(TRUE.area, 0);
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
