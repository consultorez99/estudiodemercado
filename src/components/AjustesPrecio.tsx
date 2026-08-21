// Panel de ajustes de precio. Vive junto a Liquidez porque responde la otra
// mitad de la misma pregunta: no solo cuánto tarda en venderse el inventario,
// sino cuánto tiene que ceder el vendedor para moverlo.
//
// Se alimenta de /api/precios, que lee la tabla `precio_historico`. Si Supabase
// no está configurado o todavía no hay historial acumulado, el panel se oculta
// en vez de mostrar ceros: no haber medido no es lo mismo que medir cero.

import { useEffect, useState } from 'react';
import { TrendingDown, AlertCircle } from 'lucide-react';
import { apiFetch } from '../api';
import { resumenAjustes, type ObservacionPrecio, type ResumenAjustes } from '../utils/precios';
import { formatEntero } from '../utils/format';
import type { Property } from '../types';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export default function AjustesPrecio({ properties }: { properties: Property[] }) {
  const [resumen, setResumen] = useState<ResumenAjustes | null>(null);
  const [disponible, setDisponible] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const res = await apiFetch('/api/precios');
        if (res.status === 503) {
          if (!cancelado) setDisponible(false);
          return;
        }
        if (!res.ok) throw new Error('sin historial');
        const body = await res.json();
        const observaciones: ObservacionPrecio[] = Array.isArray(body?.observaciones) ? body.observaciones : [];

        // Se acota el historial a los anuncios del recorte activo, para que el
        // panel hable del mismo universo que el resto de las vistas. Si el
        // inventario no trae hash (capturas manuales), no hay con qué cruzar y
        // se usa el historial completo.
        const hashes = new Set(properties.map((p) => p.hashDedupe).filter((h): h is string => !!h));
        const acotado = hashes.size > 0 ? observaciones.filter((o) => hashes.has(o.hash)) : observaciones;

        if (!cancelado) {
          setResumen(resumenAjustes(acotado));
          setDisponible(true);
        }
      } catch {
        if (!cancelado) setDisponible(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [properties]);

  if (disponible === false || !resumen) return null;

  // Sin ningún ajuste registrado todavía el panel no aporta: el historial
  // necesita al menos dos corridas con un cambio de precio en medio.
  if (resumen.nConAjuste === 0) {
    return (
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100 mb-8 print:break-inside-avoid">
        <h3 className="font-headline font-bold text-lg text-on-surface mb-1 flex items-center gap-2">
          <TrendingDown size={20} className="text-[#00423c]" /> Ajustes de precio
        </h3>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 mt-4 flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span>
            Ningún anuncio del recorte ha cambiado de precio todavía
            {resumen.nAnuncios > 0 && <> ({formatEntero(resumen.nAnuncios)} con historial)</>}. Se llena solo conforme
            el scraper vuelva a ver los mismos anuncios con otro precio.
          </span>
        </div>
      </div>
    );
  }

  const cambio = resumen.cambioMedianoEntreAjustados ?? 0;
  const esBajada = cambio < 0;

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100 mb-8 print:break-inside-avoid">
      <h3 className="font-headline font-bold text-lg text-on-surface mb-1 flex items-center gap-2">
        <TrendingDown size={20} className="text-[#00423c]" /> Ajustes de precio
      </h3>
      <p className="text-sm text-stone-500 mb-5">
        Cuánto cede quien cede. En México no hay registro público de precios de cierre, así que el ajuste sobre el
        precio de lista es lo más cerca que se puede estar del descuento real de negociación.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
        <div className="p-4 rounded-xl bg-[#00423c]/5 border border-[#00423c]/10">
          <p className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-1">Ha ajustado precio</p>
          <p className="text-2xl font-headline font-extrabold text-[#00423c]">
            {pct(resumen.pctConAjuste)}{' '}
            <span className="text-base font-medium text-stone-400">
              ({resumen.nConAjuste} de {formatEntero(resumen.nAnuncios)})
            </span>
          </p>
        </div>
        <div className={`p-4 rounded-xl border ${esBajada ? 'bg-red-50 border-red-200' : 'bg-[#00423c]/5 border-[#00423c]/10'}`}>
          <p className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-1">Cambio mediano</p>
          <p className={`text-2xl font-headline font-extrabold ${esBajada ? 'text-red-600' : 'text-[#00423c]'}`}>
            {cambio > 0 ? '+' : ''}
            {pct(cambio)}
          </p>
          <p className="text-[11px] text-stone-400 mt-0.5">solo entre los que ajustaron</p>
        </div>
        <div className="p-4 rounded-xl bg-[#00423c]/5 border border-[#00423c]/10">
          <p className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-1">Descuento mediano</p>
          <p className="text-2xl font-headline font-extrabold text-[#00423c]">
            {resumen.descuentoMedianoEntreBajadas !== null ? pct(resumen.descuentoMedianoEntreBajadas) : '—'}
          </p>
          <p className="text-[11px] text-stone-400 mt-0.5">
            {resumen.bajaron} bajaron · {resumen.subieron} subieron
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#00423c]/5 border border-[#00423c]/10">
          <p className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-1">Aguante antes de ceder</p>
          <p className="text-2xl font-headline font-extrabold text-[#00423c]">
            {resumen.diasHastaPrimerAjuste ?? '—'} <span className="text-base font-medium text-stone-400">días</span>
          </p>
          <p className="text-[11px] text-stone-400 mt-0.5">hasta el primer ajuste</p>
        </div>
      </div>

      <p className="text-xs text-stone-400 leading-snug">
        Mide precios de <strong>lista</strong> de anuncios que siguen publicados. Los que se vendieron desaparecen del
        inventario y los que bajan tienden a quedarse más tiempo, así que la muestra sobre-representa lo que no se ha
        vendido: el descuento medido es un piso, no el de negociación completo.
      </p>
    </div>
  );
}
