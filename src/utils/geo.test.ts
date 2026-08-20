import { describe, it, expect } from 'vitest';
import { estudioAGeoJSON, centroideDeZona } from './geo';
import type { Property } from '../types';

const base: Property = {
  id: 1,
  project: 'X',
  location: 'Bosque Sereno, Aguascalientes, Aguascalientes',
  price: 3_000_000,
  sqm: 150,
  lotSqm: null,
  bedrooms: 3,
  bathrooms: 2,
  parking: 2,
  postalCode: null,
  amenities: [],
  status: 'Nuevo',
  operation: 'venta',
  daysOnMarket: 30,
  importedAt: null,
  fechaPublicacion: null,
  primeraVezVisto: null,
  ultimaVezVisto: null,
  coloniaConfiable: true,
  hashDedupe: null,
};

const prop = (over: Partial<Property>): Property => ({ ...base, ...over });

describe('catálogo de centroides', () => {
  it('resuelve una zona conocida dentro del estado', async () => {
    const c = await centroideDeZona('bosque sereno|aguascalientes');
    expect(c).not.toBeNull();
    expect(c!.lat).toBeGreaterThan(21.4);
    expect(c!.lat).toBeLessThan(22.6);
    expect(c!.lon).toBeGreaterThan(-103.1);
    expect(c!.lon).toBeLessThan(-101.7);
  });

  it('devuelve null para una zona que no está en el catálogo', async () => {
    expect(await centroideDeZona('colonia inexistente|aguascalientes')).toBeNull();
  });
});

describe('estudioAGeoJSON', () => {
  it('agrega un punto por zona con las métricas de esa zona', async () => {
    const geo = await estudioAGeoJSON([
      prop({ id: 1, price: 3_000_000, sqm: 150 }),
      prop({ id: 2, price: 5_000_000, sqm: 200 }),
    ]);

    expect(geo.features).toHaveLength(1);
    const f = geo.features[0];
    expect(f.geometry.type).toBe('Point');
    // GeoJSON es [lon, lat] — invertirlo manda todo a China.
    const [lon, lat] = f.geometry.coordinates;
    expect(lon).toBeLessThan(0);
    expect(lat).toBeGreaterThan(0);
    expect(f.properties.n_anuncios).toBe(2);
    expect(f.properties.precio_promedio).toBe(4_000_000);
    expect(f.properties.precio_mediana).toBe(4_000_000);
    // precio/m² por anuncio: (20000 + 25000) / 2, no precio_prom / m2_prom.
    expect(f.properties.precio_m2_promedio).toBe(22_500);
  });

  it('excluye del mapa las zonas sin centroide y las reporta con su volumen', async () => {
    const geo = await estudioAGeoJSON([
      prop({ id: 1 }),
      prop({ id: 2, location: 'Terranza, Aguascalientes, Aguascalientes' }),
      prop({ id: 3, location: 'Terranza, Aguascalientes, Aguascalientes' }),
    ]);

    expect(geo.features).toHaveLength(1);
    expect(geo.metadata.anuncios_exportados).toBe(1);
    const faltante = geo.metadata.zonas_sin_centroide.find((z) => z.colonia === 'Terranza');
    expect(faltante).toMatchObject({ n_anuncios: 2, motivo: 'sin_centroide' });
  });

  it('agrupa los anuncios sin colonia identificable en un solo renglón del reporte', async () => {
    const geo = await estudioAGeoJSON([
      prop({ id: 1, location: 'Aguascalientes' }),
      prop({ id: 2, location: 'Jesús María' }),
    ]);

    expect(geo.features).toHaveLength(0);
    const sinZona = geo.metadata.zonas_sin_centroide.filter((z) => z.motivo === 'zona_no_identificada');
    expect(sinZona).toHaveLength(1);
    expect(sinZona[0].n_anuncios).toBe(2);
  });

  // Regresión: exigir municipio explícito dejaba en cero los worksets cuyo
  // `location` es solo el nombre de la colonia, que son la mayoría de los
  // capturados. La zona SÍ es utilizable; lo que se marca es que el municipio
  // se asumió, para poder filtrarlo en el SIG.
  it('exporta la zona sin municipio en el texto y marca el municipio como asumido', async () => {
    const geo = await estudioAGeoJSON([prop({ id: 1, location: 'Bosque Sereno' })]);

    expect(geo.features).toHaveLength(1);
    expect(geo.features[0].properties.colonia).toBe('Bosque Sereno');
    expect(geo.features[0].properties.municipio).toBe('Aguascalientes');
    expect(geo.features[0].properties.zona_confiable).toBe(1);
    expect(geo.features[0].properties.municipio_explicito).toBe(0);
    expect(geo.metadata.anuncios_exportados).toBe(1);
  });

  it('marca municipio_explicito cuando el texto sí lo trae', async () => {
    const geo = await estudioAGeoJSON([prop({ id: 1, location: 'Bosque Sereno, Aguascalientes' })]);
    expect(geo.features[0].properties.municipio_explicito).toBe(1);
  });

  it('marca la zona como confiable cuando todas sus filas lo son', async () => {
    const geo = await estudioAGeoJSON([prop({ id: 1 }), prop({ id: 2 })]);
    expect(geo.features[0].properties.zona_confiable).toBe(1);
  });

  it('nunca inventa geometría: cada feature declara su precisión y fuente', async () => {
    const geo = await estudioAGeoJSON([prop({ id: 1 })]);
    const p = geo.features[0].properties;
    expect(['colonia', 'aproximada']).toContain(p.precision_geo);
    expect(p.fuente_geo).toBe('denue');
    expect(geo.metadata.unidad).toMatch(/no la ubicación del inmueble/);
  });

  it('ignora precios y superficies en cero al calcular las métricas', async () => {
    const geo = await estudioAGeoJSON([
      prop({ id: 1, price: 3_000_000, sqm: 150 }),
      prop({ id: 2, price: 3_000_000, sqm: 0 }),
    ]);
    const p = geo.features[0].properties;
    expect(p.n_anuncios).toBe(2);
    expect(p.m2_promedio).toBe(150);
    expect(p.precio_m2_promedio).toBe(20_000);
  });
});
