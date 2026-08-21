import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { parseModelJson, normalizeListing, type RawListing } from './parse.ts';
import { createStudiesStore, toStudyRecord } from './studies.ts';
import { createWorksetStore, toWorksetRecord, WORKSET_KEYS, type WorksetKey } from './workset.ts';
import { createInboxStore } from './inbox.ts';
import { createIngestRouter, ingestWarnings } from './ingest.ts';
import { createInventarioRouter } from './inventario.ts';
import { createPreciosRouter } from './precios.ts';

// Local dev: load .env.local (AI Studio convention) then .env.
// In production (Cloud Run / AI Studio) the var is injected into process.env directly.
dotenv.config({ path: ['.env.local', '.env'] });

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API_KEY = process.env.GEMINI_API_KEY;
// Token compartido para proteger /api en producción. Si no está definido
// (dev local), la API queda abierta. Se configura igual que GEMINI_API_KEY:
//   firebase apphosting:secrets:set API_TOKEN
const API_TOKEN = process.env.API_TOKEN;
// Cambiable sin tocar código (p. ej. si el modelo se depreca o falla la cuota):
// variable de entorno GEMINI_MODEL en Render/App Hosting.
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

// Tope de caracteres del texto crudo que manda la extensión (debe coincidir
// con extension/content.js). 40k caracteres ~10k tokens: cabe de sobra en la
// ventana de 1M tokens de Gemini y alcanza para una página de resultados
// completa en vez de solo la primera tarjeta.
const RAW_TEXT_CHAR_LIMIT = 40000;

// Con responseSchema Gemini garantiza JSON válido con esta forma exacta;
// parseModelJson queda solo como red de seguridad.
const RESPONSE_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      project: { type: 'STRING' },
      location: { type: 'STRING' },
      price: { type: 'INTEGER' },
      area: { type: 'INTEGER' },
      lotSqm: { type: 'INTEGER', nullable: true },
      bedrooms: { type: 'INTEGER', nullable: true },
      bathrooms: { type: 'NUMBER', nullable: true },
      parking: { type: 'INTEGER', nullable: true },
      postalCode: { type: 'STRING', nullable: true },
      amenities: { type: 'ARRAY', items: { type: 'STRING' } },
      status: { type: 'STRING', enum: ['Preventa', 'Nuevo', 'Usado'] },
      daysOnMarket: { type: 'INTEGER', nullable: true },
    },
    required: ['project', 'location', 'price', 'area'],
  },
} as const;

const SYSTEM_PROMPT =
  'Eres un analista de datos. Lees el texto crudo de una página de un portal inmobiliario en ' +
  'Aguascalientes: normalmente contiene VARIOS anuncios de propiedad distintos entremezclados con ' +
  'menús, filtros, publicidad y otro texto de la página que debes ignorar. Identifica CADA anuncio ' +
  'de propiedad individual que encuentres (uno por cada tarjeta o publicación) y devuelve ' +
  'estrictamente un arreglo JSON con TODOS ellos — nunca devuelvas solo el primero. Extrae por ' +
  'anuncio: "project" (nombre), "location" (texto), ' +
  '"price" (número entero en MXN), "area" (número entero, m² CONSTRUIDOS), "lotSqm" (número entero, ' +
  'm² de LOTE o TERRENO — distinto del área construida, o null si el texto no separa ambos), ' +
  '"bedrooms" (número entero de recámaras, o null), "bathrooms" (número de baños, admite medios como 2.5, o null), ' +
  '"parking" (número entero de cajones de estacionamiento, o null), "postalCode" (código postal ' +
  'de 5 dígitos si aparece, o null), "amenities" (arreglo de strings), "status" (Clasifica ' +
  'estrictamente como "Preventa", "Nuevo" o "Usado"), "daysOnMarket" (número entero de días en el ' +
  'mercado inferido por la fecha de publicación, o null si no hay dato). Usa null cuando el dato ' +
  'no esté en el texto; nunca lo inventes. Tu respuesta debe ser ÚNICAMENTE el código JSON válido.';

// Error de Gemini con el detalle real, para que llegue al cliente y los logs.
class GeminiError extends Error {
  constructor(public status: number, public detail: string) {
    super('GEMINI_API_ERROR');
  }
}

// Extrae el mensaje humano del cuerpo de error de la API de Google.
function geminiErrorDetail(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body);
    const msg = parsed?.error?.message;
    if (typeof msg === 'string' && msg) return `${status}: ${msg.slice(0, 300)}`;
  } catch {
    /* cuerpo no-JSON */
  }
  return `${status}: ${body.slice(0, 300)}`;
}

