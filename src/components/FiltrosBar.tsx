// Barra de filtros ÚNICA del estudio. Vive en App y se muestra en todas las
// vistas analíticas, así el recorte activo es el mismo en Dashboard, Yield,
// Cap Rate y Valuación — y siempre está a la vista cuál es (antes cada pantalla
// aplicaba su propio criterio en silencio).

import { useMemo, useState } from 'react';
import { Filter, X, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import ZonaCombobox, { type GrupoZona } from './ZonaCombobox';
import { agruparZonas, type OtrasZonas, type ZonaAgrupada } from '../utils/normalizarZona';
import {
  DIAS_ESTANCADO,
  FILTROS_INICIALES,
  hayFiltrosActivos,
  type EtapaFiltro,
  type FiltrosEstudio,
} from '../utils/filtros';
import { formatEntero, formatPrice } from '../utils/format';
import type { Atipico } from '../utils/atipicos';
import type { Property } from '../types';

const TOPES_PRECIO = [3_000_000, 5_000_000, 7_000_000, 10_000_000];

interface Props {
  dataset: Property[]; // universo completo: alimenta las opciones de zona
  mostrados: number; // cuántos anuncios sobreviven al recorte
  filtros: FiltrosEstudio;
  onChange: (f: FiltrosEstudio) => void;
  atipicos: Atipico[];
  atipicosExcluidos: boolean;
}

export default function FiltrosBar({
  dataset,
  mostrados,
  filtros,
  onChange,
  atipicos,
  atipicosExcluidos,
}: Props) {
  const [verAtipicos, setVerAtipicos] = useState(false);
  // Opciones de zona agrupadas por municipio, del dataset completo (no del
  // filtrado: si no, al elegir una zona el resto desaparecería del combobox).
  const gruposCombobox: GrupoZona[] = useMemo(() => {
    const agrupacion = agruparZonas(dataset);
    const porMunicipio = new Map<
      string,
      { municipio: string; zonas: ZonaAgrupada<Property>[]; otras: OtrasZonas<Property> | null }
    >();
    const grupoDe = (municipio: string) => {
      let g = porMunicipio.get(municipio);
      if (!g) {
        g = { municipio, zonas: [], otras: null };
        porMunicipio.set(municipio, g);
      }
      return g;
    };
    agrupacion.zonas.forEach((z) => grupoDe(z.municipio).zonas.push(z));
    agrupacion.otras.forEach((o) => (grupoDe(o.municipio).otras = o));

    const total = (g: { zonas: ZonaAgrupada<Property>[]; otras: OtrasZonas<Property> | null }) =>
      g.zonas.reduce((s, z) => s + z.n, 0) + (g.otras?.n ?? 0);

    return [...porMunicipio.values()]
      .sort((a, b) => total(b) - total(a))
      .map((g) => ({
        municipio: g.municipio,
        opciones: [
          ...[...g.zonas]
            .sort((a, b) => a.colonia.localeCompare(b.colonia))
            .map((z) => ({ value: z.llave, label: z.colonia, n: z.n })),
          ...(g.otras ? [{ value: g.otras.llave, label: g.otras.etiqueta, n: g.otras.n }] : []),
        ],
      }));
  }, [dataset]);

  const set = <K extends keyof FiltrosEstudio>(key: K, value: FiltrosEstudio[K]) =>
    onChange({ ...filtros, [key]: value });

  const selectCls =
    'bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50';
  const labelCls = 'text-xs font-bold uppercase tracking-wider text-stone-500';

  const recortado = mostrados !== dataset.length;

  return (
    <section className="mx-8 mt-6 bg-surface-container-lowest rounded-xl border border-stone-100 shadow-sm print:hidden">
      <div className="p-4 flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-6">
        <div className="flex items-center gap-2 shrink-0">
          <Filter size={16} className="text-stone-400" />
          <span className={labelCls}>Filtros del estudio</span>
        </div>

        <div className="flex items-center gap-3">
          <span className={labelCls}>Zona:</span>
          <ZonaCombobox grupos={gruposCombobox} value={filtros.zona} onChange={(v) => set('zona', v)} />
        </div>

        <div className="flex items-center gap-3">
          <span className={labelCls}>Etapa:</span>
          <select className={selectCls} value={filtros.etapa} onChange={(e) => set('etapa', e.target.value as EtapaFiltro)}>
            <option value="Todos">Todas</option>
            <option value="Preventa">Preventa</option>
            <option value="Nuevo">Nuevo</option>
            <option value="Usado">Usado</option>
          </select>
        </div>

        <div className="flex items-center gap-3">
          <span className={labelCls}>Precio máx.:</span>
          <select
            className={selectCls}
            value={filtros.precioMax === null ? 'All' : String(filtros.precioMax)}
            onChange={(e) => set('precioMax', e.target.value === 'All' ? null : Number(e.target.value))}
          >
            <option value="All">Sin límite</option>
            {TOPES_PRECIO.map((t) => (
              <option key={t} value={t}>{`Hasta $${t / 1_000_000}M`}</option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-3 cursor-pointer">
          <span className={labelCls}>Ocultar estancado (&gt;{DIAS_ESTANCADO} días)</span>
          <span className="relative">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={filtros.ocultarEstancados}
              onChange={(e) => set('ocultarEstancados', e.target.checked)}
            />
            <span className={`block w-10 h-6 rounded-full transition-colors ${filtros.ocultarEstancados ? 'bg-[#00423c]' : 'bg-stone-300'}`} />
            <span className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${filtros.ocultarEstancados ? 'translate-x-4' : ''}`} />
          </span>
        </label>
      </div>

      {/* Resumen del recorte: qué universo están mirando TODAS las vistas. */}
      <div className="px-4 py-2.5 border-t border-stone-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant">
        <span>
          Todas las vistas analizan{' '}
          <strong className="text-on-surface">{formatEntero(mostrados)}</strong>
          {recortado && <> de {formatEntero(dataset.length)}</>} anuncios
        </span>
        {!filtros.ocultarEstancados && (
          <span className="text-amber-600 font-medium">· incluye anuncios estancados</span>
        )}
        {atipicos.length > 0 && (
          <button
            onClick={() => setVerAtipicos((v) => !v)}
            className="flex items-center gap-1 font-medium text-amber-700 hover:opacity-70 transition-opacity"
          >
            <AlertTriangle size={13} />
            {atipicos.length} atípico{atipicos.length === 1 ? '' : 's'}{' '}
            {atipicosExcluidos ? 'excluido' : 'detectado'}{atipicos.length === 1 ? '' : 's'}
            {verAtipicos ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
        {hayFiltrosActivos(filtros) && (
          <button
            onClick={() => onChange({ ...FILTROS_INICIALES, ocultarEstancados: filtros.ocultarEstancados })}
            className="ml-auto flex items-center gap-1 font-bold text-primary hover:opacity-70 transition-opacity"
          >
            <X size={13} /> Quitar filtros
          </button>
        )}
      </div>

      {/* Lista de atípicos: el recorte tiene que poder justificarse caso por
          caso en el informe, no ser un interruptor que mueve las cifras. */}
      {verAtipicos && atipicos.length > 0 && (
        <div className="px-4 py-3 border-t border-stone-100 bg-amber-50/40">
          <p className="text-xs text-on-surface-variant mb-2">
            {atipicosExcluidos
              ? 'Estos anuncios están FUERA del análisis (interruptor "Excluir atípicos" activo):'
              : 'Estos anuncios se ven anómalos pero SIGUEN dentro del análisis. Actívalos con "Excluir atípicos" en la barra lateral:'}
          </p>
          <div className="max-h-52 overflow-y-auto space-y-1.5">
            {atipicos.map(({ property, precioM2, detalle }) => (
              <div key={property.id} className="flex items-baseline gap-2 text-xs">
                <span className="font-mono text-stone-400 w-10 shrink-0">#{property.id}</span>
                <span className="font-medium text-on-surface truncate max-w-[14rem]" title={property.location}>
                  {property.location}
                </span>
                <span className="text-stone-500 shrink-0">
                  {formatPrice(property.price)} / {property.sqm} m² ={' '}
                  <strong className="text-amber-700">{formatPrice(precioM2)}/m²</strong>
                </span>
                <span className="text-stone-500 truncate" title={detalle}>
                  — {detalle}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
