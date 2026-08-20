import { describe, it, expect } from 'vitest';
import {
  resumenAjustes,
  indiceDesdeHistorial,
  preciosPorPeriodo,
  seriesPorAnuncio,
  MIN_EMPAREJADOS_PRECIOS,
  type ObservacionPrecio,
} from './precios';

const obs = (hash: string, precio: number, fecha: string, previo: number | null = null): ObservacionPrecio => ({
  hash,
  precio,
  precioPrevio: previo,
  observadoEn: `${fecha}T00:00:00.000Z`,
});

describe('resumenAjustes', () => {
  it('mide el descuento acumulado entre los que ajustaron, no sobre todo el inventario', () => {
    const historial = [
      // dos que bajaron 10%
      obs('a', 5_000_000, '2026-06-22'), obs('a', 4_500_000, '2026-07-20', 5_000_000),
      obs('b', 3_000_000, '2026-06-22'), obs('b', 2_700_000, '2026-08-03', 3_000_000),
      // uno que subió 5%
      obs('c', 4_000_000, '2026-06-22'), obs('c', 4_200_000, '2026-07-27', 4_000_000),
      // tres que nunca se movieron
      obs('d', 2_000_000, '2026-06-22'),
      obs('e', 6_000_000, '2026-06-22'),
      obs('f', 1_500_000, '2026-06-22'),
    ];
    const r = resumenAjustes(historial);

    expect(r.nAnuncios).toBe(6);
    expect(r.nConAjuste).toBe(3);
    expect(r.pctConAjuste).toBeCloseTo(0.5, 4);
    expect(r.bajaron).toBe(2);
    expect(r.subieron).toBe(1);
    // Mediana de [-10%, -10%, +5%] = -10%. Diluirla con los seis daría 0%,
    // que responde otra pregunta.
    expect(r.cambioMedianoEntreAjustados).toBeCloseTo(-0.1, 4);
    expect(r.descuentoMedianoEntreBajadas).toBeCloseTo(-0.1, 4);
  });

  it('mide los días hasta el PRIMER ajuste, no hasta el último', () => {
    const historial = [
      obs('a', 5_000_000, '2026-06-01'),
      obs('a', 4_800_000, '2026-06-21', 5_000_000), // 20 días
      obs('a', 4_500_000, '2026-08-01', 4_800_000), // este no cuenta
      obs('b', 3_000_000, '2026-06-01'),
      obs('b', 2_900_000, '2026-07-01', 3_000_000), // 30 días
    ];
    expect(resumenAjustes(historial).diasHastaPrimerAjuste).toBe(25); // mediana de 20 y 30
  });

  it('acumula varios ajustes del mismo anuncio en un solo cambio', () => {
    const historial = [
      obs('a', 5_000_000, '2026-06-01'),
      obs('a', 4_500_000, '2026-07-01', 5_000_000),
      obs('a', 4_000_000, '2026-08-01', 4_500_000),
    ];
    const r = resumenAjustes(historial);
    expect(r.nConAjuste).toBe(1);
    expect(r.cambioMedianoEntreAjustados).toBeCloseTo(-0.2, 4); // 5.0M -> 4.0M
  });

  it('devuelve nulos sin datos, sin fabricar ceros', () => {
    const r = resumenAjustes([]);
    expect(r.nAnuncios).toBe(0);
    expect(r.cambioMedianoEntreAjustados).toBeNull();
    expect(r.diasHastaPrimerAjuste).toBeNull();
  });

  it('un inventario donde nadie ajustó reporta 0% y ninguna mediana', () => {
    const r = resumenAjustes([obs('a', 1, '2026-06-01'), obs('b', 2, '2026-06-01')]);
    expect(r.pctConAjuste).toBe(0);
    expect(r.cambioMedianoEntreAjustados).toBeNull();
  });

  it('descarta observaciones corruptas en vez de propagarlas', () => {
    const r = resumenAjustes([
      obs('a', 5_000_000, '2026-06-01'),
      { hash: 'a', precio: 0, precioPrevio: null, observadoEn: '2026-07-01T00:00:00Z' },
      { hash: '', precio: 100, precioPrevio: null, observadoEn: '2026-07-01T00:00:00Z' },
      { hash: 'c', precio: 100, precioPrevio: null, observadoEn: 'no es fecha' },
    ]);
    expect(r.nAnuncios).toBe(1);
    expect(r.nConAjuste).toBe(0);
  });
});

describe('preciosPorPeriodo', () => {
  it('arrastra el precio vigente a los periodos sin cambios', () => {
    // El historial solo tiene filas en los cambios; sin arrastre, un anuncio
    // que no se movió desaparecería del corte y no se podría emparejar.
    const historial = [obs('a', 3_000_000, '2026-06-10'), obs('b', 4_000_000, '2026-08-05')];
    const cortes = preciosPorPeriodo(historial);
    expect([...cortes.keys()]).toEqual(['2026-06', '2026-08']);
    expect(cortes.get('2026-06')!.get('a')).toBe(3_000_000);
    expect(cortes.get('2026-08')!.get('a')).toBe(3_000_000); // arrastrado
    expect(cortes.get('2026-06')!.has('b')).toBe(false); // aún no existía
  });

  it('toma el último precio del periodo cuando hay varios cambios', () => {
    const historial = [
      obs('a', 5_000_000, '2026-06-02'),
      obs('a', 4_800_000, '2026-06-15', 5_000_000),
      obs('a', 4_600_000, '2026-06-28', 4_800_000),
    ];
    expect(preciosPorPeriodo(historial).get('2026-06')!.get('a')).toBe(4_600_000);
  });
});

