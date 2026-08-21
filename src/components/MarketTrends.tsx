import { useState, useEffect, useMemo } from 'react';
import { 
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip 
} from 'recharts';
import { TrendingUp, AlertCircle } from 'lucide-react';
import { loadHistory, migrateMarketData } from '../store';
import { apiFetch } from '../api';
import { formatPrice as formatCurrency } from '../utils/format';
import { indiceAnunciosRepetidos, MIN_EMPAREJADOS } from '../utils/indice';
import { indiceDesdeHistorial, type ObservacionPrecio } from '../utils/precios';
import type { SavedStudy } from '../types';

export default function MarketTrends() {
  const [history, setHistory] = useState<SavedStudy[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch('/api/studies');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        setHistory(
          (Array.isArray(body.studies) ? body.studies : []).map((s: any) => ({
            ...s,
            data: migrateMarketData(s?.data),
          })),
        );
      } catch {
        // Sin servidor (p. ej. build estático), usa la copia local si existe.
        setHistory(loadHistory());
      }
    })();
  }, []);

  // Historial de precios de Supabase. Cuando existe, la serie sale de ahí:
  // es continua y no depende de que el usuario recuerde archivar un estudio en
  // cada corrida. Los estudios archivados quedan como respaldo.
  const [historial, setHistorial] = useState<ObservacionPrecio[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch('/api/precios');
        if (!res.ok) return; // 503 = Supabase sin configurar; se usa el respaldo
        const body = await res.json();
        if (Array.isArray(body?.observaciones)) setHistorial(body.observaciones);
      } catch {
        // Sin servidor, la vista sigue con los estudios archivados.
      }
    })();
  }, []);

  const serieHistorial = useMemo(() => indiceDesdeHistorial(historial), [historial]);
  // Hace falta al menos un tramo con muestra emparejada para que la serie
  // continua diga algo; si no, se cae a los estudios archivados.
  const usaHistorial = serieHistorial.filter((p) => p.cambioPeriodo !== null).length > 0;

  // Índice de anuncios repetidos: solo compara los anuncios presentes en ambos
  // periodos, así el número mide mercado y no cambio de muestra (ver
  // utils/indice.ts). Se conserva el promedio simple para poder contrastarlos.
  const indice = useMemo(() => indiceAnunciosRepetidos(history), [history]);

  const chartData = useMemo(() => {
    if (usaHistorial) {
      return serieHistorial.map((p) => ({
        name: p.periodo,
        date: new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
          new Date(`${p.periodo}-01T00:00:00Z`),
        ),
        indice: Math.round(p.indice * 10) / 10,
        promedioM2: 0,
        nEmparejados: p.nEmparejados,
        nTotal: p.nEmparejados,
        cambio: p.cambioPeriodo,
      }));
    }
    return indice.puntos.map((p) => ({
      name: p.etiqueta,
      date: new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric' }).format(new Date(p.fecha)),
      indice: Math.round(p.indice * 10) / 10,
      promedioM2: Math.round(p.promedioM2),
      nEmparejados: p.nEmparejados,
      nTotal: p.nTotal,
      cambio: p.cambioPeriodo,
    }));
  }, [usaHistorial, serieHistorial, indice]);

  const apreciacionHistorial =
    serieHistorial.length >= 2
      ? serieHistorial[serieHistorial.length - 1].indice / serieHistorial[0].indice - 1
      : null;

  const appreciationRate = usaHistorial
    ? apreciacionHistorial === null
      ? null
      : apreciacionHistorial * 100
    : indice.apreciacion === null
      ? null
      : indice.apreciacion * 100;
  const ingenua = indice.apreciacionIngenua === null ? null : indice.apreciacionIngenua * 100;
  // Cuánto del "crecimiento" que reportaba el cálculo anterior era en realidad
  // cambio de composición de la muestra.
  const brecha =
    !usaHistorial && appreciationRate !== null && ingenua !== null ? ingenua - appreciationRate : null;

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-white p-4 border border-stone-200 shadow-xl rounded-xl">
          <p className="font-bold text-stone-800 mb-1">{data.name}</p>
          <p className="text-xs text-stone-500 mb-3">{data.date}</p>
          <p className="font-bold text-[#00423c] text-lg mb-1">Índice {data.indice}</p>
          <p className="text-xs text-stone-500">
            {data.nEmparejados > 0
              ? `${data.nEmparejados} anuncios comparables con el periodo anterior`
              : 'Primer periodo (base 100)'}
            {data.cambio !== null && data.cambio !== undefined && (
              <> · {data.cambio >= 0 ? '+' : ''}{(data.cambio * 100).toFixed(1)}% típico</>
            )}
          </p>
          <p className="text-xs text-stone-400 mt-2">
            Promedio simple: {formatCurrency(data.promedioM2)}/m² sobre {data.nTotal} anuncios
          </p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="flex-1 p-8 bg-surface overflow-y-auto">
      <div className="mb-8">
        <h2 className="font-headline font-bold text-3xl text-on-surface flex items-center gap-3">
          <TrendingUp className="text-[#00423c]" size={32} />
          Tendencias de mercado
        </h2>
        <p className="text-on-surface-variant mt-2">
          {usaHistorial
            ? 'Plusvalía medida sobre el historial de precios del scraper, comparando cada anuncio consigo mismo entre meses.'
            : 'Plusvalía medida sobre los estudios archivados, comparando los mismos anuncios entre periodos.'}
        </p>
      </div>

      {chartData.length < 2 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 flex flex-col items-center justify-center text-center">
          <AlertCircle className="text-amber-500 mb-4" size={48} />
          <h3 className="text-xl font-bold text-amber-800 mb-2">Datos insuficientes</h3>
          <p className="text-amber-700 max-w-md">
            Aún no hay con qué medir plusvalía. La serie se llena sola conforme el scraper registre cambios de precio
            en Supabase; mientras tanto, se puede alimentar archivando al menos 2 estudios en el Archivo.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* KPI Card */}
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-stone-500 uppercase tracking-wider mb-1">
                Plusvalía (anuncios repetidos)
              </p>
              <p className="text-xs text-stone-400">
                De {chartData[0].date} a {chartData[chartData.length - 1].date} · solo anuncios presentes en ambos
                periodos ·{' '}
                {usaHistorial ? 'historial de precios del scraper' : 'estudios archivados'}
              </p>
            </div>
            <div className={`px-6 py-3 rounded-xl flex items-center gap-3 ${appreciationRate !== null && appreciationRate >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
              <TrendingUp size={24} className={appreciationRate !== null && appreciationRate < 0 ? 'rotate-180 transform' : ''} />
              <span className="text-3xl font-headline font-extrabold">
                {appreciationRate !== null && appreciationRate > 0 ? '+' : ''}{appreciationRate?.toFixed(1)}%
              </span>
            </div>
          </div>

          {/* El contraste es el argumento: si difieren mucho, la diferencia era
              cambio de muestra que el cálculo anterior reportaba como mercado. */}
          {brecha !== null && Math.abs(brecha) >= 1 && (
            <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 flex items-start gap-3 text-sm text-stone-600">
              <AlertCircle size={18} className="text-stone-400 shrink-0 mt-0.5" />
              <p>
                Comparar el precio/m² promedio de los dos estudios habría dado{' '}
                <strong className={ingenua! >= 0 ? 'text-stone-800' : 'text-red-600'}>
                  {ingenua! > 0 ? '+' : ''}{ingenua!.toFixed(1)}%
                </strong>
                . La diferencia de {Math.abs(brecha).toFixed(1)} puntos no es mercado: es que los dos estudios no
                contienen los mismos anuncios (distintas colonias, tipologías o tamaños de muestra).
              </p>
            </div>
          )}

          {indice.tramosSinMuestra > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-sm text-amber-800">
              <AlertCircle size={18} className="shrink-0 mt-0.5" />
              <p>
                En {indice.tramosSinMuestra} tramo{indice.tramosSinMuestra === 1 ? '' : 's'} no hubo suficientes
                anuncios repetidos (mínimo {MIN_EMPAREJADOS}), así que el índice se mantuvo plano ahí en vez de
                inventar un movimiento con dos anuncios.
              </p>
            </div>
          )}

          {/* Chart */}
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100">
            <h3 className="font-headline font-bold text-lg text-on-surface mb-1">Índice de precios (base 100)</h3>
            <p className="text-xs text-stone-400 mb-6">
              {usaHistorial
                ? 'Encadena la variación típica de los anuncios que siguen publicados, mes a mes, desde el historial de precios. No depende de archivar estudios.'
                : 'Encadena la variación típica de los anuncios que siguen publicados entre un estudio y el siguiente.'}
            </p>
            <div className="h-[400px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 20, right: 30, left: 20, bottom: 20 }}>
                  <defs>
                    <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#00423c" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="#00423c" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f5f5f4" />
                  <XAxis 
                    dataKey="date" 
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 12 }}
                    dy={10}
                  />
                  <YAxis 
                    domain={['auto', 'auto']}
                    tickFormatter={(val) => String(val)}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 12 }}
                    dx={-10}
                  />
                  <RechartsTooltip content={<CustomTooltip />} />
                  <Area 
                    type="monotone" 
                    dataKey="indice" 
                    stroke="#00423c" 
                    strokeWidth={3}
                    fillOpacity={1} 
                    fill="url(#colorPrice)" 
                    activeDot={{ r: 8, fill: '#FFD700', stroke: '#00423c', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
