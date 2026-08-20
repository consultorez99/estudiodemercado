// Segmentación con cortes que el usuario controla.
//
// Los cortes estaban clavados en el código y envejecieron: sobre datos reales
// los de precio/m² dejaban el 66 % del inventario en un solo cubo. Derivarlos
// de los terciles habría dado 33/33/33 por construcción, o sea conteos que ya
// no dicen nada del mercado (ver utils/segmentos.ts). Editables con un default
// sacado del dataset conserva las dos cosas: el corte no envejece y el conteo
// sigue significando algo.

import { AlertTriangle, RotateCcw } from 'lucide-react';
import { segmentoDominante, type Corte, type Segmento } from '../utils/segmentos';

interface Props {
  titulo: string;
  segmentos: Segmento[];
  corte: Corte | null;
  onCambio: (c: Corte) => void;
  onRestaurar: () => void;
  paso: number;
  personalizado: boolean;
}

export default function SegmentacionEditable({
  titulo,
  segmentos,
  corte,
  onCambio,
  onRestaurar,
  paso,
  personalizado,
}: Props) {
  if (!corte || segmentos.length === 0) return null;

  const dominante = segmentoDominante(segmentos);
  const inputCls =
    'w-32 bg-surface-container-lowest border border-stone-200 rounded-lg px-3 py-1.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-[#00423c]/50';

  // El corte alto nunca puede quedar por debajo del bajo: dejaría el segmento
  // de en medio vacío y los otros dos solapados.
  const cambiar = (cual: 'bajo' | 'alto', valor: number) => {
    if (!Number.isFinite(valor) || valor <= 0) return;
    const next = { ...corte, [cual]: valor };
    if (next.alto <= next.bajo) {
      if (cual === 'bajo') next.alto = next.bajo + paso;
      else next.bajo = Math.max(paso, next.alto - paso);
    }
    onCambio(next);
  };

  return (
    <div className="mb-6 print:break-inside-avoid">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-4">
        <h3 className="font-headline font-bold text-lg text-on-surface">{titulo}</h3>
        <div className="flex items-end gap-3 print:hidden">
          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wider mb-1">Corte bajo</label>
            <input
              type="number"
              step={paso}
              className={inputCls}
              value={corte.bajo}
              onChange={(e) => cambiar('bajo', Number(e.target.value))}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wider mb-1">Corte alto</label>
            <input
              type="number"
              step={paso}
              className={inputCls}
              value={corte.alto}
              onChange={(e) => cambiar('alto', Number(e.target.value))}
            />
          </div>
          {personalizado && (
            <button
              onClick={onRestaurar}
              className="flex items-center gap-1 text-xs font-bold text-primary hover:opacity-70 transition-opacity pb-2"
              title="Volver a los cortes sugeridos por el propio inventario"
            >
              <RotateCcw size={13} /> Sugeridos
            </button>
          )}
        </div>
      </div>

      {/* Sin esta nota, un reparto de tercios se lee como un hallazgo del
          mercado cuando en realidad es una consecuencia aritmética del corte. */}
      {!personalizado && (
        <p className="text-xs text-stone-400 mb-3 -mt-1">
          Cortes sugeridos por el propio inventario (terciles), así que el reparto en tres partes parejas es
          consecuencia del corte, no un hallazgo. Muévelos al rango que te interese comparar y los conteos empiezan a
          decir algo.
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {segmentos.map((s) => (
          <div key={s.etiqueta} className="bg-white p-6 rounded-2xl shadow-sm border border-stone-100">
            <p className="text-sm font-bold text-stone-500 uppercase tracking-wider mb-2">{s.etiqueta}</p>
            <p className="text-xs text-stone-400 mb-2">{s.rango}</p>
            <p className="text-4xl font-headline font-extrabold text-[#00423c]">
              {s.n}
              <span className="text-lg font-medium text-stone-400 ml-2">{(s.pct * 100).toFixed(0)}%</span>
            </p>
          </div>
        ))}
      </div>

      {/* Un corte que no separa nada es peor que no tenerlo: hay que decirlo. */}
      {dominante && (
        <p className="flex items-start gap-2 text-xs text-amber-700 mt-3">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>
            El {(dominante.pct * 100).toFixed(0)} % del inventario cae en “{dominante.etiqueta}”: con estos cortes la
            segmentación casi no separa. Ajústalos al rango que te interese comparar
            {personalizado ? '' : ', o toma los sugeridos como punto de partida'}.
          </span>
        </p>
      )}
    </div>
  );
}
