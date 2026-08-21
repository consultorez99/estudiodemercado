import { describe, it, expect } from 'vitest';
import {
  normalizarZona,
  zonaDeFila,
  coincideConZona,
  agruparZonas,
  llaveOtras,
  etiquetaOtras,
  sinAcentos,
  ZONA_TODAS,
} from './normalizarZona';

describe('normalizarZona', () => {
  it('extrae la colonia de una dirección completa vía "Col. X" (la señal más confiable)', () => {
    const z = normalizarZona(
      'Blvrd Juan Pablo II, Condominio Santa Bárbara 20219, El Eden, 20218 Aguascalientes, Ags. #s/n, Col. Canteras de Santa Imelda, Aguascalientes, Aguascalientes, México, C.P. 20218',
    );
    expect(z.colonia).toBe('Canteras de Santa Imelda');
    expect(z.municipio).toBe('Aguascalientes');
    expect(z.confiable).toBe(true);
  });

  it('las cuatro variantes de Rancho Santa Mónica producen la misma llave', () => {
    const variantes = [
      'Fraccionamiento Rancho Santa Mónica, Aguascalientes',
      'Rancho Santa Mónica, Aguascalientes, Aguascalientes',
      'Col. Rancho Santa Mónica, Aguascalientes, Aguascalientes, México',
      'VALVANERA #183, Col. Rancho Santa Mónica, Aguascalientes, Aguascalientes, México',
    ];
    const llaves = new Set(variantes.map((v) => normalizarZona(v).llave));
    expect(llaves.size).toBe(1);
    expect([...llaves][0]).toBe('rancho santa monica|aguascalientes');
    // "Rancho" es parte del nombre real, no un prefijo que se quita.
    expect(normalizarZona(variantes[0]).colonia).toBe('Rancho Santa Mónica');
  });

  it('tolera el espacio antes de la coma y detecta municipio Jesús María', () => {
    const z = normalizarZona('Fraccionamiento Trojes de San Cristóbal , Jesús María');
    expect(z.colonia).toBe('Trojes de San Cristóbal');
    expect(z.municipio).toBe('Jesús María');
    expect(z.confiable).toBe(true);
  });

  it('tolera un segmento inicial vacío', () => {
    const z = normalizarZona(', Col. Xenia Residencial, Aguascalientes, Aguascalientes, México, C.P. 20200');
    expect(z.colonia).toBe('Xenia Residencial');
    expect(z.confiable).toBe(true);
  });

  it('ignora ruido antes de "Col. X" (no lo confunde con el municipio)', () => {
    const z = normalizarZona('jesus maria, Col. San José del Arenal, Aguascalientes, Aguascalientes, México, C.P. 20130');
    expect(z.colonia).toBe('San José del Arenal');
    expect(z.municipio).toBe('Aguascalientes');
  });

  it('detecta municipios no-capital del sufijo', () => {
    const z = normalizarZona('De Guadalupe, Rincón de Romos, Aguascalientes');
    expect(z.colonia).toBe('De Guadalupe');
    expect(z.municipio).toBe('Rincón de Romos');
  });

  it('la misma colonia con y sin estado produce la misma llave', () => {
    const a = normalizarZona('Lomas de Jesús María, Jesús María');
    const b = normalizarZona('Lomas de Jesús María, Jesús María, Aguascalientes');
    expect(a.llave).toBe(b.llave);
    expect(a.municipio).toBe('Jesús María');
    expect(a.llave).toBe('lomas de jesus maria|jesus maria');
  });

  it('quita prefijos de asentamiento solo como prefijo inicial', () => {
    expect(normalizarZona('Condominio La Querencia, Aguascalientes').colonia).toBe('La Querencia');
    expect(normalizarZona('Rancho o rancheria San Gerardo, Aguascalientes').colonia).toBe('San Gerardo');
    // "Residencial del Valle" no se mutila: "Residencial" es parte del nombre.
    expect(normalizarZona('Fraccionamiento Residencial del Valle, Aguascalientes').colonia).toBe('Residencial del Valle');
    expect(normalizarZona('Residencial del Valle II, Aguascalientes').colonia).toBe('Residencial del Valle II');
  });

  it('normaliza el display a Title Case consistente conservando acentos', () => {
    expect(normalizarZona('LindaVIsta, Aguascalientes').colonia).toBe('Lindavista');
    expect(normalizarZona('TROJES DE ALONSO, Aguascalientes').colonia).toBe('Trojes de Alonso');
    expect(normalizarZona('Villas de La Cantera 1a Sección, Aguascalientes').colonia).toBe('Villas de La Cantera 1a Sección');
  });

  it('sin municipio en el string asume Aguascalientes y la zona SIGUE siendo agrupable', () => {
    // Regresión: exigir municipio explícito dejaba el ranking del Dashboard en
    // cero filas, porque el pipeline nunca mete el municipio en `location`.
    const z = normalizarZona('Arroyo El Molino');
    expect(z.municipio).toBe('Aguascalientes');
    expect(z.municipioExplicito).toBe(false);
    expect(z.confiable).toBe(true);
    expect(z.llave).toBe('arroyo el molino|aguascalientes');
  });

  it('distingue municipio explícito de municipio asumido', () => {
    expect(normalizarZona('Pocitos, Aguascalientes').municipioExplicito).toBe(true);
    expect(normalizarZona('Pocitos').municipioExplicito).toBe(false);
    // La llave es la misma en ambos casos: agrupan juntos.
    expect(normalizarZona('Pocitos').llave).toBe(normalizarZona('Pocitos, Aguascalientes').llave);
  });

  it('marca no confiable una dirección pura sin "Col."', () => {
    const z = normalizarZona('Av. Universidad, Aguascalientes, Aguascalientes');
    expect(z.confiable).toBe(false);
  });

  it('un municipio a secas no es colonia: va al bucket de su municipio', () => {
    const z = normalizarZona('Jesús María, Aguascalientes');
    expect(z.colonia).toBe('');
    expect(z.municipio).toBe('Jesús María');
    expect(z.confiable).toBe(false);
  });

  it('una dirección de calle sigue siendo no confiable aunque traiga colonia aparente', () => {
    // El municipio ya no es requisito, pero "parece calle" sí sigue descartando.
    expect(normalizarZona('Av. Universidad').confiable).toBe(false);
    expect(normalizarZona('Blvd. a Zacatecas 1200').confiable).toBe(false);
  });

  it('tolera vacío', () => {
    const z = normalizarZona('');
    expect(z.confiable).toBe(false);
    expect(z.llave).toBe('');
  });
});

