// Detección de anuncios atípicos, con MOTIVO.
//
// Reemplaza el recorte por percentil (quitar 5 % de cada cola del precio/m²).
// Ese corte tenía dos problemas: quitaba siempre la misma proporción hubiera o
// no anomalías —con datos limpios borraba inventario bueno— y no distinguía un
// error de captura de un producto legítimamente caro. Sobre todo, no decía
// QUÉ había quitado, así que el interruptor movía las cifras del informe sin
// que se pudiera justificar caso por caso.
//
// Los extremos reales del inventario muestran que el problema no es de
// percentiles sino de mezcla de producto y errores de captura:
//
//     1,320 $/m²  · 274 m² · $361,622     -> terreno, no vivienda
//     1,614 $/m²  · 430 m² · $694,000     -> terreno
//   111,111 $/m²  · 180 m² · $20,000,000  -> área de lote usada como construida
//
// Dos reglas, en este orden:
//   1. BANDA DE VALIDEZ — un precio/m² fuera de [8k, 60k] no es vivienda de
//      Aguascalientes: es terreno, local, o un error de captura. Es un juicio
//      de negocio explícito y auditable, no un percentil.
//   2. DISPERSIÓN (MAD) — dentro de la banda, lo que se aleja mucho de la
//      mediana. Se usa desviación absoluta mediana y no desviación estándar
//      porque la propia media y sigma las arrastran los outliers que se buscan.
//
// Se calcula POR TIPOLOGÍA (rango de superficie) para no castigar a las casas
// grandes, cuyo precio/m² es legítimamente más bajo (ver la elasticidad de área
// del modelo hedónico: 0.88, o sea el $/m² baja con el tamaño).

import { median } from './stats';
import type { Property } from '../types';

// Banda de vivienda para Aguascalientes. Con la mediana real del inventario en
// ~$22,900/m², estos topes dejan holgura de sobra hacia ambos lados y solo
// atrapan lo que claramente no es vivienda.
export const BANDA_PRECIO_M2 = { min: 8_000, max: 60_000 };

// Cuántas desviaciones absolutas medianas se toleran. 3.5 es el valor habitual
// (Iglewicz & Hoaglin) para la prueba de puntuación Z modificada.
const UMBRAL_MAD = 3.5;

// Tramos de superficie: el precio/m² no es comparable entre un depto de 60 m²
// y una casa de 400 m², así que la dispersión se mide dentro de cada tramo.
const TRAMOS: { hasta: number; nombre: string }[] = [
  { hasta: 100, nombre: 'hasta 100 m²' },
  { hasta: 200, nombre: '100-200 m²' },
  { hasta: 350, nombre: '200-350 m²' },
  { hasta: Infinity, nombre: 'más de 350 m²' },
];

const tramoDe = (sqm: number) => TRAMOS.find((t) => sqm <= t.hasta)!;

export type MotivoAtipico = 'fuera_de_banda' | 'disperso';

export interface Atipico {
  property: Property;
  precioM2: number;
  motivo: MotivoAtipico;
  detalle: string;
}

export interface ResultadoAtipicos {
  limpios: Property[];
  atipicos: Atipico[];
  // Los que no participan del análisis por no tener superficie: no se excluyen
  // (siguen contando en las métricas que no dependen del m²), pero tampoco se
  // pueden evaluar.
  sinSuperficie: number;
}

export function detectarAtipicos(properties: Property[]): ResultadoAtipicos {
  const conM2: { p: Property; precioM2: number }[] = [];
  const sinM2: Property[] = [];

  for (const p of properties) {
    if (p.sqm > 0 && p.price > 0) conM2.push({ p, precioM2: p.price / p.sqm });
    else sinM2.push(p);
  }

  const atipicos: Atipico[] = [];
  const limpios: Property[] = [...sinM2];

  // Regla 1: banda de validez.
  const dentroDeBanda: { p: Property; precioM2: number }[] = [];
  for (const fila of conM2) {
    if (fila.precioM2 < BANDA_PRECIO_M2.min || fila.precioM2 > BANDA_PRECIO_M2.max) {
      atipicos.push({
        property: fila.p,
        precioM2: fila.precioM2,
        motivo: 'fuera_de_banda',
        detalle:
          fila.precioM2 < BANDA_PRECIO_M2.min
            ? `${Math.round(fila.precioM2).toLocaleString('es-MX')} $/m² es demasiado bajo para vivienda: probablemente terreno o local`
            : `${Math.round(fila.precioM2).toLocaleString('es-MX')} $/m² es demasiado alto: probablemente el área capturada es del lote, no de la construcción`,
      });
    } else {
      dentroDeBanda.push(fila);
    }
  }

  // Regla 2: dispersión dentro de cada tramo de superficie.
  const porTramo = new Map<string, { p: Property; precioM2: number }[]>();
  for (const fila of dentroDeBanda) {
    const nombre = tramoDe(fila.p.sqm).nombre;
    porTramo.set(nombre, [...(porTramo.get(nombre) ?? []), fila]);
  }

  for (const [nombre, filas] of porTramo) {
    // Con muy pocos anuncios la mediana y el MAD no son estimables: se dejan
    // pasar todos antes que inventar un criterio con n=3.
    if (filas.length < 8) {
      limpios.push(...filas.map((f) => f.p));
      continue;
    }
    const valores = filas.map((f) => f.precioM2);
    const med = median(valores);
    const mad = median(valores.map((v) => Math.abs(v - med)));

    // MAD = 0 significa que más de la mitad de las filas tienen el mismo
    // precio/m² exacto; ahí la prueba no aplica y se dejan pasar todas.
    if (mad === 0) {
      limpios.push(...filas.map((f) => f.p));
      continue;
    }

    for (const fila of filas) {
      // 0.6745 = cuantil 0.75 de la normal estándar; convierte el MAD en una
      // escala comparable con la desviación estándar.
      const z = (0.6745 * Math.abs(fila.precioM2 - med)) / mad;
      if (z > UMBRAL_MAD) {
        atipicos.push({
          property: fila.p,
          precioM2: fila.precioM2,
          motivo: 'disperso',
          detalle: `${Math.round(fila.precioM2).toLocaleString('es-MX')} $/m² se aparta de la mediana del tramo ${nombre} (${Math.round(med).toLocaleString('es-MX')} $/m²)`,
        });
      } else {
        limpios.push(fila.p);
      }
    }
  }

  return { limpios, atipicos, sinSuperficie: sinM2.length };
}
