// Cap rate por zona, estratificado por tipología y con encogimiento.
//
// Dos problemas del cálculo anterior, que tomaba la mediana de precio/m² de
// venta y la mediana de renta/m² de la zona y las dividía:
//
// 1. CRUZABA PRODUCTOS DISTINTOS. En una colonia lo que se vende suelen ser
//    casas grandes y lo que se renta departamentos chicos. Como el precio/m²
//    baja con la superficie (elasticidad de área 0.88 en el modelo calibrado),
//    dividir la renta/m² de un depto de 60 m² entre el precio/m² de una casa de
//    300 m² infla el yield por pura diferencia de tamaño, no por rentabilidad.
//
// 2. NO PONDERABA LA MUESTRA. Una zona con UNA renta capturada aparecía en la
//    tabla con el mismo peso visual que otra con cuarenta, y encabezaba el
//    ranking si esa única renta era alta.
//
// La corrección es la estándar en índices de precios: estratificar y luego
// agregar. Se calcula el yield DENTRO de cada celda (zona × tramo de
// superficie), donde venta y renta ya son comparables, y el número de la zona
// es la agregación de sus celdas ponderada por el lado más flaco de cada una
// —min(nVenta, nRenta)—, porque una celda solo vale lo que vale su comparable
// más escaso.
//
// Encima se aplica el mismo encogimiento empírico-Bayes (James-Stein) que ya
// usan el modelo hedónico y el ranking del Dashboard: las zonas con poca
// muestra se atraen hacia el cap rate de mercado en lugar de presentarse como
// hallazgos.

import { median, mean } from './stats';
import { shrinkColoniaEffects } from './hedonic';
import { grupoDeZona } from './normalizarZona';
import { tramoDe } from './tipologia';
import type { Property } from '../types';

export interface CeldaTipologia {
  tramo: string;
  ventaM2: number;
  rentaM2: number;
  yieldBruto: number;
  nVenta: number;
  nRenta: number;
  peso: number; // min(nVenta, nRenta)
}

export interface FilaCapRate {
  llave: string;
  zona: string;
  ventaM2: number; // representativo de las celdas emparejadas
  rentaM2: number;
  yieldBruto: number;
  capRateNeto: number; // encogido: es el que se muestra
  capRateNetoCrudo: number; // sin encoger, para poder explicar la diferencia
  aniosRenta: number;
  nVenta: number; // solo dentro de celdas emparejadas
  nRenta: number;
  celdas: CeldaTipologia[];
  muestraChica: boolean;
}

export interface ResultadoCapRate {
  filas: FilaCapRate[];
  capRateMercado: number; // mediana de las zonas
  // Zonas que tienen venta y renta pero en tramos de superficie distintos: no
  // hay nada comparable que cruzar. Antes producían una fila con un yield
  // inventado a partir de productos incomparables.
  zonasSinTramoComun: string[];
}

// Debajo de esto la zona se marca como muestra chica en la UI.
export const MIN_COMPS = 3;

interface Celda {
  venta: number[];
  renta: number[];
}

const claveCelda = (llave: string, tramo: string) => `${llave}::${tramo}`;