// Call Gemini on a batch of raw text and return canonical listings.
async function analyzeText(text: string): Promise<RawListing[]> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      // La key va en header (no en la URL): no queda en logs de acceso ni URLs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          // Una página de resultados puede traer 20-30 anuncios; a ~150-250
          // tokens de JSON por anuncio, 8192 se quedaba corto y Gemini
          // truncaba la respuesta a la mitad de la lista.
          maxOutputTokens: 32768,
        },
      }),
    },
  );

  if (!response.ok) {
    const details = await response.text();
    console.error(`Gemini API error (${MODEL}):`, details);
    throw new GeminiError(response.status, geminiErrorDetail(response.status, details));
  }

  const data: any = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '[]';
  return parseModelJson(rawText)
    .map(normalizeListing)
    .filter((x): x is RawListing => x !== null);
}

// --- Inbox -------------------------------------------------------------------
// Captures from the browser extension land here until the SPA pulls them.
// Firestore en producción (studies/worksets ya migrados); archivo en dev.

const DATA_DIR = path.resolve(__dirname, '../data');
const inbox = createInboxStore(DATA_DIR);
console.log(`Inbox: backend "${inbox.backend}"`);

// --- App -------------------------------------------------------------------

const app = express();
app.use(express.json({ limit: '4mb' }));

// Allow Chrome extensions and the SPA to call the API from any origin.
// When API_TOKEN is set, every /api request must traer el header X-Api-Token.
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Token');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (API_TOKEN && req.get('X-Api-Token') !== API_TOKEN) {
    return res.status(401).json({ error: 'Token de API inválido o ausente. Configúralo en la app y la extensión.' });
  }
  next();
});

// Analyze a single batch of raw listing text and return structured rows.
// The Gemini key lives only here — it is never sent to the browser.
app.post('/api/analyze', async (req, res) => {
  if (!API_KEY) {
    return res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en el servidor.' });
  }
  const { text } = req.body ?? {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'Falta el texto a analizar.' });
  }
  try {
    const properties = await analyzeText(text);
    return res.json({ properties });
  } catch (err) {
    if (err instanceof GeminiError) {
      return res.status(502).json({ error: `Gemini (${MODEL}) — ${err.detail}` });
    }
    console.error('Error procesando el lote:', err);
    return res.status(500).json({ error: 'Error procesando el lote con la IA.' });
  }
});

// Ingest captures from the browser extension. Accepts pre-structured listings
// (JSON-LD, no Gemini cost) and/or raw page text (routed through Gemini).
app.post('/api/ingest', async (req, res) => {
  const { structured, rawText, operation } = req.body ?? {};
  const op: 'venta' | 'renta' = operation === 'renta' ? 'renta' : 'venta';
  const collected: RawListing[] = [];

  if (Array.isArray(structured)) {
    for (const item of structured) {
      const norm = normalizeListing(item);
      if (norm) collected.push(norm);
    }
  }

  if (typeof rawText === 'string' && rawText.trim()) {
    if (!API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en el servidor.' });
    }
    try {
      // Gemini doesn't infer sale vs rent; tag with the page-level operation.
      const fromText = await analyzeText(rawText.slice(0, RAW_TEXT_CHAR_LIMIT));
      fromText.forEach((r) => (r.operation = op));
      collected.push(...fromText);
    } catch (err) {
      if (err instanceof GeminiError) {
        return res.status(502).json({ error: `Gemini (${MODEL}) — ${err.detail}` });
      }
      console.error('Error analizando rawText:', err);
      return res.status(500).json({ error: 'Error procesando el texto capturado.' });
    }
  }

  if (collected.length === 0) {
    return res.status(422).json({ error: 'No se encontraron anuncios con precio en la página.' });
  }

  try {
    const inboxSize = await inbox.append(collected);
    return res.json({ added: collected.length, inboxSize });
  } catch (err) {
    console.error('Error guardando en el inbox:', err);
    return res.status(500).json({ error: 'No se pudo guardar la captura en el inbox.' });
  }
});

// SPA pulls accumulated captures and (separately) clears them after merging.
app.get('/api/inbox', async (_req, res) => {
  try {
    res.json({ properties: await inbox.list(), backend: inbox.backend });
  } catch (err) {
    console.error('Error leyendo el inbox:', err);
    res.status(500).json({ error: 'No se pudo leer el inbox.' });
  }
});

app.delete('/api/inbox', async (_req, res) => {
  try {
    await inbox.clear();
    res.json({ ok: true });
  } catch (err) {
    console.error('Error vaciando el inbox:', err);
    res.status(500).json({ error: 'No se pudo vaciar el inbox.' });
  }
});

// --- Estudios (Archive) ------------------------------------------------------
// Persistencia durable de estudios: Firestore en producción, archivo en dev.

