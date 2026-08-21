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

// Media recortada: descarta los extremos y promedia el resto.
//
// Es el término medio entre media y mediana cuando ninguna de las dos sirve.
// La media la arrastra un solo dato corrupto (un precio mal capturado que se
// corrige de $450k a $4.5M multiplica por diez). La mediana es inmune a eso,
// pero para un índice de precios es peor: reporta exactamente 0 siempre que
// menos de la mitad de los anuncios se mueva, y en datos reales la mayoría no
// cambia de precio en un mes dado — el índice quedaría plano para siempre
// aunque el mercado se estuviera moviendo.
//
// Con menos de 5 valores no se recorta (no quedaría nada que promediar) y se
// cae a la mediana, que ahí es la opción prudente.
export function mediaRecortada(nums: number[], fraccion = 0.1): number {
  if (nums.length === 0) return 0;
  if (nums.length < 5) return median(nums);
  const orden = [...nums].sort((a, b) => a - b);
  const k = Math.max(1, Math.floor(orden.length * fraccion));
  const centro = orden.slice(k, orden.length - k);
  return centro.length ? mean(centro) : median(nums);
}

// Precio por m². Devuelve null cuando no hay superficie: un 0 arrastraría a la
// baja cualquier promedio y ensuciaría las gráficas con puntos sobre el eje.
export const precioPorM2 = (precio: number, m2: number): number | null =>
  m2 > 0 && precio > 0 ? precio / m2 : null;

// Aplica precioPorM2 a una lista y descarta los que no tienen superficie.
export const preciosPorM2 = <T,>(filas: T[], precio: (f: T) => number, m2: (f: T) => number): number[] =>
  filas.map((f) => precioPorM2(precio(f), m2(f))).filter((v): v is number => v !== null);
