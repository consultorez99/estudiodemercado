import { describe, it, expect } from 'vitest';
import { diasEnMercado, diasEnMercadoNum, formatDias, MS_POR_DIA } from './mercado';
import { migrateProperty } from '../store';

const AHORA = Date.parse('2026-08-18T12:00:00.000Z');
const haceDias = (d: number) => new Date(AHORA - d * MS_POR_DIA).toISOString();

const prop = (extra: Record<string, unknown> = {}) =>
  migrateProperty({ price: 3_000_000, sqm: 120, ...extra });

describe('diasEnMercado', () => {
  it('usa la fecha de publicación cuando existe y la reporta como exacta', () => {
    const d = diasEnMercado(prop({ fechaPublicacion: haceDias(40) }), AHORA);
    expect(d).toEqual({ dias: 40, origen: 'publicacion', esMinimo: false });
  });

  it('cae a la primera vez vista y la marca como límite inferior', () => {
    const d = diasEnMercado(prop({ primeraVezVisto: haceDias(57) }), AHORA);
    expect(d).toEqual({ dias: 57, origen: 'primera_vista', esMinimo: true });
  });

  it('prefiere la publicación sobre la primera vista', () => {
    const d = diasEnMercado(
      prop({ fechaPublicacion: haceDias(90), primeraVezVisto: haceDias(57) }),
      AHORA,
    );
    expect(d?.dias).toBe(90);
    expect(d?.origen).toBe('publicacion');
  });

  it('respeta el entero heredado cuando no hay ninguna fecha', () => {
    const d = diasEnMercado(prop({ daysOnMarket: 45 }), AHORA);
    expect(d).toEqual({ dias: 45, origen: 'heredado', esMinimo: true });
  });

  it('devuelve null cuando no hay ni fechas ni entero heredado', () => {
    expect(diasEnMercado(prop(), AHORA)).toBeNull();
    expect(diasEnMercadoNum(prop(), AHORA)).toBeNull();
  });

  it('el cálculo ENVEJECE — que es justo lo que el entero guardado no hacía', () => {
    const p = prop({ primeraVezVisto: haceDias(40) });
    const enSeisMeses = AHORA + 180 * MS_POR_DIA;
    expect(diasEnMercado(p, AHORA)?.dias).toBe(40);
    expect(diasEnMercado(p, enSeisMeses)?.dias).toBe(220);

    // El entero heredado se queda congelado: es la razón del cambio.
    const viejo = prop({ daysOnMarket: 40 });
    expect(diasEnMercado(viejo, enSeisMeses)?.dias).toBe(40);
  });

  it('nunca devuelve días negativos (fecha en el futuro)', () => {
    const futuro = new Date(AHORA + 10 * MS_POR_DIA).toISOString();
    expect(diasEnMercado(prop({ fechaPublicacion: futuro }), AHORA)?.dias).toBe(0);
  });

  it('ignora fechas basura y sigue al siguiente origen', () => {
    // migrateProperty ya descarta lo no parseable, así que cae a la primera vista.
    const p = prop({ fechaPublicacion: 'ayer', primeraVezVisto: haceDias(12) });
    expect(diasEnMercado(p, AHORA)?.origen).toBe('primera_vista');
  });
});

describe('formatDias', () => {
  it('marca con ≥ los días que solo son un límite inferior', () => {
    expect(formatDias(diasEnMercado(prop({ primeraVezVisto: haceDias(43) }), AHORA))).toBe('≥ 43 días');
    expect(formatDias(diasEnMercado(prop({ fechaPublicacion: haceDias(43) }), AHORA))).toBe('43 días');
    expect(formatDias(null)).toBe('—');
  });
});