const studies = createStudiesStore(DATA_DIR);
console.log(`Estudios: backend "${studies.backend}"`);

app.get('/api/studies', async (_req, res) => {
  try {
    res.json({ studies: await studies.list(), backend: studies.backend });
  } catch (err) {
    console.error('Error listando estudios:', err);
    res.status(500).json({ error: 'No se pudieron leer los estudios.' });
  }
});

app.post('/api/studies', async (req, res) => {
  const study = toStudyRecord(req.body);
  if (!study) {
    return res.status(400).json({ error: 'Falta el nombre o las propiedades del estudio.' });
  }
  try {
    await studies.save(study);
    res.json({ ok: true, id: study.id });
  } catch (err) {
    console.error('Error guardando estudio:', err);
    res.status(500).json({
      error: 'No se pudo guardar el estudio. Si es muy grande (>1 MiB), divídelo en estudios más chicos.',
    });
  }
});

// Migración única: sube en bloque los estudios que vivían en localStorage.
app.post('/api/studies/import', async (req, res) => {
  const incoming = req.body?.studies;
  if (!Array.isArray(incoming)) {
    return res.status(400).json({ error: 'Falta el arreglo de estudios.' });
  }
  try {
    const existing = new Set((await studies.list()).map((s) => s.id));
    let added = 0;
    for (const raw of incoming) {
      const study = toStudyRecord(raw);
      if (!study || existing.has(study.id)) continue;
      await studies.save(study);
      existing.add(study.id);
      added++;
    }
    res.json({ ok: true, added });
  } catch (err) {
    console.error('Error importando estudios:', err);
    res.status(500).json({ error: 'No se pudieron importar los estudios.' });
  }
});

app.delete('/api/studies/:id', async (req, res) => {
  try {
    await studies.remove(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error borrando estudio:', err);
    res.status(500).json({ error: 'No se pudo borrar el estudio.' });
  }
});

// --- Mesa de trabajo activa (workset) ----------------------------------------
// Espejo con timestamp del borrador que vive en localStorage; el cliente
// sincroniza al arrancar (gana el más reciente) y hace push tras cada edición.

const worksets = createWorksetStore(DATA_DIR);

const isWorksetKey = (k: string): k is WorksetKey => (WORKSET_KEYS as readonly string[]).includes(k);

app.get('/api/workset/:key', async (req, res) => {
  const { key } = req.params;
  if (!isWorksetKey(key)) return res.status(400).json({ error: 'Clave de workset inválida.' });
  try {
    const record = await worksets.get(key);
    res.json(record ?? { updatedAt: null, data: null });
  } catch (err) {
    console.error('Error leyendo workset:', err);
    res.status(500).json({ error: 'No se pudo leer la mesa de trabajo.' });
  }
});

app.put('/api/workset/:key', async (req, res) => {
  const { key } = req.params;
  if (!isWorksetKey(key)) return res.status(400).json({ error: 'Clave de workset inválida.' });
  const record = toWorksetRecord(req.body);
  if (!record) return res.status(400).json({ error: 'Falta el arreglo de propiedades.' });
  try {
    await worksets.set(key, record);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error guardando workset:', err);
    res.status(500).json({
      error: 'No se pudo guardar la mesa de trabajo. Si es muy grande (>1 MiB), archívala en estudios.',
    });
  }
});

// --- Inventario (lectura desde Supabase) -------------------------------------
// Va DENTRO del gate de /api (mismo X-Api-Token que el resto de la app).
app.use('/api/inventario', createInventarioRouter());

// Historial de precios: alimenta el descuento sobre precio de lista y el
// índice continuo, sin depender de estudios archivados a mano.
app.use('/api/precios', createPreciosRouter());

// --- Ingest del inventario hacia Supabase (Fase B) ---------------------------
// Contrato versionado que consume el scraper (export_para_app.py). Va FUERA del
// gate X-Api-Token de /api: tiene su propia auth por INGEST_TOKEN (ver ingest.ts).
app.use('/ingest', createIngestRouter());

// In production, serve the built SPA from the same service (Cloud Run model).
const distPath = path.resolve(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
}

const PORT = Number(process.env.PORT) || 3001;
app.listen(PORT, () => {
  console.log(`Archivist AI server escuchando en :${PORT}`);
  if (!API_KEY) {
    console.warn('Advertencia: GEMINI_API_KEY no está definida. /api/analyze y rawText responderán 500.');
  }
  if (!API_TOKEN) {
    console.warn('Advertencia: API_TOKEN no está definido. La API queda abierta (solo recomendable en dev local).');
  }
  for (const w of ingestWarnings()) console.warn('Advertencia:', w);
});