describe('zonaDeFila / coincideConZona', () => {
  it('combina el flag colonia_confiable de la fila con el veredicto del parser', () => {
    const fila = { location: 'Pocitos, Aguascalientes', coloniaConfiable: false };
    expect(normalizarZona(fila.location).confiable).toBe(true);
    expect(zonaDeFila(fila).confiable).toBe(false);
  });

  it('filtra por llave canónica y por bucket "Otras zonas"', () => {
    const confiable = { location: 'Pocitos, Aguascalientes', coloniaConfiable: true };
    const dudosa = { location: 'Pocitos, Aguascalientes', coloniaConfiable: false };
    expect(coincideConZona(confiable, ZONA_TODAS)).toBe(true);
    expect(coincideConZona(confiable, 'pocitos|aguascalientes')).toBe(true);
    expect(coincideConZona(dudosa, 'pocitos|aguascalientes')).toBe(false);
    expect(coincideConZona(dudosa, llaveOtras('Aguascalientes'))).toBe(true);
  });
});

describe('agruparZonas', () => {
  it('separa zonas confiables de los buckets por municipio y cuenta crudos', () => {
    const filas = [
      { location: 'Fraccionamiento Rancho Santa Mónica, Aguascalientes' },
      { location: 'Rancho Santa Mónica, Aguascalientes, Aguascalientes' },
      { location: 'Trojes de San Cristóbal, Jesús María' },
      { location: 'Av. Convención 1500' }, // dirección: no es zona
      { location: 'Pocitos, Aguascalientes', coloniaConfiable: false },
    ];
    const a = agruparZonas(filas);
    expect(a.zonas.map((z) => z.llave)).toEqual([
      'rancho santa monica|aguascalientes',
      'trojes de san cristobal|jesus maria',
    ]);
    expect(a.zonas[0].n).toBe(2);
    expect(a.otras).toHaveLength(1);
    expect(a.otras[0].n).toBe(2);
    expect(a.otras[0].etiqueta).toBe('Otras zonas de Aguascalientes (ubicación aproximada)');
    expect(a.totalCrudos).toBe(5);
    expect(a.crudosNoConfiables).toBe(2);
  });

  it('agrupa colonias sin municipio explícito en vez de mandarlas todas a un bucket', () => {
    // Es la forma REAL en que llegan los datos del scraper y de la semilla.
    const filas = [
      { location: 'Arroyo El Molino' },
      { location: 'Arroyo El Molino' },
      { location: 'Misión del Campanario' },
    ];
    const a = agruparZonas(filas);
    expect(a.otras).toHaveLength(0);
    expect(a.zonas.map((z) => [z.colonia, z.n])).toEqual([
      ['Arroyo El Molino', 2],
      ['Misión del Campanario', 1],
    ]);
  });
});

describe('sinAcentos / etiquetaOtras', () => {
  it('quita acentos sin tocar el resto', () => {
    expect(sinAcentos('Jesús María')).toBe('Jesus Maria');
  });

  it('etiqueta los buckets con y sin sufijo de aproximación', () => {
    expect(etiquetaOtras('Jesús María')).toBe('Otras zonas de Jesús María');
    expect(etiquetaOtras('Calvillo', true)).toBe('Otras zonas de Calvillo (ubicación aproximada)');
  });
});
