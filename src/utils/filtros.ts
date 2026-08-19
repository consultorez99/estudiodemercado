// Recorte activo del estudio. Vive en App y se aplica UNA vez, antes de
// repartir los datos a las vistas.
//
// Antes cada vista decidía su propio universo: el Dashboard filtraba por zona,
// precio, etapa y ocultaba estancados por defecto, mientras Yield, Cap Rate y
// el modelo hedónico recibían el dataset completo. El resultado es que el
// "Ticket Promedio" del Dashboard y el "Avg Ticket" de Yield mostraban cifras
// distintas del mismo estudio, sin nada en pantalla que lo explicara — y al
// filtrar una colonia y navegar a Cap Rate se obtenían números de toda la
// ciudad creyendo que eran de esa colonia.

import { coincideConZona, ZONA_TODAS } from './normalizarZona';
import { diasEnMercadoNum } from './mercado';
import type { Property, PropertyStatus } from '../types';

// Un anuncio con más de este tiempo publicado se considera inventario estancado.
export const DIAS_ESTANCADO = 180;

export type EtapaFiltro = 'Todos' | PropertyStatus;

export interface FiltrosEstudio {
  zona: string; // ZONA_TODAS, llave canónica o llave de bucket "Otras"
  precioMax: number | null; // MXN; null = sin límite
  etapa: EtapaFiltro;
  ocultarEstancados: boolean;
}

// Arranca ocultando estancados: un estudio no debe estar dominado por anuncios
// que llevan medio año sin moverse. La barra avisa cuando el recorte está activo.
export const FILTROS_INICIALES: FiltrosEstudio = {
  zona: ZONA_TODAS,
  precioMax: null,
  etapa: 'Todos',
  ocultarEstancados: true,
};

export function aplicarFiltros(properties: Property[], f: FiltrosEstudio): Property[] {
  return properties.filter((p) => {
    if (!coincideConZona(p, f.zona)) return false;
    if (f.precioMax !== null && p.price > f.precioMax) return false;
    if (f.etapa !== 'Todos' && p.status !== f.etapa) return false;
    // Sin dato de días en mercado NO se descarta: no saber cuánto lleva
    // publicado no es lo mismo que saber que lleva mucho.
    if (f.ocultarEstancados) {
      const dias = diasEnMercadoNum(p);
      if (dias !== null && dias > DIAS_ESTANCADO) return false;
    }
    return true;
  });
}

export const hayFiltrosActivos = (f: FiltrosEstudio): boolean =>
  f.zona !== ZONA_TODAS || f.precioMax !== null || f.etapa !== 'Todos';
