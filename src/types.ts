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
  // Entero heredado (lo infería la IA del texto del anuncio). Ya no se usa para
  // calcular: los días se derivan de las fechas de abajo — ver utils/mercado.ts.
  // Se conserva como último recurso para los datos capturados antes del cambio.
  daysOnMarket: number | null;
  importedAt: string | null; // ISO — cuándo entró el dato a la app (null en datos previos)
  // Fecha que declara el portal. Es la única que da días en mercado exactos.
  fechaPublicacion: string | null; // ISO
  // Primera corrida del scraper que vio el anuncio (fecha_scraping del SQLite,
  // que nunca se actualiza porque el insert es OR IGNORE sobre hash_dedup).
  // Da un límite inferior de los días en mercado.
  primeraVezVisto: string | null; // ISO
  // Última corrida que lo vio (fecha_captura de Supabase). Es el dato correcto
  // para el sello de frescura: cuándo se verificó por última vez que sigue vivo.
  ultimaVezVisto: string | null; // ISO
  // Flag colonia_confiable del scraper: false = la colonia viene de un
  // fallback de geocoding, no de la fuente. null = la fuente no trae el dato.
  coloniaConfiable: boolean | null;
  // Identidad estable del anuncio en Supabase. Es la llave para cruzarlo con
  // el historial de precios; ausente en lo capturado a mano.
  hashDedupe: string | null;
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
