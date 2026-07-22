import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { sinAcentos, ZONA_TODAS } from '../utils/normalizarZona';

// Combobox de zona con búsqueda insensible a acentos/mayúsculas ("jesus"
// encuentra "Jesús María"), opciones agrupadas por municipio con su n, y
// navegación por teclado (flechas + Enter + Escape). Hecho a mano a propósito:
// el repo no carga ninguna librería de UI y un select con búsqueda no la
// justifica.

export interface OpcionZona {
  value: string;
  label: string;
  n?: number;
}

export interface GrupoZona {
  municipio: string;
  opciones: OpcionZona[];
}

interface Props {
  grupos: GrupoZona[];
  value: string;
  onChange: (value: string) => void;
}

interface OpcionPlana extends OpcionZona {
  municipio: string | null; // null = la opción "Todas las zonas"
}

const norm = (s: string): string => sinAcentos(s).toLowerCase();

export default function ZonaCombobox({ grupos, value, onChange }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [resaltada, setResaltada] = useState(0);
  const raizRef = useRef<HTMLDivElement>(null);
  const botonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  // Lista plana (con "Todas las zonas" siempre al frente) para que el índice
  // resaltado navegue con flechas sin tropezar con los headers de municipio.
  const opciones: OpcionPlana[] = useMemo(() => {
    const q = norm(busqueda.trim());
    const planas: OpcionPlana[] = [{ value: ZONA_TODAS, label: 'Todas las zonas', municipio: null }];
    for (const g of grupos) {
      const municipioCoincide = q !== '' && norm(g.municipio).includes(q);
      for (const o of g.opciones) {
        if (q === '' || municipioCoincide || norm(o.label).includes(q)) {
          planas.push({ ...o, municipio: g.municipio });
        }
      }
    }
    return planas;
  }, [grupos, busqueda]);

  const etiquetaActual = useMemo(() => {
    for (const g of grupos) {
      const o = g.opciones.find((op) => op.value === value);
      if (o) return o.label;
    }
    return 'Todas las zonas';
  }, [grupos, value]);

  const abrir = () => {
    setBusqueda('');
    const idx = opciones.findIndex((o) => o.value === value);
    setResaltada(idx >= 0 ? idx : 0);
    setAbierto(true);
  };

  const cerrar = (devolverFoco = false) => {
    setAbierto(false);
    if (devolverFoco) botonRef.current?.focus();
  };

  const seleccionar = (opcion: OpcionPlana | undefined) => {
    if (!opcion) return;
    onChange(opcion.value);
    cerrar(true);
  };

  useEffect(() => {
    if (abierto) inputRef.current?.focus();
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    const onFuera = (e: MouseEvent | TouchEvent) => {
      if (!raizRef.current?.contains(e.target as Node)) cerrar();
    };
    document.addEventListener('mousedown', onFuera);
    document.addEventListener('touchstart', onFuera);
    return () => {
      document.removeEventListener('mousedown', onFuera);
      document.removeEventListener('touchstart', onFuera);
    };
  }, [abierto]);

  useEffect(() => {
    listaRef.current
      ?.querySelector(`[data-idx="${resaltada}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [resaltada, abierto]);

  // La búsqueda cambia la lista: el resaltado no debe apuntar fuera de rango.
  useEffect(() => {
    setResaltada((r) => Math.min(r, Math.max(0, opciones.length - 1)));
  }, [opciones.length]);

  const onTeclas = (e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setResaltada((r) => Math.min(r + 1, opciones.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setResaltada((r) => Math.max(r - 1, 0));
        break;
      case 'Enter':
        e.preventDefault();
        seleccionar(opciones[resaltada]);
        break;
      case 'Escape':
        e.preventDefault();
        cerrar(true);
        break;
      case 'Tab':
        cerrar();
        break;
    }
  };

  return (
    <div ref={raizRef} className="relative w-full sm:w-64">
      <button
        ref={botonRef}
        type="button"
        role="combobox"
        aria-expanded={abierto}
        aria-haspopup="listbox"
        aria-controls="zona-combobox-lista"
        onClick={() => (abierto ? cerrar() : abrir())}
        onKeyDown={(e) => {
          if (!abierto && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            abrir();
          }
        }}
        className="w-full flex items-center justify-between gap-2 bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
      >
        <span className="truncate text-left">{etiquetaActual}</span>
        <ChevronDown size={16} className={`shrink-0 text-stone-400 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>

      {abierto && (
        <div className="absolute z-40 mt-1 w-full sm:w-80 max-w-[90vw] bg-surface border border-stone-200 rounded-lg shadow-lg overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-stone-100">
            <Search size={14} className="shrink-0 text-stone-400" />
            <input
              ref={inputRef}
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setResaltada(0);
              }}
              onKeyDown={onTeclas}
              placeholder="Buscar zona o municipio…"
              aria-controls="zona-combobox-lista"
              aria-activedescendant={opciones[resaltada] ? `zona-opcion-${resaltada}` : undefined}
              className="w-full bg-transparent text-sm text-on-surface placeholder:text-stone-400 focus:outline-none"
            />
          </div>
          <ul id="zona-combobox-lista" role="listbox" ref={listaRef} className="max-h-72 overflow-y-auto py-1">
            {opciones.length === 0 && (
              <li className="px-3 py-2 text-sm text-stone-400">Sin resultados para “{busqueda}”</li>
            )}
            {opciones.map((o, idx) => (
              <Fragment key={o.value}>
                {o.municipio !== null && o.municipio !== opciones[idx - 1]?.municipio && (
                  <li aria-hidden="true" className="px-3 pt-2 pb-1 text-[10px] font-black uppercase tracking-widest text-stone-400">
                    {o.municipio}
                  </li>
                )}
                <li
                  id={`zona-opcion-${idx}`}
                  data-idx={idx}
                  role="option"
                  aria-selected={o.value === value}
                  onMouseEnter={() => setResaltada(idx)}
                  onClick={() => seleccionar(o)}
                  className={`flex items-center justify-between gap-2 px-3 py-2 text-sm cursor-pointer ${
                    idx === resaltada ? 'bg-primary/10 text-primary' : 'text-on-surface'
                  }`}
                >
                  <span className="truncate">{o.label}</span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {o.n !== undefined && <span className="text-xs text-stone-400">({o.n})</span>}
                    {o.value === value && <Check size={14} className="text-primary" />}
                  </span>
                </li>
              </Fragment>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
