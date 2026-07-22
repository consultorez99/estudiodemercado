// Esquema canónico de datos de la app. Regla: los datos guardan NÚMEROS;
// el formato ($, m², comas) se aplica solo al renderizar (ver utils/format.ts).

export type PropertyStatus = 'Preventa' | 'Nuevo' | 'Usado';
export type Operation = 'venta' | 'renta';

export interface Property {
  id: number;
  project: string;
  location: string;
  price: number; // MXN
  sqm: number; // m² construidos (0 = sin dato)
  lotSqm: number | null; // m² de lote/terreno, distinto del área construida
  bedrooms: number | null;
  bathrooms: number | null; // admite medios baños (2.5)
  parking: number | null;
  postalCode: string | null;
  amenities: string[];
  status: PropertyStatus;
  operation: Operation;
  daysOnMarket: number | null;
  importedAt: string | null; // ISO — cuándo entró el dato a la app (null en datos previos)
  // Flag colonia_confiable del scraper: false = la colonia viene de un
  // fallback de geocoding, no de la fuente. null = la fuente no trae el dato.
  coloniaConfiable: boolean | null;
  url?: string;
}

export interface MarketData {
  properties: Property[];
}

export interface SavedStudy {
  id: string;
  name: string;
  date: string; // ISO
  data: MarketData;
}
