// Formateo de presentación. Los datos guardan números (ver types.ts);
// estas funciones son la única capa que produce strings para la UI.

import type { PropertyStatus } from '../types';

const mxn0 = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  maximumFractionDigits: 0,
});

export const formatPrice = (n: number): string => mxn0.format(n || 0);

export const formatSqm = (n: number): string => `${n || 0} m²`;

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
