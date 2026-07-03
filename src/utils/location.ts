// Normaliza el texto de ubicación a una "zona" canónica para AGRUPAR (mapa de
// calor, cap rate, liquidez, modelo hedónico). El `location` original de cada
// Property nunca se toca ni se muestra modificado — esto es solo la llave de
// agrupación.
//
// Los datos llegan con verbosidad inconsistente según la fuente: unas veces
// "Colonia, Aguascalientes", otras "Colonia, Municipio, Aguascalientes" (el
// estado y la capital comparten nombre, así que aparece duplicado), y con o
// sin prefijos genéricos como "Fraccionamiento"/"Condominio". Sin normalizar,
// la misma colonia real termina partida en 2-3 zonas distintas.

// Solo prefijos que SIEMPRE son genéricos, nunca parte del nombre propio.
// "Residencial" y "Rancho" sueltos quedan fuera a propósito: son nombres
// reales de desarrollos en Aguascalientes ("Residencial del Valle", "Rancho
// Santa Mónica") y quitarlos los mutilaría. "Rancho o rancheria" sí es
// genérico — es la etiqueta de INEGI para geocodificación sin colonia exacta.
const GENERIC_PREFIX =
  /^(fraccionamiento|fracc\.?|condominio residencial|condominio|rancho o rancheria|privada|barrio|ejido|pueblo|colonia|col\.?)\s+/i;

export function canonicalZone(location: string | null | undefined): string {
  const raw = (location ?? '').trim();
  if (!raw) return '';
  // La colonia real es el primer segmento antes de la coma; esto también
  // colapsa el "Aguascalientes, Aguascalientes" repetido al quedarse solo
  // con lo que precede a la primera coma.
  const firstSegment = raw.split(',')[0].trim();
  return firstSegment.replace(GENERIC_PREFIX, '').trim() || firstSegment;
}