describe('indiceDesdeHistorial', () => {
  const inventario = (precio: number, fecha: string, previo: number | null = null) =>
    Array.from({ length: 6 }, (_, i) => obs(`h${i}`, precio, fecha, previo));

  it('encadena la variación mediana sin depender de estudios archivados', () => {
    const historial = [
      ...inventario(1_000_000, '2026-06-10'),
      ...inventario(1_100_000, '2026-07-10', 1_000_000),
      ...inventario(1_210_000, '2026-08-10', 1_100_000),
    ];
    const puntos = indiceDesdeHistorial(historial);
    expect(puntos.map((p) => p.periodo)).toEqual(['2026-06', '2026-07', '2026-08']);
    expect(puntos.map((p) => Math.round(p.indice))).toEqual([100, 110, 121]);
  });

  it('no mueve el índice cuando no hay anuncios comparables suficientes', () => {
    const historial = [
      ...Array.from({ length: 6 }, (_, i) => obs(`viejo${i}`, 1_000_000, '2026-06-10')),
      // en julio entran otros anuncios distintos, ninguno emparejable... salvo
      // que los viejos se arrastran, así que sí emparejan y el índice no se mueve
      ...Array.from({ length: 3 }, (_, i) => obs(`nuevo${i}`, 9_000_000, '2026-07-10')),
    ];
    const puntos = indiceDesdeHistorial(historial);
    // Los 6 viejos se arrastran sin cambio -> mediana 0 -> índice plano.
    expect(puntos[1].nEmparejados).toBe(6);
    expect(puntos[1].indice).toBeCloseTo(100, 6);
  });

  it('deja el índice plano y lo declara si la muestra emparejada es chica', () => {
    const historial = [
      ...Array.from({ length: 3 }, (_, i) => obs(`h${i}`, 1_000_000, '2026-06-10')),
      ...Array.from({ length: 3 }, (_, i) => obs(`h${i}`, 2_000_000, '2026-07-10', 1_000_000)),
    ];
    const puntos = indiceDesdeHistorial(historial);
    expect(puntos[1].nEmparejados).toBe(3);
    expect(puntos[1].nEmparejados).toBeLessThan(MIN_EMPAREJADOS_PRECIOS);
    expect(puntos[1].cambioPeriodo).toBeNull();
    expect(puntos[1].indice).toBe(100); // no se mueve con 3 anuncios
  });

  it('un error de captura corregido no arrastra el índice (media recortada)', () => {
    const historial = [
      ...Array.from({ length: 6 }, (_, i) => obs(`h${i}`, 3_000_000, '2026-06-10')),
      ...Array.from({ length: 6 }, (_, i) => obs(`h${i}`, 3_000_000, '2026-07-10', 3_000_000)),
      obs('malo', 300_000, '2026-06-11'),
      obs('malo', 3_000_000, '2026-07-11', 300_000), // x10 al corregirse
    ];
    const puntos = indiceDesdeHistorial(historial);
    expect(puntos[1].cambioPeriodo).toBeCloseTo(0, 6);
  });

  it('tolera historial vacío', () => {
    expect(indiceDesdeHistorial([])).toEqual([]);
  });
});

describe('seriesPorAnuncio', () => {
  it('ordena cronológicamente aunque lleguen desordenadas', () => {
    const serie = seriesPorAnuncio([
      obs('a', 4_000_000, '2026-08-01', 5_000_000),
      obs('a', 5_000_000, '2026-06-01'),
    ]).get('a')!;
    expect(serie.map((o) => o.precio)).toEqual([5_000_000, 4_000_000]);
  });
});

describe('sensibilidad del índice', () => {
  it('registra el movimiento aunque solo una PARTE del inventario ajuste', () => {
    // Regresión del problema real: con mediana, el índice marcaba exactamente
    // 0% mientras menos de la mitad de los anuncios se moviera — y en datos
    // reales la mayoría no cambia de precio en un mes dado, así que la serie
    // quedaba plana para siempre. Verificado con salida real de Postgres:
    // 3 de 8 anuncios bajaron y el índice reportaba 0.0%.
    const junio = Array.from({ length: 8 }, (_, i) => obs(`h${i}`, 3_000_000, '2026-06-22'));
    const julio = [
      // 3 bajan 15%, 5 no se mueven
      ...Array.from({ length: 3 }, (_, i) => obs(`h${i}`, 2_550_000, '2026-07-20', 3_000_000)),
    ];
    const puntos = indiceDesdeHistorial([...junio, ...julio]);

    expect(puntos[1].nEmparejados).toBe(8);
    expect(puntos[1].cambioPeriodo).not.toBeNull();
    expect(puntos[1].cambioPeriodo!).toBeLessThan(0); // el mercado SÍ se movió
    expect(puntos[1].indice).toBeLessThan(100);
  });
});
