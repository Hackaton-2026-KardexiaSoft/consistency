// Manda al agente local del Time Tracker el sitio y la ruta de la pestaña activa (sin parámetros).
const AGENTE = "http://127.0.0.1:8765";

function reportar(url) {
  fetch(AGENTE, { method: "POST", body: JSON.stringify({ url }) }).catch(() => {});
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
  // Si ninguna ventana de este navegador tiene el foco (el usuario está en otra app, en otro
  // navegador o en una ventana de incógnito, que la extensión no ve) se manda vacío: así el
  // agente no le pone a esa ventana la URL de la última pestaña que sí vio.
  const ventana = await chrome.windows.getLastFocused().catch(() => null);
  if (!ventana?.focused) return reportar("");
  const [tab] = await chrome.tabs.query({ active: true, windowId: ventana.id });
  reportar(tab?.url ? sinParametros(tab.url) : "");
}

chrome.tabs.onActivated.addListener(enviar);
chrome.tabs.onUpdated.addListener((_id, cambio) => cambio.url && enviar());
chrome.windows.onFocusChanged.addListener(enviar);
chrome.alarms.create("refrescar", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(enviar);
