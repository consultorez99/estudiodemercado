import { useState, useEffect, useCallback } from 'react';
import { Sparkles, AlertCircle, AlertTriangle, CheckCircle2, Database, Loader2, DownloadCloud, RefreshCw, KeyRound } from 'lucide-react';
import { loadMarketData, saveMarketData, MARKET_KEY, RENTAL_KEY, migrateProperty } from '../store';
import { apiFetch, API_TOKEN_KEY } from '../api';
import type { MarketData, Property } from '../types';

export default function AiMarketImporter({ onUpdateData }: { onUpdateData: (newData: MarketData) => void }) {
  const [inputText, setInputText] = useState('');
  const [apiToken, setApiToken] = useState(() => localStorage.getItem(API_TOKEN_KEY) || '');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [inboxCount, setInboxCount] = useState(0);
  const [progress, setProgress] = useState(0);
  const [processedChunks, setProcessedChunks] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  // Los lotes que fallan se guardan para poder reintentarlos: antes solo se
  // registraban en consola y el usuario recibía un "listo" que ocultaba la
  // muestra perdida.
  const [failedChunks, setFailedChunks] = useState<string[]>([]);
  const [warning, setWarning] = useState('');
  // Inventario del scraper (Supabase). `null` = todavía no se sabe si está
  // configurado; false = no lo está y la sección se oculta en vez de ofrecer un
  // botón que siempre fallaría.
  const [inventario, setInventario] = useState<{ nVenta: number; nRenta: number; ultima: string | null } | null>(null);
  const [inventarioDisponible, setInventarioDisponible] = useState<boolean | null>(null);
  const [cargandoInventario, setCargandoInventario] = useState(false);

  // Map a canonical raw listing (server shape: numeric price, `area`) to the
  // app's Property schema. Numbers stay numbers; the UI formats on render.
  const toProperty = (item: any): Property =>
    migrateProperty({ ...item, sqm: item.area ?? item.sqm, project: item.project || 'Private Listing' });

  // Dedupe + merge a batch of properties into a localStorage store.
  const mergeIntoStore = (storageKey: string, rows: Property[]): { added: number; dupes: number; data: MarketData } => {
    const existing = loadMarketData(storageKey)?.properties ?? [];

    // URL is the strong identity key. The fallback includes project+location so
    // two distinct units with the same area+price (common in towers) survive.
    const fingerprint = (p: Property) =>
      p.url ? `url:${p.url}` : `${p.project}|${p.location}|${p.sqm}|${p.price}`;
    const seen = new Set(existing.map(fingerprint));

    let dupes = 0;
    const unique = rows.filter((p) => {
      const fp = fingerprint(p);
      if (seen.has(fp)) {
        dupes++;
        return false;
      }
      seen.add(fp);
      return true;
    });

    const startId = existing.length > 0 ? Math.max(...existing.map((p) => p.id || 0)) : 0;
    const importedAt = new Date().toISOString();
    const withIds = unique.map((p, idx) => ({ ...p, id: startId + idx + 1, importedAt: p.importedAt ?? importedAt }));
    const data = { properties: [...existing, ...withIds] };
    saveMarketData(data, storageKey);
    return { added: withIds.length, dupes, data };
  };

  // Split sale vs rent so rent comps never pollute the sale analytics; each
  // lands in its own store. Only the sale store drives the main views.
  const persistRawData = useCallback(
    (allRawData: any[]): { addedVenta: number; addedRenta: number; dupes: number } => {
      const rows = allRawData.map(toProperty);
      const venta = rows.filter((p) => p.operation !== 'renta');
      const renta = rows.filter((p) => p.operation === 'renta');

      const v = mergeIntoStore(MARKET_KEY, venta);
      const r = mergeIntoStore(RENTAL_KEY, renta);

      if (v.added > 0) onUpdateData(v.data);
      window.dispatchEvent(new Event('rental_data_updated'));
      return { addedVenta: v.added, addedRenta: r.added, dupes: v.dupes + r.dupes };
    },
    [onUpdateData],
  );

  const handleTokenChange = (value: string) => {
    setApiToken(value);
    if (value.trim()) localStorage.setItem(API_TOKEN_KEY, value.trim());
    else localStorage.removeItem(API_TOKEN_KEY);
  };

  const refreshInbox = useCallback(async () => {
    try {
      const res = await apiFetch('/api/inbox');
      if (!res.ok) return;
      const { properties } = await res.json();
      setInboxCount(Array.isArray(properties) ? properties.length : 0);
    } catch {
      // backend not running — ignore
    }
  }, []);

  // Consulta el inventario del scraper. Se llama al montar (para saber si la
  // sección aplica) y al pulsar "Cargar": la misma petición sirve para ambas,
  // así que el conteo que ve el usuario es el que realmente se va a importar.
  const consultarInventario = useCallback(async () => {
    const res = await apiFetch('/api/inventario');
    if (res.status === 503) {
      setInventarioDisponible(false);
      return null;
    }
    if (!res.ok) throw new Error('No se pudo leer el inventario del servidor.');
    const body = await res.json();
    setInventarioDisponible(true);
    setInventario({
      nVenta: body?.meta?.n_venta ?? 0,
      nRenta: body?.meta?.n_renta ?? 0,
      ultima: body?.meta?.ultima_captura ?? null,
    });
    return body as { venta: any[]; renta: any[]; meta: { truncado: boolean } };
  }, []);

  useEffect(() => {
    refreshInbox();
    consultarInventario().catch(() => setInventarioDisponible(false));
  }, [refreshInbox, consultarInventario]);

  const handleCargarInventario = async () => {
    setError('');
    setSuccess('');
    setWarning('');
    setCargandoInventario(true);
    try {
      const body = await consultarInventario();
      if (!body) throw new Error('El inventario de Supabase no está configurado en el servidor.');
      const filas = [...(body.venta ?? []), ...(body.renta ?? [])];
      if (filas.length === 0) {
        setSuccess('El inventario del scraper está vacío: no hay anuncios activos en Supabase.');
        return;
      }
      const { addedVenta, addedRenta, dupes } = persistRawData(filas);
      setSuccess(
        `Inventario del scraper cargado: ${addedVenta} de venta` +
          `${addedRenta > 0 ? `, ${addedRenta} de renta` : ''}. ${dupes} ya estaban en la mesa de trabajo.`,
      );
      if (body.meta?.truncado) {
        setWarning('El inventario superó el tope de lectura y llegó incompleto. Avisa para subir el límite.');
      }
    } catch (err: any) {
      setError(err?.message || 'No se pudo cargar el inventario del scraper.');
    } finally {
      setCargandoInventario(false);
    }
  };

  // Procesa una lista de lotes y devuelve las filas obtenidas junto con los
  // lotes que fallaron, para poder reportarlos y reintentarlos.
  const procesarLotes = async (chunks: string[]): Promise<{ rows: any[]; fallidos: string[]; ultimoError: string }> => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const rows: any[] = [];
    const fallidos: string[] = [];
    let ultimoError = '';

    setTotalChunks(chunks.length);
    setProcessedChunks(0);
    setProgress(0);

    for (let i = 0; i < chunks.length; i++) {
      // Pausa de 1s entre lotes para no exceder el límite de 15 RPM de la cuota gratuita.
      if (i > 0) await sleep(1000);

      try {
        const response = await apiFetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: chunks[i] }),
        });

        if (!response.ok) {
          const errorBody = await response.json().catch(() => ({}));
          throw new Error(errorBody.error || `El servidor respondió ${response.status}`);
        }

        const { properties: chunkData } = await response.json();
        if (Array.isArray(chunkData)) rows.push(...chunkData);
      } catch (chunkErr: any) {
        console.error(`Error procesando el lote ${i + 1}:`, chunkErr);
        fallidos.push(chunks[i]);
        ultimoError = chunkErr?.message || 'Error desconocido';
      }

      setProcessedChunks(i + 1);
      setProgress(Math.round(((i + 1) / chunks.length) * 100));
    }

    return { rows, fallidos, ultimoError };
  };

  const guardarResultado = (
    rows: any[],
    fallidos: string[],
    total: number,
    ultimoError: string,
  ) => {
    setFailedChunks(fallidos);

    if (rows.length === 0) {
      setError(
        fallidos.length === total
          ? `Ningún lote se pudo procesar (${total} de ${total} fallaron). Último error: ${ultimoError}`
          : 'No se pudo extraer ninguna propiedad válida de los datos proporcionados.',
      );
      return;
    }

    const { addedVenta, addedRenta, dupes } = persistRawData(rows);
    const plural = (n: number, singular: string, plural_: string) => `${n} ${n === 1 ? singular : plural_}`;
    const rentaMsg = addedRenta > 0 ? ` ${addedRenta} de renta.` : '';
    setSuccess(
      `${plural(addedVenta, 'anuncio', 'anuncios')} de venta ${addedVenta === 1 ? 'guardado' : 'guardados'}.` +
        `${rentaMsg} ${plural(dupes, 'duplicado descartado', 'duplicados descartados')}.`,
    );

    // El aviso es lo que faltaba: sin esto el usuario leía "listo" aunque se
    // hubiera perdido un tercio de la muestra.
    if (fallidos.length > 0) {
      setWarning(
        `${fallidos.length} de ${total} lotes ${fallidos.length === 1 ? 'falló' : 'fallaron'} y no se guardaron. ` +
          `Los anuncios que contenían quedaron fuera del estudio. Último error: ${ultimoError}`,
      );
    }
  };

  const handleAnalyze = async () => {
    if (!inputText.trim()) return;

    setError('');
    setSuccess('');
    setWarning('');
    setFailedChunks([]);
    setIsProcessing(true);

    try {
      const lines = inputText.split('\n');
      const chunkSize = 30;
      const chunks: string[] = [];
      for (let i = 0; i < lines.length; i += chunkSize) {
        const chunkText = lines.slice(i, i + chunkSize).join('\n').trim();
        if (chunkText) chunks.push(chunkText);
      }

      const { rows, fallidos, ultimoError } = await procesarLotes(chunks);
      guardarResultado(rows, fallidos, chunks.length, ultimoError);
      if (rows.length > 0 && fallidos.length === 0) setInputText('');
    } catch (err: any) {
      console.error('Error procesando datos:', err);
      setError(err?.message || 'Error al procesar los datos con la IA.');
    } finally {
      setIsProcessing(false);
      setProgress(0);
      setProcessedChunks(0);
      setTotalChunks(0);
    }
  };

  const handleRetryFailed = async () => {
    if (failedChunks.length === 0) return;
    const pendientes = failedChunks;
    setError('');
    setSuccess('');
    setWarning('');
    setIsProcessing(true);
    try {
      const { rows, fallidos, ultimoError } = await procesarLotes(pendientes);
      guardarResultado(rows, fallidos, pendientes.length, ultimoError);
    } catch (err: any) {
      setError(err?.message || 'Error al reintentar los lotes.');
    } finally {
      setIsProcessing(false);
      setProgress(0);
      setProcessedChunks(0);
      setTotalChunks(0);
    }
  };

  const handleImportCaptures = async () => {
    setError('');
    setSuccess('');
    setIsImporting(true);
    try {
      const res = await apiFetch('/api/inbox');
      if (res.status === 401) throw new Error('Token de API inválido o ausente. Configúralo abajo.');
      if (!res.ok) throw new Error('No se pudo leer el inbox del servidor.');
      const { properties } = await res.json();

      if (!Array.isArray(properties) || properties.length === 0) {
        setSuccess('No hay capturas pendientes en el inbox.');
        setInboxCount(0);
        return;
      }

      const { addedVenta, addedRenta, dupes } = persistRawData(properties);
      await apiFetch('/api/inbox', { method: 'DELETE' });
      setInboxCount(0);
      const rentaMsg = addedRenta > 0 ? ` ${addedRenta} de renta.` : '';
      setSuccess(`Capturas importadas: ${addedVenta} de venta.${rentaMsg} ${dupes} duplicados descartados.`);
    } catch (err: any) {
      console.error('Error importando capturas:', err);
      setError(err?.message || 'Error al importar las capturas del navegador.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="px-8 py-10 space-y-8 flex-1">
      <div>
        <h1 className="text-4xl font-headline font-extrabold text-on-surface tracking-tight">AI Market Importer</h1>
        <p className="text-on-surface-variant mt-2 max-w-2xl">
          Pega el texto crudo de los anuncios o importa las capturas hechas con la extensión del navegador. La IA
          extrae y estructura los datos automáticamente.
        </p>
      </div>

      {/* Inventario del scraper (Supabase). Solo se muestra si está configurado:
          es la vía desatendida y debe ir antes que la captura manual. */}
      {inventarioDisponible && (
        <div className="bg-surface-container-lowest p-6 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Database size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-on-surface">Inventario del scraper</p>
              <p className="text-xs text-on-surface-variant">
                {inventario
                  ? `${inventario.nVenta} de venta · ${inventario.nRenta} de renta activos` +
                    (inventario.ultima
                      ? ` · verificados el ${new Date(inventario.ultima).toLocaleDateString('es-MX')}`
                      : '')
                  : 'Consultando…'}
              </p>
            </div>
          </div>
          <button
            onClick={handleCargarInventario}
            disabled={cargandoInventario}
            className="flex items-center gap-2 bg-primary text-on-primary px-5 py-2.5 rounded-full font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {cargandoInventario ? <Loader2 size={18} className="animate-spin" /> : <Database size={18} />}
            Cargar inventario
          </button>
        </div>
      )}

      {/* Browser capture inbox */}
      <div className="bg-surface-container-lowest p-6 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <DownloadCloud size={20} />
          </div>
          <div>
            <p className="text-sm font-bold text-on-surface">Capturas del navegador</p>
            <p className="text-xs text-on-surface-variant">
              {inboxCount > 0
                ? `${inboxCount} anuncio${inboxCount === 1 ? '' : 's'} en el inbox listos para importar.`
                : 'Sin capturas pendientes. Usa la extensión en el portal y haz clic en "Capturar".'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={refreshInbox}
            disabled={isImporting}
            className="p-2.5 rounded-full text-on-surface-variant hover:bg-surface-variant transition-colors disabled:opacity-50"
            title="Refrescar inbox"
          >
            <RefreshCw size={18} />
          </button>
          <button
            onClick={handleImportCaptures}
            disabled={isImporting || inboxCount === 0}
            className="flex items-center gap-2 bg-primary text-on-primary px-5 py-2.5 rounded-full font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isImporting ? <Loader2 size={18} className="animate-spin" /> : <DownloadCloud size={18} />}
            Importar capturas{inboxCount > 0 ? ` (${inboxCount})` : ''}
          </button>
        </div>
      </div>

      <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col space-y-4">
        <label className="text-sm font-bold uppercase tracking-widest text-on-surface-variant/60">
          Texto Crudo de Anuncios
        </label>
        <textarea
          className="w-full h-96 p-4 bg-surface rounded-lg border border-outline-variant focus:border-primary focus:ring-1 focus:ring-primary outline-none font-body text-sm resize-none text-on-surface"
          placeholder="Ej: Se vende hermoso departamento en Arroyo El Molino, 140m2, cuenta con área de lavado y estacionamiento techado. Precio: $4,700,000 MXN..."
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          disabled={isProcessing}
        />

        {error && (
          <div className="flex items-center gap-2 text-error bg-error/10 p-4 rounded-lg">
            <AlertCircle size={20} />
            <span className="text-sm font-medium">{error}</span>
          </div>
        )}

        {success && (
          <div className="flex items-center gap-2 text-primary bg-primary/10 p-4 rounded-lg">
            <CheckCircle2 size={20} />
            <span className="text-sm font-medium">{success}</span>
          </div>
        )}

        {warning && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-amber-800 bg-amber-50 border border-amber-200 p-4 rounded-lg">
            <AlertTriangle size={20} className="shrink-0" />
            <span className="text-sm font-medium flex-1">{warning}</span>
            {failedChunks.length > 0 && (
              <button
                onClick={handleRetryFailed}
                disabled={isProcessing}
                className="flex items-center gap-2 bg-amber-600 text-white px-4 py-2 rounded-full font-bold text-sm hover:bg-amber-700 transition-colors disabled:opacity-50 shrink-0"
              >
                <RefreshCw size={16} />
                Reintentar {failedChunks.length} {failedChunks.length === 1 ? 'lote' : 'lotes'}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-4">
          <div className="flex items-center gap-2 flex-1 max-w-sm">
            <KeyRound size={16} className="text-on-surface-variant shrink-0" />
            <input
              type="password"
              value={apiToken}
              onChange={(e) => handleTokenChange(e.target.value)}
              placeholder="Token de API (si el servidor lo exige)"
              className="w-full px-3 py-2 bg-surface rounded-lg border border-outline-variant focus:border-primary focus:ring-1 focus:ring-primary outline-none text-xs text-on-surface"
              autoComplete="off"
            />
          </div>
          <button
            onClick={handleAnalyze}
            disabled={!inputText.trim() || isProcessing}
            className="flex items-center gap-2 bg-primary text-on-primary px-6 py-3 rounded-full font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isProcessing ? (
              <>
                <Loader2 size={20} className="animate-spin" />
                {totalChunks > 0 ? `Procesando lote ${processedChunks} de ${totalChunks} (${progress}%)` : 'Procesando...'}
              </>
            ) : (
              <>
                <Sparkles size={20} />
                Analizar Mercado con IA
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
