import { useMemo } from 'react';
import { AlertTriangle, ArrowRight, Waves, Dumbbell, Car, Sun, Shield, TreePine, Coffee, Briefcase, Flower2, Home, CheckCircle2 } from 'lucide-react';
import { formatPrice, formatMdp, formatDateLong, formatEntero, formatSqm, statusColor } from '../utils/format';
import { shrinkColoniaEffects } from '../utils/hedonic';
import { loadUpdatedAt } from '../store';
import { etiquetaOtras, etiquetaZona, zonaDeFila } from '../utils/normalizarZona';
import { mean, median, preciosPorM2 } from '../utils/stats';
import type { MarketData, Property } from '../types';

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

// `data` ya viene recortado por la barra de filtros de App (misma vista que
// consumen Yield, Cap Rate y Valuación). `dataset` es el estudio completo, que
// se usa solo para el sello de frescura: el sello describe la base que respalda
// el estudio, no el recorte que se esté mirando.
export default function Dashboard({
  data,
  dataset,
  onNavigate,
}: {
  data: MarketData;
  dataset: MarketData;
  onNavigate: (view: string) => void;
}) {

  const filteredData = data.properties;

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
        g = { etiqueta: etiquetaZona(z), municipio: z.municipio, values: [] };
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

    if (zonas.length === 0) return { filas: [], globalMean: 0, sinSenal: false };

    const globalMean = mean(zonas.flatMap(({ values }) => values));
    const rawEffects = zonas.map(({ values }) => mean(values) - globalMean);

    // Varianza del promedio de cada zona = varianza combinada (pooled) entre
    // zonas / n. Se usa una varianza "prestada" del conjunto en vez de la
    // varianza propia de cada zona porque con n=1 no hay grados de libertad
    // para estimarla, y de tomarla como infinita (la mayoría de zonas aquí
    // tienen n=1) la mediana de varianzas se dispara y encoge TODO a 0.
    const ssWithin = zonas.reduce((s, { values }) => {
      if (values.length < 2) return s;
      const m = mean(values);
      return s + values.reduce((ss, v) => ss + (v - m) ** 2, 0);
    }, 0);
    const dfWithin = zonas.reduce((s, { values }) => s + Math.max(0, values.length - 1), 0);
    const pooledVar = dfWithin > 0 ? ssWithin / dfWithin : 0;

    const variances = zonas.map(({ values }) => pooledVar / values.length);

    const shrunkEffects = shrinkColoniaEffects(rawEffects, variances);

    // Cuando la variación observada entre zonas no supera al ruido de muestreo,
    // el encogimiento lleva TODOS los efectos a 0 y el ranking queda plano: 20
    // barras idénticas al promedio general. Es el resultado estadísticamente
    // correcto, pero dibujado como ranking afirma algo falso —que todas las
    // colonias cuestan lo mismo—, así que se detecta y se dice con palabras.
    const sinSenal = zonas.length > 1 && shrunkEffects.every((e) => e === 0);

    const filas = zonas
      .map(({ etiqueta, values }, i) => ({
        etiqueta,
        n: values.length,
        pricePerSqm: globalMean + shrunkEffects[i],
        observado: mean(values), // promedio crudo, sin encoger
      }))
      .sort((a, b) => (sinSenal ? b.observado - a.observado : b.pricePerSqm - a.pricePerSqm));

    return { filas, globalMean, sinSenal };
  }, [filteredData]);

  const prices = filteredData.map((p) => p.price);
  const pricePerSqmValues = preciosPorM2(filteredData, (p) => p.price, (p) => p.sqm);
  const totalPrice = prices.reduce((a, b) => a + b, 0);

  // Promedio y mediana como pareja (mismo cantidad por-anuncio) para exponer
  // el sesgo: la media se infla con pocos anuncios muy caros; la mediana no.
  const avgTicketNum = mean(prices);
  const medianTicketNum = median(prices);
  const avgPricePerSqm = mean(pricePerSqmValues);
  const medianPricePerSqm = median(pricePerSqmValues);

  // Sello de frescura. n_total = anuncios que respaldan el estudio (dataset
  // completo, antes de los filtros de la barra).
  //
  // La fecha se toma, en este orden: la última vez que el scraper confirmó que
  // el anuncio sigue publicado (`ultimaVezVisto`, que es el dato correcto — "a
  // esta fecha el inventario estaba vivo"), luego cuándo entró el dato a la app
  // (`importedAt`), y como último recurso el timestamp de la última sync. Los
  // dos últimos solo dicen cuándo lo copiamos, no cuándo se verificó, así que
  // el sello aclara cuál está mostrando.
  // Descripción de la cobertura, DERIVADA del dato. Antes esta sección afirmaba
  // "análisis refinado de unidades multifamiliares verificadas en Zona Norte":
  // ninguna de las tres cosas era cierta —el inventario son casi todas casas,
  // cubre seis municipios y nada está verificado— y salía impresa en el informe
  // que ve el cliente. Un subtítulo generado no puede envejecer ni mentir.
  const cobertura = useMemo(() => {
    const zonas = new Set<string>();
    const municipios = new Set<string>();
    for (const p of filteredData) {
      const z = zonaDeFila(p);
      if (z.llave) zonas.add(z.llave);
      if (z.municipio) municipios.add(z.municipio);
    }
    return { nZonas: zonas.size, nMunicipios: municipios.size };
  }, [filteredData]);

  const nTotal = dataset.properties.length;
  const frescura = useMemo(() => {
    const maximo = (fechas: (string | null)[]): string | null =>
      fechas.filter((f): f is string => !!f).reduce<string | null>((a, b) => (a === null || b > a ? b : a), null);

    const verificado = maximo(dataset.properties.map((p) => p.ultimaVezVisto));
    if (verificado) return { fecha: verificado, verificado: true };

    const importado = maximo(dataset.properties.map((p) => p.importedAt));
    return { fecha: importado ?? loadUpdatedAt(), verificado: false };
  }, [dataset.properties]);

  return (
    <div className="px-8 py-10 space-y-11 flex-1">
      {/* Sello de frescura */}
      <p className="text-xs sm:text-sm text-on-surface-variant">
        Datos: <strong className="font-bold text-on-surface">{formatEntero(nTotal)}</strong>{' '}
        anuncios{frescura.verificado ? ' activos' : ''} ·{' '}
        {frescura.verificado ? 'Verificados el' : 'Importados el'} {formatDateLong(frescura.fecha)} · Cifras en MXN
      </p>

      {/* KPI Section */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-8 print:break-inside-avoid">
        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center min-h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Ticket promedio</span>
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
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Precio por m²</span>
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
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Valor total del inventario</span>
          <h2 className="text-4xl font-headline font-extrabold text-on-surface mt-2">{totalPrice > 0 ? formatMdp(totalPrice) : '$0'}</h2>
        </div>
      </section>

      {/* Zona Price/m² Ranking */}
      {zonaRanking.filas.length > 0 && (
        <section className="space-y-6 print:break-inside-avoid">
          <div>
            <h3 className="font-headline font-bold text-2xl text-on-surface">Precio por m² por Zona</h3>
            <p className="text-on-surface-variant text-sm font-medium mt-1">
              {zonaRanking.sinSenal ? (
                <>
                  Promedios <strong>observados</strong> por zona. Con esta muestra las diferencias entre colonias{' '}
                  <strong>no se distinguen del ruido</strong>, así que no constituyen un ranking.
                </>
              ) : (
                <>
                  Promedio por zona <strong>encogido</strong> (shrinkage) hacia el promedio general en zonas con pocos
                  anuncios, para no sobreinterpretar muestras chicas. Zonas con n&lt;3 se agrupan en “Otras zonas”.
                </>
              )}
            </p>
          </div>

          {zonaRanking.sinSenal && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
              <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
              <p className="text-sm text-amber-800">
                La variación de precio/m² <em>dentro</em> de cada colonia es mayor que la variación{' '}
                <em>entre</em> colonias, así que con {filteredData.length} anuncios no se puede afirmar que una zona
                sea más cara que otra. El promedio general es{' '}
                <strong>{formatPrice(zonaRanking.globalMean)}/m²</strong>. Abajo van los promedios observados como
                referencia — no los interpretes como ranking hasta tener más anuncios por colonia.
              </p>
            </div>
          )}

          <div className="bg-surface-container-lowest rounded-xl p-6 space-y-2.5">
            {zonaRanking.filas.map((z) => {
              const valor = zonaRanking.sinSenal ? z.observado : z.pricePerSqm;
              const tope = zonaRanking.sinSenal
                ? zonaRanking.filas[0].observado
                : zonaRanking.filas[0].pricePerSqm;
              return (
                <div key={z.etiqueta} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 truncate font-medium text-on-surface" title={z.etiqueta}>{z.etiqueta}</span>
                  <div className="flex-1 h-5 bg-surface-container-high rounded relative overflow-hidden">
                    <div
                      className={`h-full rounded ${zonaRanking.sinSenal ? 'bg-stone-300' : 'bg-primary/70'}`}
                      style={{ width: `${tope > 0 ? (valor / tope) * 100 : 0}%` }}
                    />
                  </div>
                  <span
                    className={`w-28 text-right font-bold ${zonaRanking.sinSenal ? 'text-on-surface-variant' : 'text-on-surface'}`}
                    title={zonaRanking.sinSenal ? 'Promedio observado (sin encoger)' : 'Promedio de precio/m² con encogimiento (shrinkage)'}
                  >
                    {formatPrice(valor)}
                  </span>
                  <span className="w-12 text-right text-xs text-stone-400" title="Número de anuncios">n={z.n}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Listings Data Table */}
      <section className="space-y-6 print:break-inside-avoid">
        <div className="flex justify-between items-end">
          <div>
            <h3 className="font-headline font-bold text-2xl text-on-surface">Muestra del inventario</h3>
            <p className="text-on-surface-variant text-sm font-medium mt-1">
              {filteredData.length === 0 ? (
                'Sin anuncios en el recorte activo.'
              ) : (
                <>
                  {filteredData.length <= 5 ? 'Los ' : 'Los primeros 5 de '}
                  {formatEntero(filteredData.length)} anuncios del recorte · {cobertura.nZonas}{' '}
                  {cobertura.nZonas === 1 ? 'colonia' : 'colonias'} en {cobertura.nMunicipios}{' '}
                  {cobertura.nMunicipios === 1 ? 'municipio' : 'municipios'}
                </>
              )}
            </p>
          </div>
          <button onClick={() => onNavigate('archive')} className="text-primary font-bold text-sm flex items-center gap-2 hover:opacity-70 transition-opacity">
            Ver el archivo
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="bg-surface-container-lowest rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-container-low">
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Proyecto</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Ubicación</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Precio</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">m²</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Amenidades</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Etapa</th>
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
              Ver todo el inventario
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
