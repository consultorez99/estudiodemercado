import { useState, useMemo } from 'react';
import { Filter, ArrowRight, Waves, Dumbbell, Car, Sun, Shield, TreePine, Coffee, Briefcase, Flower2, Home, CheckCircle2 } from 'lucide-react';
import { formatPrice, formatMdp, formatDateLong, formatSqm, statusColor } from '../utils/format';
import { shrinkColoniaEffects } from '../utils/hedonic';
import { loadUpdatedAt } from '../store';
import {
  agruparZonas,
  coincideConZona,
  etiquetaOtras,
  zonaDeFila,
  ZONA_TODAS,
  type OtrasZonas,
  type ZonaAgrupada,
} from '../utils/normalizarZona';
import ZonaCombobox, { type GrupoZona } from './ZonaCombobox';
import type { MarketData, Property } from '../types';

const median = (nums: number[]): number => {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

const getAmenityIcon = (name: string, index: number) => {
  const props = { size: 20, className: "text-stone-400" };
  switch(name) {
    case 'pool':
    case 'indoor_pool':
    case 'heated_pool':
    case 'kids_pool': return <Waves key={index} {...props} />;
    case 'gym': return <Dumbbell key={index} {...props} />;
    case 'parking':
    case 'covered_parking':
    case 'underground_parking':
    case 'guest_parking':
    case 'outdoor_parking': return <Car key={index} {...props} />;
    case 'sun': return <Sun key={index} {...props} />;
    case 'shield':
    case 'security':
    case 'security_cameras':
    case 'controlled_access': return <Shield key={index} {...props} />;
    case 'tree':
    case 'green areas':
    case 'green_areas':
    case 'garden': return <TreePine key={index} {...props} />;
    case 'coffee': return <Coffee key={index} {...props} />;
    case 'coworking':
    case 'business_center': return <Briefcase key={index} {...props} />;
    case 'roof garden':
    case 'roof_garden':
    case 'private_roof_garden':
    case 'terrace':
    case 'balcony': return <Flower2 key={index} {...props} />;
    case 'clubhouse':
    case 'event_hall':
    case 'multi_purpose_room': return <Home key={index} {...props} />;
    default: return <CheckCircle2 key={index} {...props} />;
  }
};

export default function Dashboard({ data, onNavigate }: { data: MarketData, onNavigate: (view: string) => void }) {
  const [selectedZona, setSelectedZona] = useState(ZONA_TODAS);
  const [maxPrice, setMaxPrice] = useState('All');
  const [projectStage, setProjectStage] = useState('Todos');
  // Arranca encendido: por default el estudio no debe estar dominado por
  // anuncios estancados (>180 días). Al apagarlo se avisa en el sello.
  const [hideStagnant, setHideStagnant] = useState(true);

  // Agrupación por llave canónica (colonia+municipio) sobre el dataset
  // completo: alimenta el dropdown y da la llave con la que filtran ranking y
  // métricas. Las filas no confiables (parser o flag del scraper) van al
  // bucket "Otras zonas de {municipio} (ubicación aproximada)".
  const agrupacion = useMemo(() => {
    const a = agruparZonas(data.properties);
    console.info(
      `[zonas] ${a.crudosNoConfiables} de ${a.totalCrudos} ubicaciones crudas no confiables → bucket "Otras zonas (ubicación aproximada)"`,
    );
    return a;
  }, [data.properties]);

  // Opciones del dropdown agrupadas por municipio (el bucket "Otras zonas" al
  // final de cada grupo). Las zonas con n<3 sí se listan individualmente aquí;
  // solo el ranking las colapsa.
  const gruposZona = useMemo(() => {
    const porMunicipio = new Map<string, { municipio: string; zonas: ZonaAgrupada<Property>[]; otras: OtrasZonas<Property> | null }>();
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
      .map((g) => ({ ...g, zonas: [...g.zonas].sort((a, b) => a.colonia.localeCompare(b.colonia)) }))
      .sort((a, b) => total(b) - total(a));
  }, [agrupacion]);

  const gruposCombobox: GrupoZona[] = useMemo(
    () =>
      gruposZona.map((g) => ({
        municipio: g.municipio,
        opciones: [
          ...g.zonas.map((z) => ({ value: z.llave, label: z.colonia, n: z.n })),
          ...(g.otras ? [{ value: g.otras.llave, label: g.otras.etiqueta, n: g.otras.n }] : []),
        ],
      })),
    [gruposZona],
  );

  const filteredData = useMemo(() => {
    return data.properties.filter((p) => {
      const matchesZona = coincideConZona(p, selectedZona);

      let matchesPrice = true;
      if (maxPrice !== 'All') {
        const limit = Number(maxPrice);
        matchesPrice = p.price <= limit;
      }

      const matchesStage = projectStage === 'Todos' || p.status === projectStage;
      const matchesStagnant = hideStagnant ? (p.daysOnMarket === null || p.daysOnMarket <= 180) : true;

      return matchesZona && matchesPrice && matchesStage && matchesStagnant;
    });
  }, [data.properties, selectedZona, maxPrice, projectStage, hideStagnant]);

  // Ranking de zonas por precio/m², encogido hacia el promedio general
  // (mismo método James-Stein que el modelo hedónico) para que colonias con
  // pocos anuncios no aparenten ser mucho más caras o baratas de lo que en
  // realidad se puede afirmar con esa muestra. Solo entran filas con ubicación
  // confiable; las zonas canónicas con n<3 se colapsan en "Otras zonas de
  // {municipio}" (el dropdown sí las lista individualmente).
  const zonaRanking = useMemo(() => {
    const porLlave = new Map<string, { etiqueta: string; municipio: string; values: number[] }>();
    filteredData.forEach((p) => {
      if (p.sqm <= 0) return;
      const z = zonaDeFila(p);
      if (!z.confiable) return;
      let g = porLlave.get(z.llave);
      if (!g) {
        g = {
          etiqueta: z.municipio === 'Aguascalientes' ? z.colonia : `${z.colonia} · ${z.municipio}`,
          municipio: z.municipio,
          values: [],
        };
        porLlave.set(z.llave, g);
      }
      g.values.push(p.price / p.sqm);
    });

    const zonas: { etiqueta: string; values: number[] }[] = [];
    const restos = new Map<string, number[]>();
    for (const g of porLlave.values()) {
      if (g.values.length >= 3) zonas.push(g);
      else restos.set(g.municipio, [...(restos.get(g.municipio) ?? []), ...g.values]);
    }
    for (const [municipio, values] of restos) zonas.push({ etiqueta: etiquetaOtras(municipio), values });

    if (zonas.length === 0) return [];

    const allValues = zonas.flatMap(({ values }) => values);
    const globalMean = allValues.reduce((a, b) => a + b, 0) / allValues.length;

    const rawEffects = zonas.map(({ values }) => {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      return mean - globalMean;
    });

    // Varianza del promedio de cada zona = varianza combinada (pooled) entre
    // zonas / n. Se usa una varianza "prestada" del conjunto en vez de la
    // varianza propia de cada zona porque con n=1 no hay grados de libertad
    // para estimarla, y de tomarla como infinita (la mayoría de zonas aquí
    // tienen n=1) la mediana de varianzas se dispara y encoge TODO a 0.
    const ssWithin = zonas.reduce((s, { values }) => {
      if (values.length < 2) return s;
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      return s + values.reduce((ss, v) => ss + (v - mean) ** 2, 0);
    }, 0);
    const dfWithin = zonas.reduce((s, { values }) => s + Math.max(0, values.length - 1), 0);
    const pooledVar = dfWithin > 0 ? ssWithin / dfWithin : 0;

    const variances = zonas.map(({ values }) => pooledVar / values.length);

    const shrunkEffects = shrinkColoniaEffects(rawEffects, variances);

    return zonas
      .map(({ etiqueta, values }, i) => ({
        etiqueta,
        n: values.length,
        pricePerSqm: globalMean + shrunkEffects[i],
      }))
      .sort((a, b) => b.pricePerSqm - a.pricePerSqm);
  }, [filteredData]);

  const prices = filteredData.map((p) => p.price);
  const pricePerSqmValues = filteredData.filter((p) => p.sqm > 0).map((p) => p.price / p.sqm);
  const totalPrice = prices.reduce((a, b) => a + b, 0);

  // Promedio y mediana como pareja (mismo cantidad por-anuncio) para exponer
  // el sesgo: la media se infla con pocos anuncios muy caros; la mediana no.
  const avgTicketNum = prices.length > 0 ? totalPrice / prices.length : 0;
  const medianTicketNum = median(prices);
  const avgPricePerSqm =
    pricePerSqmValues.length > 0 ? pricePerSqmValues.reduce((a, b) => a + b, 0) / pricePerSqmValues.length : 0;
  const medianPricePerSqm = median(pricePerSqmValues);

  // Sello de frescura. n_total = anuncios que respaldan el estudio (dataset
  // completo, antes de los filtros de la barra). La fecha sale del máximo de
  // importedAt de las filas.
  // TODO: importedAt es "cuándo entró el dato a la app", no la fecha real de
  // scrapeo. El export del scraper debería incluir fecha_scraping por anuncio;
  // mientras tanto, si ninguna fila trae importedAt caemos al timestamp del
  // workset exportado (última sync a este dispositivo).
  const nTotal = data.properties.length;
  const freshnessDate = useMemo(() => {
    const stamps = data.properties.map((p) => p.importedAt).filter((s): s is string => !!s);
    if (stamps.length > 0) return stamps.reduce((a, b) => (a > b ? a : b));
    return loadUpdatedAt();
  }, [data.properties]);

  return (
    <div className="px-8 py-10 space-y-11 flex-1">
      {/* Sello de frescura */}
      <p className="text-xs sm:text-sm text-on-surface-variant">
        Datos: <strong className="font-bold text-on-surface">{new Intl.NumberFormat('es-MX').format(nTotal)}</strong>{' '}
        anuncios activos · Última actualización: {formatDateLong(freshnessDate)} · Cifras en MXN
        {!hideStagnant && (
          <span className="text-amber-600 font-medium"> · (incluye anuncios estancados)</span>
        )}
      </p>

      {/* KPI Section */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-8 print:break-inside-avoid">
        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center min-h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Average Ticket</span>
          <div className="flex items-end gap-4 mt-2">
            <div>
              <h2 className="text-3xl font-headline font-extrabold text-on-surface leading-none">{formatPrice(avgTicketNum)}</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">Promedio</span>
            </div>
            <div>
              <p className="text-xl font-headline font-bold text-on-surface-variant leading-none">{formatPrice(medianTicketNum)}</p>
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">Mediana</span>
            </div>
          </div>
        </div>

        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center min-h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Price per m²</span>
          <div className="flex items-end gap-4 mt-2">
            <div>
              <h2 className="text-3xl font-headline font-extrabold text-on-surface leading-none">{formatPrice(avgPricePerSqm)}</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">Promedio</span>
            </div>
            <div>
              <p className="text-xl font-headline font-bold text-on-surface-variant leading-none">{formatPrice(medianPricePerSqm)}</p>
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">Mediana</span>
            </div>
          </div>
        </div>

        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center min-h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Total Market Value</span>
          <h2 className="text-4xl font-headline font-extrabold text-on-surface mt-2">{totalPrice > 0 ? formatMdp(totalPrice) : '$0'}</h2>
        </div>
      </section>

      {/* Global Filters Bar */}
      <section className="bg-surface-container-lowest p-4 rounded-xl border border-stone-100 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-4 w-full sm:w-auto">
          <div className="flex items-center gap-2">
            <Filter size={16} className="text-stone-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Etapa de Proyecto:</span>
          </div>
          <select 
            value={projectStage}
            onChange={(e) => setProjectStage(e.target.value)}
            className="bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            <option value="Todos">Todos</option>
            <option value="Preventa">Preventa</option>
            <option value="Nuevo">Nuevo</option>
            <option value="Usado">Usado</option>
          </select>
        </div>

        <div className="flex items-center gap-4 w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Zona:</span>
          <ZonaCombobox grupos={gruposCombobox} value={selectedZona} onChange={setSelectedZona} />
        </div>

        <div className="flex items-center gap-4 w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Precio Máximo:</span>
          <select
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            <option value="All">Sin Límite</option>
            <option value="3000000">Hasta $3M</option>
            <option value="5000000">Hasta $5M</option>
            <option value="7000000">Hasta $7M</option>
            <option value="10000000">Hasta $10M</option>
          </select>
        </div>

        <label className="flex items-center gap-3 cursor-pointer group w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Ocultar Estancado (&gt;180 días)</span>
          <div className="relative">
            <input 
              type="checkbox" 
              className="sr-only" 
              checked={hideStagnant}
              onChange={() => setHideStagnant(!hideStagnant)}
            />
            <div className={`block w-10 h-6 rounded-full transition-colors ${hideStagnant ? 'bg-[#00423c]' : 'bg-stone-300'}`}></div>
            <div className={`dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${hideStagnant ? 'transform translate-x-4' : ''}`}></div>
          </div>
        </label>
      </section>

      {/* Zona Price/m² Ranking */}
      {zonaRanking.length > 0 && (
        <section className="space-y-6 print:break-inside-avoid">
          <div>
            <h3 className="font-headline font-bold text-2xl text-on-surface">Precio por m² por Zona</h3>
            <p className="text-on-surface-variant text-sm font-medium mt-1">
              Promedio por zona <strong>encogido</strong> (shrinkage) hacia el promedio general en zonas con pocos
              anuncios, para no sobreinterpretar muestras chicas. Zonas con n&lt;3 se agrupan en “Otras zonas”.
            </p>
          </div>
          <div className="bg-surface-container-lowest rounded-xl p-6 space-y-2.5">
            {zonaRanking.map((z) => (
              <div key={z.etiqueta} className="flex items-center gap-3 text-sm">
                <span className="w-40 shrink-0 truncate font-medium text-on-surface" title={z.etiqueta}>{z.etiqueta}</span>
                <div className="flex-1 h-5 bg-surface-container-high rounded relative overflow-hidden">
                  <div
                    className="h-full bg-primary/70 rounded"
                    style={{ width: `${(z.pricePerSqm / zonaRanking[0].pricePerSqm) * 100}%` }}
                  />
                </div>
                <span className="w-28 text-right font-bold text-on-surface" title="Promedio de precio/m² con encogimiento (shrinkage)">{formatPrice(z.pricePerSqm)}</span>
                <span className="w-12 text-right text-xs text-stone-400" title="Número de anuncios">n={z.n}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Listings Data Table */}
      <section className="space-y-6 print:break-inside-avoid">
        <div className="flex justify-between items-end">
          <div>
            <h3 className="font-headline font-bold text-2xl text-on-surface">Recent Market Additions</h3>
            <p className="text-on-surface-variant text-sm font-medium mt-1">Refined analysis of verified multi-family units in Zona Norte.</p>
          </div>
          <button onClick={() => onNavigate('archive')} className="text-primary font-bold text-sm flex items-center gap-2 hover:opacity-70 transition-opacity">
            View Full Archive
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="bg-surface-container-lowest rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-container-low">
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Project</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Location</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Price</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">m²</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Amenities</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredData.slice(0, 5).map((property) => (
                <tr key={property.id} className="hover:bg-surface-bright transition-colors">
                  <td className="px-6 py-5 font-headline font-bold text-on-surface">{property.project}</td>
                  <td className="px-6 py-5 text-sm font-medium text-stone-500">{property.location}</td>
                  <td className="px-6 py-5 font-headline font-extrabold text-primary">{formatPrice(property.price)}</td>
                  <td className="px-6 py-5 text-sm text-stone-600">{formatSqm(property.sqm)}</td>
                  <td className="px-6 py-5">
                    <div className="flex flex-wrap gap-1.5">
                      {property.amenities.map((amenity: string, idx: number) => (
                        <span key={idx} className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider bg-surface-variant text-on-surface-variant rounded-full whitespace-nowrap">
                          {amenity.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <span className={`px-2 py-1 text-[10px] font-bold rounded uppercase ${statusColor(property.status)}`}>
                      {property.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-4 bg-surface-container-lowest border-t border-stone-100 flex justify-center">
            <button 
              onClick={() => onNavigate('inventory')}
              className="px-6 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-sm rounded-lg transition-colors flex items-center gap-2"
            >
              View Full Inventory
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
