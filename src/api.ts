// fetch con el token de API compartido (si el servidor define API_TOKEN).
// El token se configura una vez en AI Importer y se guarda en localStorage.

export const API_TOKEN_KEY = 'api_token';

export const apiFetch = (url: string, init: RequestInit = {}): Promise<Response> => {
  const token = localStorage.getItem(API_TOKEN_KEY) || '';
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token) headers['X-Api-Token'] = token;
  return fetch(url, { ...init, headers });
};
