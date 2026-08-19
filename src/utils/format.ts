// Formateo de presentación. Los datos guardan números (ver types.ts);
// estas funciones son la única capa que produce strings para la UI.

import type { PropertyStatus } from '../types';

const mxn0 = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  maximumFractionDigits: 0,
});

export const formatPrice = (n: number): string => mxn0.format(n || 0);

// Conteos con separador de miles: 1234 -> "1,234".
const entero = new Intl.NumberFormat('es-MX');
export const formatEntero = (n: number): string => entero.format(n || 0);

// Cifras grandes en millones de pesos: 2_082_980_000 → "$2,083 MDP".
// El separador de miles lo pone Intl es-MX; nunca notación científica ni "M".
export const formatMdp = (n: number): string => `${mxn0.format(Math.round((n || 0) / 1_000_000))} MDP`;

export const formatSqm = (n: number): string => `${n || 0} m²`;

// Fecha larga para el sello de frescura: "22 de julio de 2026".
export const formatDateLong = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', { day: '2-digit', month: 'long', year: 'numeric' }).format(d);
};

export const formatCompactPrice = (n: number): string =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n || 0);

export const formatShortDate = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', { day: '2-digit', month: 'short', year: '2-digit' }).format(d);
};

// Clase de badge derivada del status; antes se persistía dentro de los datos.
export const statusColor = (status?: PropertyStatus | string): string => {
  switch (status) {
    case 'Preventa':
      return 'bg-purple-100 text-purple-700';
    case 'Nuevo':
      return 'bg-blue-100 text-blue-700';
    case 'Usado':
      return 'bg-orange-100 text-orange-700';
    default:
      return 'bg-primary/10 text-primary';
  }
};
