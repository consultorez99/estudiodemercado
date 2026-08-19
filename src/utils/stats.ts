// Estadística compartida por todas las vistas. Existe para que dos pantallas no
// puedan calcular distinto la misma cifra: `median` estaba redeclarada en el
// Dashboard, Cap Rate, Liquidez, geo.ts y el modelo hedónico — cinco copias del
// mismo cuerpo, con la del export a SIG devolviendo `null` en vez de 0 para
// lista vacía, que es la única diferencia real y aquí queda explícita.

export const mean = (nums: number[]): number =>
  nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Variantes que distinguen "sin datos" de "cero": el GeoJSON debe exportar
// `null`, no un 0 que se leería como un precio real de cero.
export const medianOrNull = (nums: number[]): number | null => (nums.length ? median(nums) : null);
export const meanOrNull = (nums: number[]): number | null => (nums.length ? mean(nums) : null);

// Precio por m². Devuelve null cuando no hay superficie: un 0 arrastraría a la
// baja cualquier promedio y ensuciaría las gráficas con puntos sobre el eje.
export const precioPorM2 = (precio: number, m2: number): number | null =>
  m2 > 0 && precio > 0 ? precio / m2 : null;

// Aplica precioPorM2 a una lista y descarta los que no tienen superficie.
export const preciosPorM2 = <T,>(filas: T[], precio: (f: T) => number, m2: (f: T) => number): number[] =>
  filas.map((f) => precioPorM2(precio(f), m2(f))).filter((v): v is number => v !== null);
