import { describe, it, expect } from 'vitest';
import { canonicalZone } from './location';

describe('canonicalZone', () => {
  it('deja pasar un nombre simple sin coma', () => {
    expect(canonicalZone('Pulgas Pandas')).toBe('Pulgas Pandas');
  });

  it('se queda con el primer segmento antes de la coma', () => {
    expect(canonicalZone('Pocitos, Aguascalientes')).toBe('Pocitos');
  });

  it('colapsa el municipio/estado duplicado ("Aguascalientes, Aguascalientes")', () => {
    // Caso real: la misma colonia llegaba como dos strings distintos porque
    // el estado y la capital comparten nombre.
    expect(canonicalZone('Jesús María Centro, Jesús María, Aguascalientes')).toBe('Jesús María Centro');
    expect(canonicalZone('Jesús María Centro, Aguascalientes, Aguascalientes')).toBe('Jesús María Centro');
  });

  it('quita prefijos genéricos inconsistentes entre fuentes', () => {
    expect(canonicalZone('Fraccionamiento Rancho Santa Mónica, Aguascalientes')).toBe('Rancho Santa Mónica');
    expect(canonicalZone('Rancho Santa Mónica, Aguascalientes, Aguascalientes')).toBe('Rancho Santa Mónica');
    expect(canonicalZone('Condominio La Querencia, Aguascalientes')).toBe('La Querencia');
    expect(canonicalZone('Rancho o rancheria San Gerardo, Aguascalientes')).toBe('San Gerardo');
  });

  it('recorta espacios sobrantes antes de la coma', () => {
    expect(canonicalZone('Fraccionamiento Residencial del Valle , Aguascalientes')).toBe('Residencial del Valle');
  });

  it('no muta nombres propios que empiezan con una palabra genérica ("Residencial", "Rancho")', () => {
    // "Residencial" y "Rancho" son parte del nombre real del desarrollo aquí,
    // no un prefijo administrativo — no deben quitarse.
    expect(canonicalZone('Residencial Alcázar, Jesús María')).toBe('Residencial Alcázar');
    expect(canonicalZone('Rancho Santa Mónica, Aguascalientes, Aguascalientes')).toBe('Rancho Santa Mónica');
  });

  it('no intenta fusionar nombres genuinamente distintos (fases/secciones)', () => {
    expect(canonicalZone('Villas de La Cantera 1a Sección, Aguascalientes')).toBe('Villas de La Cantera 1a Sección');
    expect(canonicalZone('Residencial del Valle II, Aguascalientes')).toBe('Residencial del Valle II');
  });

  it('tolera vacío/null/undefined', () => {
    expect(canonicalZone('')).toBe('');
    expect(canonicalZone(null)).toBe('');
    expect(canonicalZone(undefined)).toBe('');
  });
});
