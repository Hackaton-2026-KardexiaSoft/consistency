// Manda al agente local del Time Tracker el sitio y la ruta de la pestaña activa (sin parámetros)
// junto con el título de esa pestaña. El agente solo usa la URL si el título coincide con el de
// la ventana que está al frente; así una URL nunca se pega a otra ventana (otro navegador, otro
// perfil o una ventana de incógnito, que la extensión no ve).
const AGENTE = "http://127.0.0.1:8765";

function reportar(url, title) {
  fetch(AGENTE, { method: "POST", body: JSON.stringify({ url, title }) }).catch(() => {});
}

function sinParametros(texto) {
  try {
    const u = new URL(texto);
    // Sin query, fragmento ni parámetros de ruta (;jsessionid=…): pueden traer tokens o datos de clientes
    return u.protocol.startsWith("http") ? u.origin + u.pathname.replace(/;[^/]*/g, "") : u.protocol;
  } catch {
    return "";
  }
}

async function enviar() {
  // Solo informa el navegador que tiene el foco: uno que está atrás no tiene nada que decir.
  const ventana = await chrome.windows.getLastFocused().catch(() => null);
  if (!ventana?.focused) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: ventana.id });
  if (tab) reportar(tab.url ? sinParametros(tab.url) : "", tab.title ?? "");
}

chrome.tabs.onActivated.addListener(enviar);
chrome.tabs.onUpdated.addListener((_id, cambio, tab) => (cambio.url || cambio.title) && tab.active && enviar());
chrome.windows.onFocusChanged.addListener(enviar);
chrome.alarms.create("refrescar", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(enviar);
