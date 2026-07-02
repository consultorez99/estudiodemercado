// popup.js — muestra si el servidor del puente responde y si la extensión hace polling.
const BRIDGE = "http://localhost:9999";

async function refresh() {
  const dotServer = document.getElementById("dot-server");
  const txtServer = document.getElementById("txt-server");
  const dotExt = document.getElementById("dot-ext");
  const txtExt = document.getElementById("txt-ext");
  const txtPend = document.getElementById("txt-pend");
  try {
    const r = await fetch(`${BRIDGE}/health`, { cache: "no-store" });
    const h = await r.json();
    dotServer.className = "dot ok";
    txtServer.textContent = "Servidor: conectado";
    dotExt.className = "dot " + (h.extension_conectada ? "ok" : "bad");
    txtExt.textContent = "Extensión: " + (h.extension_conectada ? "haciendo polling" : "sin polling aún");
    txtPend.textContent = "Pendientes: " + (h.pendientes != null ? h.pendientes : "—");
  } catch (e) {
    dotServer.className = "dot bad";
    txtServer.textContent = "Servidor: no responde";
    dotExt.className = "dot";
    txtExt.textContent = "Extensión: —";
    txtPend.textContent = "Pendientes: —";
  }
}

refresh();
setInterval(refresh, 1500);