export function capRatePorZona(
  venta: Property[],
  renta: Property[],
  noiFactor: number,
): ResultadoCapRate {
  // 1. Repartir venta y renta en celdas (zona × tramo de superficie).
  const celdas = new Map<string, Celda>();
  const etiquetas = new Map<string, string>();
  const zonasConVenta = new Set<string>();
  const zonasConRenta = new Set<string>();

  const repartir = (props: Property[], lado: 'venta' | 'renta', vistas: Set<string>) => {
    for (const p of props || []) {
      if (!(p.price > 0 && p.sqm > 0)) continue;
      const { llave, etiqueta } = grupoDeZona(p);
      etiquetas.set(llave, etiqueta);
      vistas.add(llave);
      const clave = claveCelda(llave, tramoDe(p.sqm).nombre);
      const celda = celdas.get(clave) ?? { venta: [], renta: [] };
      celda[lado].push(p.price / p.sqm);
      celdas.set(clave, celda);
    }
  };
  repartir(venta, 'venta', zonasConVenta);
  repartir(renta, 'renta', zonasConRenta);

  // 2. Yield dentro de cada celda emparejada.
  const porZona = new Map<string, CeldaTipologia[]>();
  const crudosPorCelda = new Map<string, Celda>();
  for (const [clave, celda] of celdas) {
    if (celda.venta.length === 0 || celda.renta.length === 0) continue;
    const ventaM2 = median(celda.venta);
    const rentaM2 = median(celda.renta);
    if (ventaM2 <= 0 || rentaM2 <= 0) continue;
    const [llave, tramo] = clave.split('::');
    const fila: CeldaTipologia = {
      tramo,
      ventaM2,
      rentaM2,
      yieldBruto: (rentaM2 * 12) / ventaM2,
      nVenta: celda.venta.length,
      nRenta: celda.renta.length,
      peso: Math.min(celda.venta.length, celda.renta.length),
    };
    porZona.set(llave, [...(porZona.get(llave) ?? []), fila]);
    crudosPorCelda.set(clave, celda);
  }

  // Zonas donde hay de los dos lados pero en tramos que no coinciden.
  const zonasSinTramoComun = [...zonasConRenta]
    .filter((llave) => zonasConVenta.has(llave) && !porZona.has(llave))
    .map((llave) => etiquetas.get(llave) ?? llave)
    .sort();

  if (porZona.size === 0) {
    return { filas: [], capRateMercado: 0, zonasSinTramoComun };
  }

  // 3. Agregar celdas a zona, ponderando por el lado más flaco.
  const preliminares = [...porZona.entries()].map(([llave, cs]) => {
    const pesoTotal = cs.reduce((s, c) => s + c.peso, 0);
    const pond = (f: (c: CeldaTipologia) => number) =>
      pesoTotal > 0 ? cs.reduce((s, c) => s + f(c) * c.peso, 0) / pesoTotal : mean(cs.map(f));

    const yieldBruto = pond((c) => c.yieldBruto);
    const nVenta = cs.reduce((s, c) => s + c.nVenta, 0);
    const nRenta = cs.reduce((s, c) => s + c.nRenta, 0);
    const crudos = cs.reduce<{ venta: number[]; renta: number[] }>(
      (acc, c) => {
        const raw = crudosPorCelda.get(claveCelda(llave, c.tramo));
        if (raw) {
          acc.venta.push(...raw.venta);
          acc.renta.push(...raw.renta);
        }
        return acc;
      },
      { venta: [], renta: [] },
    );
    return {
      llave,
      zona: etiquetas.get(llave) ?? llave,
      ventaM2: pond((c) => c.ventaM2),
      rentaM2: pond((c) => c.rentaM2),
      yieldBruto,
      capRateNetoCrudo: yieldBruto * noiFactor,
      nVenta,
      nRenta,
      celdas: [...cs].sort((a, b) => b.peso - a.peso),
      crudos,
      // El comparable más escaso es el que limita lo que se puede afirmar.
      peso: cs.reduce((s, c) => s + c.peso, 0),
      muestraChica: Math.min(nVenta, nRenta) < MIN_COMPS,
    };
  });

  // 4. Encogimiento hacia el cap rate de mercado. Mismo método que el ranking
  //    del Dashboard: la varianza de cada zona se estima con la varianza
  //    combinada entre zonas dividida por su peso, porque con n=1 no hay
  //    grados de libertad para estimarla por separado.
  // El encogimiento se hace en escala LOGARÍTMICA, no en puntos porcentuales.
  //
  // Dos razones. La primera es que un cap rate es un cociente positivo: "el
  // doble del mercado" es una desviación comparable venga de un mercado de 4 %
  // o de 8 %, cosa que la diferencia en puntos no captura. La segunda es
  // práctica y decisiva: en nivel, la varianza del método delta lleva un factor
  // capRate², así que una zona con cap rate alto parecía automáticamente peor
  // medida que una baja aunque tuviera la misma muestra — y quedaba excluida
  // del grupo "bien medido" que estima la variación real entre zonas. En log
  // ese factor desaparece y la varianza depende solo de la muestra, que es lo
  // que se quiere ponderar.
  const mercadoCrudo = median(preliminares.map((z) => z.capRateNetoCrudo));
  const efectos = preliminares.map((z) =>
    z.capRateNetoCrudo > 0 && mercadoCrudo > 0 ? Math.log(z.capRateNetoCrudo / mercadoCrudo) : 0,
  );

  // La incertidumbre de cada zona viene de que AMBOS lados son estimaciones de
  // muestra pequeña. Las varianzas relativas se agrupan (pooled) entre todas
  // las zonas: con una
  // sola renta en una zona no hay grados de libertad para estimar su dispersión
  // por separado, así que se le presta la dispersión típica del conjunto. Esto
  // es lo que hace que una zona sostenida por un comparable se encoja: no es su
  // dispersión propia la que la delata —no tiene—, es su n.
  const relVarPooled = (extraer: (z: (typeof preliminares)[number]) => number[]): number => {
    const relVars: number[] = [];
    for (const z of preliminares) {
      const vals = extraer(z);
      if (vals.length < 2) continue;
      const m = mean(vals);
      if (m <= 0) continue;
      const varianza = vals.reduce((acc, v) => acc + (v - m) ** 2, 0) / (vals.length - 1);
      relVars.push(varianza / m ** 2);
    }
    return relVars.length > 0 ? mean(relVars) : 0;
  };

  const relVarVenta = relVarPooled((z) => z.crudos.venta);
  const relVarRenta = relVarPooled((z) => z.crudos.renta);

  // Método delta para el logaritmo de un cociente: Var(log(R/V)) ≈
  // relVar(R)/nR + relVar(V)/nV. Sin factor de escala, justo lo que hace falta.
  const varianzas = preliminares.map(
    (z) => relVarRenta / Math.max(1, z.nRenta) + relVarVenta / Math.max(1, z.nVenta),
  );
  // Robusto: aquí el caso típico es una zona con uno o dos comparables y un
  // cap rate extremo, que es exactamente lo que infla la estimación simple.
  const encogidos = shrinkColoniaEffects(efectos, varianzas, { robusto: true });

  const filas: FilaCapRate[] = preliminares
    .map((z, i) => {
      const capRateNeto = Math.max(0, mercadoCrudo * Math.exp(encogidos[i]));
      return {
        llave: z.llave,
        zona: z.zona,
        ventaM2: z.ventaM2,
        rentaM2: z.rentaM2,
        yieldBruto: z.yieldBruto,
        capRateNeto,
        capRateNetoCrudo: z.capRateNetoCrudo,
        aniosRenta: capRateNeto > 0 ? 1 / capRateNeto : 0,
        nVenta: z.nVenta,
        nRenta: z.nRenta,
        celdas: z.celdas,
        muestraChica: z.muestraChica,
      };
    })
    .sort((a, b) => b.capRateNeto - a.capRateNeto);

  return {
    filas,
    capRateMercado: median(filas.map((f) => f.capRateNeto)),
    zonasSinTramoComun,
  };
}
