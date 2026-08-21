import { describe, it, expect } from 'vitest';
import { capRatePorZona, MIN_COMPS } from './caprate';
import { migrateProperty } from '../store';

// Dispersión sembrada: los comparables reales nunca son idénticos, y sin
// dispersión observada el encogimiento no tiene de dónde estimar incertidumbre.
let semilla = 7;
const jitter = () => {
  semilla = (semilla * 1103515245 + 12345) & 0x7fffffff;
  return 0.9 + (semilla / 0x7fffffff) * 0.2; // ±10%
};

const venta = (zona: string, sqm: number, precioM2: number, n = 1) =>
  Array.from({ length: n }, (_, i) =>
    migrateProperty({
      id: i + 1,
      location: `${zona}, Aguascalientes`,
      sqm,
      price: Math.round(sqm * precioM2 * jitter()),
      operation: 'venta',
    }),
  );

const renta = (zona: string, sqm: number, rentaM2: number, n = 1) =>
  Array.from({ length: n }, (_, i) =>
    migrateProperty({
      id: 500 + i,
      location: `${zona}, Aguascalientes`,
      sqm,
      price: Math.round(sqm * rentaM2 * jitter()),
      operation: 'renta',
    }),
  );

// Sin dispersión, para los tests que verifican aritmética exacta.
const exacta = (zona: string, sqm: number, valorM2: number, n: number, op: 'venta' | 'renta') =>
  Array.from({ length: n }, (_, i) =>
    migrateProperty({ id: (op === 'venta' ? 1 : 500) + i, location: `${zona}, Aguascalientes`, sqm, price: sqm * valorM2, operation: op }),
  );

const NOI = 1; // sin vacancia ni gastos, para leer el yield directo

describe('capRatePorZona — estratificación por tipología', () => {
  it('NO cruza un depto chico rentado contra una casa grande en venta', () => {
    // El caso que rompía el cálculo anterior: en Pocitos se venden casas de
    // 300 m² a $20,000/m² y se rentan deptos de 70 m² a $180/m²·mes.
    // Sin estratificar: (180*12)/20000 = 10.8% — un yield fantástico e irreal,
    // producto de comparar dos productos distintos.
    const r = capRatePorZona(exacta('Pocitos', 300, 20_000, 4, 'venta'), exacta('Pocitos', 70, 180, 4, 'renta'), NOI);

    // No hay tramo común (300 m² y 70 m² caen en tramos distintos): no se
    // publica ninguna fila inventada.
    expect(r.filas).toHaveLength(0);
    expect(r.zonasSinTramoComun).toEqual(['Pocitos']);
  });

  it('cruza solo dentro del mismo tramo cuando ambos productos existen', () => {
    const r = capRatePorZona(
      [...exacta('Pocitos', 80, 20_000, 4, 'venta'), ...exacta('Pocitos', 300, 15_000, 4, 'venta')],
      [...exacta('Pocitos', 80, 100, 4, 'renta'), ...exacta('Pocitos', 300, 60, 4, 'renta')],
      NOI,
    );
    expect(r.filas).toHaveLength(1);
    const fila = r.filas[0];
    expect(fila.celdas.map((c) => c.tramo).sort()).toEqual(['200-350 m²', 'hasta 100 m²']);
    // yield del tramo chico  = 100*12/20000 = 6.0%
    // yield del tramo grande =  60*12/15000 = 4.8%
    const chico = fila.celdas.find((c) => c.tramo === 'hasta 100 m²')!;
    expect(chico.yieldBruto).toBeCloseTo(0.06, 4);
  });

  it('pondera cada celda por su comparable más escaso', () => {
    // Tramo chico: 10 ventas y 10 rentas -> 6%. Tramo grande: 10 ventas pero
    // UNA renta -> 12%. El resultado debe quedar cerca del 6%, no en el medio.
    const r = capRatePorZona(
      [...exacta('Centro', 80, 20_000, 10, 'venta'), ...exacta('Centro', 300, 10_000, 10, 'venta')],
      [...exacta('Centro', 80, 100, 10, 'renta'), ...exacta('Centro', 300, 100, 1, 'renta')],
      NOI,
    );
    const fila = r.filas[0];
    expect(fila.yieldBruto).toBeGreaterThan(0.06);
    expect(fila.yieldBruto).toBeLessThan(0.075); // muy lejos del promedio simple (9%)
  });
});

