import { useState, useEffect, useMemo } from 'react';
import { Percent, AlertCircle, TrendingUp } from 'lucide-react';
import { loadMarketData, RENTAL_KEY } from '../store';
import type { MarketData, Property } from '../types';
import { capRatePorZona, MIN_COMPS } from '../utils/caprate';
import { formatPrice } from '../utils/format';

const DEFAULTS = { expenseRatio: '25', vacancy: '5' };

export default function CapRateEstimator({ data }: { data: MarketData }) {
  const [rentalData, setRentalData] = useState<Property[]>([]);
  const [assumptions, setAssumptions] = useState(DEFAULTS);

  const loadRental = () => {
    setRentalData(loadMarketData(RENTAL_KEY)?.properties ?? []);
  };

  useEffect(() => {
    loadRental();
    const saved = localStorage.getItem('caprate_assumptions');
    if (saved) {
      try {
        setAssumptions({ ...DEFAULTS, ...JSON.parse(saved) });
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('rental_data_updated', loadRental);
    return () => window.removeEventListener('rental_data_updated', loadRental);
  }, []);

  const update = (key: keyof typeof DEFAULTS, value: string) => {
    setAssumptions((prev) => {
      const next = { ...prev, [key]: value };
      localStorage.setItem('caprate_assumptions', JSON.stringify(next));
      return next;
    });
  };

  const expenseRatio = (Number(assumptions.expenseRatio) || 0) / 100;
  const vacancy = (Number(assumptions.vacancy) || 0) / 100;
  const noiFactor = Math.max(0, (1 - vacancy) * (1 - expenseRatio));

  // El cálculo vive en utils/caprate.ts: estratifica por tramo de superficie
  // antes de cruzar venta contra renta, y encoge las zonas de muestra chica.
  //
  // La venta llega recortada por la barra de filtros; la renta NO se filtra:
  // "precio máximo" y "etapa de proyecto" describen inventario en venta y no
  // tienen lectura sobre una renta mensual. El cruce por zona hace el resto.
  const { filas, capRateMercado, zonasSinTramoComun } = useMemo(
    () => capRatePorZona(data?.properties || [], rentalData, noiFactor),
    [data, rentalData, noiFactor],
  );

  const hasRental = rentalData.length > 0;

  const inputCls = 'w-full bg-surface-container-lowest border border-stone-200 rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-[#00423c]/50';

  return (
    <div className="flex-1 p-8 bg-surface overflow-y-auto">
      <div className="mb-8">
        <h2 className="font-headline font-bold text-3xl text-on-surface flex items-center gap-3">
          <Percent className="text-[#00423c]" size={30} /> Renta y cap rate
        </h2>
        <p className="text-on-surface-variant mt-2">Rendimiento por zona, cruzando venta y renta del mismo tipo de producto.</p>
      </div>

      {/* Assumptions */}
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end">
          <div>
            <label className="block text-xs font-bold text-stone-500 uppercase tracking-wider mb-2">Gastos operativos (% renta)</label>
            <input type="number" className={inputCls} value={assumptions.expenseRatio} onChange={(e) => update('expenseRatio', e.target.value)} />
            <p className="text-[11px] text-stone-400 mt-1">Predial, mantenimiento, administración, seguro</p>
          </div>
          <div>
            <label className="block text-xs font-bold text-stone-500 uppercase tracking-wider mb-2">Vacancia (%)</label>
            <input type="number" className={inputCls} value={assumptions.vacancy} onChange={(e) => update('vacancy', e.target.value)} />
            <p className="text-[11px] text-stone-400 mt-1">Meses sin rentar al año</p>
          </div>
          <div className="p-4 rounded-xl bg-[#00423c]/5 border border-[#00423c]/10">
            <p className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-1">Cap rate neto de mercado (mediana)</p>
            <p className="text-3xl font-headline font-extrabold text-[#00423c]">{filas.length > 0 ? `${(capRateMercado * 100).toFixed(1)}%` : '—'}</p>
          </div>
        </div>
      </div>

      {!hasRental ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 flex flex-col items-center text-center">
          <AlertCircle className="text-amber-500 mb-4" size={48} />
          <h3 className="text-xl font-bold text-amber-800 mb-2">Faltan comparables de renta</h3>
          <p className="text-amber-700 max-w-lg">
            Navega la sección de <b>renta</b> del portal (p. ej. "casas/departamentos en renta") y captura con la extensión.
            Se guardan en un almacén aparte y aquí se cruzan con tus precios de venta para calcular el cap rate por zona.
          </p>
        </div>
      ) : filas.length === 0 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 text-center text-amber-700">
          Tienes {rentalData.length} comparables de renta, pero no hay nada comparable que cruzar.
          {zonasSinTramoComun.length > 0 ? (
            <>
              {' '}En {zonasSinTramoComun.join(', ')} hay venta y renta, pero de tamaños distintos (p. ej. se venden
              casas grandes y se rentan departamentos chicos), y cruzarlos daría un rendimiento que solo refleja la
              diferencia de tamaño.
            </>
          ) : (
            ' Captura venta y renta de las mismas colonias.'
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl shadow-sm border border-stone-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-stone-100">
                  {['Zona', 'Venta $/m²', 'Renta $/m²·mes', 'Yield bruto', 'Cap rate neto', 'Años de renta (neta)', 'Tipologías cruzadas'].map((h) => (
                    <th key={h} className="py-4 px-6 text-xs font-bold uppercase tracking-widest text-stone-400">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filas.map((r) => {
                  // Se encogió de forma apreciable: hay que poder ver el crudo.
                  const encogida = Math.abs(r.capRateNeto - r.capRateNetoCrudo) / Math.max(r.capRateNetoCrudo, 1e-9) > 0.05;
                  return (
                    <tr key={r.llave} className="hover:bg-stone-50/50">
                      <td className="py-4 px-6 font-bold text-on-surface">
                        {r.zona}
                        <span className="block text-[10px] font-medium text-stone-400">
                          venta n={r.nVenta} · renta n={r.nRenta}
                          {r.muestraChica && <span className="text-amber-600"> · muestra chica</span>}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-sm text-stone-600">{formatPrice(r.ventaM2)}</td>
                      <td className="py-4 px-6 text-sm text-stone-600">{formatPrice(r.rentaM2)}</td>
                      <td className="py-4 px-6 text-sm font-semibold text-stone-700">{(r.yieldBruto * 100).toFixed(1)}%</td>
                      <td className="py-4 px-6">
                        <span className={`inline-flex items-center gap-1 font-headline font-extrabold ${r.capRateNeto >= 0.06 ? 'text-green-600' : r.capRateNeto >= 0.045 ? 'text-[#00423c]' : 'text-red-600'}`}>
                          {r.capRateNeto >= 0.06 && <TrendingUp size={15} />}
                          {(r.capRateNeto * 100).toFixed(1)}%
                        </span>
                        {encogida && (
                          <span
                            className="block text-[10px] text-stone-400"
                            title="El dato crudo no se sostiene con esta muestra, así que se atrae hacia el cap rate de mercado"
                          >
                            crudo {(r.capRateNetoCrudo * 100).toFixed(1)}%
                          </span>
                        )}
                      </td>
                      <td className="py-4 px-6 text-sm text-stone-600">{r.aniosRenta.toFixed(0)} años</td>
                      <td className="py-4 px-6 text-xs text-stone-500">
                        {r.celdas.map((c) => (
                          <span key={c.tramo} className="block whitespace-nowrap">
                            {c.tramo} <span className="text-stone-400">({c.nVenta}v/{c.nRenta}r)</span>
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {zonasSinTramoComun.length > 0 && (
            <div className="px-6 py-3 bg-amber-50/60 border-t border-amber-200 text-xs text-amber-800 flex items-start gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>
                Fuera de la tabla: en {zonasSinTramoComun.join(', ')} hay venta y renta, pero de tamaños distintos —
                lo que se vende y lo que se renta no son el mismo producto, así que cruzarlos daría un rendimiento que
                solo refleja la diferencia de tamaño. Captura renta del mismo rango de superficie para que aparezcan.
              </span>
            </div>
          )}
          <div className="p-4 bg-stone-50 border-t border-stone-100 text-xs text-stone-400">
            Cap rate neto = (renta anual × {(noiFactor * 100).toFixed(0)}% tras vacancia y gastos) ÷ precio de venta. Los años de renta se
            cuentan sobre esa renta neta (1 ÷ cap rate neto), no sobre la bruta. Verde ≥ 6% · rojo &lt; 4.5%.
            <span className="block mt-2">
              Venta y renta se cruzan <b>dentro del mismo tramo de superficie</b>: comparar la renta de un departamento
              chico contra el precio de una casa grande mide tamaño, no rentabilidad. Las zonas con menos de {MIN_COMPS}{' '}
              comparables por lado se marcan y, cuando hay suficientes zonas para estimarlo, se atraen hacia el cap rate
              de mercado en vez de presentarse como hallazgos.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
