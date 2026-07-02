// background.js — service worker del puente.
//
// Hace long-poll a localhost:9999/pending; cuando llega una URL, la abre en una
// tab, espera a que renderice (y a que pase el challenge de Cloudflare si lo hay),
// extrae document.documentElement.outerHTML y lo devuelve por POST /response.
//
// Nota sobre Manifest V3: el service worker se apaga tras ~30s inactivo. Por eso
// se usa LONG-POLL (un fetch en vuelo mantiene vivo al worker) + una alarma
// "keepalive" que lo resucita y reinicia el bucle si Chrome lo descartó.

const BRIDGE = "http://localhost:9999";
const PENDING_WAIT_S = 25;          // long-poll: el server retiene hasta 25s
const PAGE_LOAD_TIMEOUT_MS = 28000; // máximo por página antes de reportar timeout
const SETTLE_MS = 1500;             // espera extra tras "complete" para que el JS asiente
const CHALLENGE_RECHECK_MS = 2000;  // reintentos mientras haya pantalla de Cloudflare

let looping = false;

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ── Bucle principal: long-poll a /pending ────────────────────────────────────
async function loop() {
  if (looping) return;
  looping = true;
  try {
    while (true) {
      let job;
      try {
        const r = await fetch(`${BRIDGE}/pending?wait=${PENDING_WAIT_S}`, { cache: "no-store" });
        job = await r.json();
      } catch (e) {
        // El servidor no está corriendo o se cayó: esperar y reintentar.
        await sleep(2000);
        continue;
      }
      if (!job || job.status === "empty" || !job.url) {
        continue; // long-poll venció sin trabajo: volver a pollear de inmediato
      }
      await handleJob(job);
    }
  } finally {
    looping = false;
  }
}

// ── Procesa un job: abre tab -> espera HTML -> responde -> cierra tab ─────────
async function handleJob(job) {
  const { request_id, url } = job;
  let tabId = null;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    const html = await waitForContent(tabId, PAGE_LOAD_TIMEOUT_MS);
    await postResponse(request_id, { html });
  } catch (e) {
    await postResponse(request_id, { error: (e && e.message) ? e.message : "timeout" });
  } finally {
    if (tabId !== null) {
      try { await chrome.tabs.remove(tabId); } catch (_) { /* ya cerrada */ }
    }
  }
}

// ── Espera a que la tab cargue y devuelve el HTML, saltando el interstitial CF ─
async function waitForContent(tabId, timeoutMs) {
  const start = Date.now();
  await waitForComplete(tabId, timeoutMs);
  await sleep(SETTLE_MS);

  let lastHtml = "";
  while (Date.now() - start < timeoutMs) {
    const html = await getHTML(tabId);
    lastHtml = html || lastHtml;
    if (html && !looksLikeChallenge(html) && html.length > 2000) {
      return html; // contenido real listo
    }
    // Pantalla de Cloudflare / página aún resolviendo: esperar y reintentar.
    await sleep(CHALLENGE_RECHECK_MS);
  }
  if (!lastHtml) throw new Error("timeout");
  return lastHtml; // devolver lo que haya al vencer el tiempo
}

function waitForComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      // No rechazamos: puede que "complete" no dispare; seguimos con lo que haya.
      resolve();
    }, timeoutMs);
    function listener(updatedTabId, info) {
      if (updatedTabId === tabId && info.status === "complete") {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
    // Por si ya estaba "complete" antes de registrar el listener.
    chrome.tabs.get(tabId, (t) => {
      if (!chrome.runtime.lastError && t && t.status === "complete" && !done) {
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

async function getHTML(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.documentElement.outerHTML,
    });
    return (results && results[0] && results[0].result) || "";
  } catch (e) {
    return ""; // tab navegando / sin permiso momentáneo: reintentará el bucle
  }
}

function looksLikeChallenge(html) {
  const h = html.toLowerCase();
  return (
    h.includes("just a moment") ||
    h.includes("attention required") ||
    h.includes("cf-browser-verification") ||
    h.includes("challenge-platform") ||
    h.includes("/cdn-cgi/challenge") ||
    h.includes("checking if the site connection is secure")
  );
}

async function postResponse(request_id, payload) {
  try {
    await fetch(`${BRIDGE}/response`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ request_id }, payload)),
    });
  } catch (_) { /* el server reintentará por timeout del lado del scraper */ }
}

// ── Keepalive: resucita el worker y reinicia el bucle si MV3 lo descartó ──────
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("keepalive", { periodInMinutes: 0.25 });
  loop();
});
chrome.runtime.onStartup.addListener(() => loop());
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "keepalive") loop();
});

// Arranca también al (re)evaluar el service worker.
loop();