describe('capRatePorZona — encogimiento', () => {
  it('atrae hacia el mercado la zona sostenida por una sola renta', () => {
    // Tres zonas sólidas alrededor de 6% y una cuarta con un solo comparable
    // que sugiere 15%. Sin encoger encabezaría el ranking.
    const v: any[] = [];
    const rt: any[] = [];
    for (const z of ['A', 'B', 'C']) {
      v.push(...venta(z, 120, 20_000, 8));
      rt.push(...renta(z, 120, 100, 8));
    }
    v.push(...venta('Rara', 120, 20_000, 1));
    rt.push(...renta('Rara', 120, 250, 1)); // 15% bruto

    const r = capRatePorZona(v, rt, NOI);
    const rara = r.filas.find((f) => f.zona === 'Rara')!;

    expect(rara.capRateNetoCrudo).toBeGreaterThan(0.12);
    expect(rara.muestraChica).toBe(true);
    // Se encoge prácticamente hasta el mercado: con un comparable de cada lado
    // no hay nada que sostenga un 15%.
    expect(rara.capRateNeto).toBeLessThan(rara.capRateNetoCrudo / 2);
    expect(Math.abs(rara.capRateNeto - r.capRateMercado)).toBeLessThan(0.01);
  });

  it('no castiga a las zonas bien muestreadas', () => {
    const v: any[] = [];
    const rt: any[] = [];
    // A y B a 6%; C claramente más alta (9%) pero con muestra abundante.
    for (const z of ['A', 'B']) {
      v.push(...venta(z, 120, 20_000, 12));
      rt.push(...renta(z, 120, 100, 12));
    }
    v.push(...venta('C', 120, 20_000, 12));
    rt.push(...renta('C', 120, 150, 12));

    const r = capRatePorZona(v, rt, NOI);
    const c = r.filas.find((f) => f.zona === 'C')!;
    expect(c.muestraChica).toBe(false);
    // Conserva su ventaja real: con n=12 de los dos lados el dato se sostiene.
    expect(c.capRateNeto).toBeGreaterThan(0.07);
    expect(r.filas[0].zona).toBe('C');
  });
});

describe('capRatePorZona — bordes', () => {
  it('aplica el factor NOI y deriva los años de la renta neta', () => {
    const r = capRatePorZona(exacta('A', 120, 20_000, 6, 'venta'), exacta('A', 120, 100, 6, 'renta'), 0.7);
    const fila = r.filas[0];
    expect(fila.yieldBruto).toBeCloseTo(0.06, 4);
    expect(fila.capRateNeto).toBeCloseTo(0.042, 3);
    expect(fila.aniosRenta).toBeCloseTo(1 / fila.capRateNeto, 4);
  });

  it('marca muestra chica bajo el umbral', () => {
    const r = capRatePorZona(exacta('A', 120, 20_000, 10, 'venta'), exacta('A', 120, 100, MIN_COMPS - 1, 'renta'), NOI);
    expect(r.filas[0].muestraChica).toBe(true);
  });

  it('devuelve vacío sin renta, sin inventar filas', () => {
    const r = capRatePorZona(exacta('A', 120, 20_000, 5, 'venta'), [], NOI);
    expect(r.filas).toHaveLength(0);
    expect(r.zonasSinTramoComun).toHaveLength(0); // no hay renta en ninguna zona
  });

  it('ignora anuncios sin superficie o sin precio', () => {
    const basura = [
      migrateProperty({ location: 'A, Aguascalientes', sqm: 0, price: 3_000_000 }),
      migrateProperty({ location: 'A, Aguascalientes', sqm: 120, price: 0 }),
    ];
    const r = capRatePorZona([...exacta('A', 120, 20_000, 5, 'venta'), ...basura], exacta('A', 120, 100, 5, 'renta'), NOI);
    expect(r.filas[0].nVenta).toBe(5);
  });
});
