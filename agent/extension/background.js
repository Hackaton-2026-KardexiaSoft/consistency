async function enviar() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.url) return;

  const u = new URL(tab.url);
  // Sin parámetros: pueden traer tokens o datos de clientes
  const url = u.protocol.startsWith("http") ? u.origin + u.pathname : u.protocol;

  fetch("http://127.0.0.1:8765", {
    method: "POST",
    body: JSON.stringify({ url }),
  }).catch(() => {});
}

chrome.tabs.onActivated.addListener(enviar);
chrome.tabs.onUpdated.addListener((id, cambio) => cambio.url && enviar());
chrome.windows.onFocusChanged.addListener((id) => id !== -1 && enviar());
chrome.alarms.create("refrescar", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(enviar);