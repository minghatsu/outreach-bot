// Vermittler zwischen LinkedIn-Seite und lokalem Bot. Nur hier wird mit dem Bot gesprochen (Token bleibt aus der Seite heraus).
importScripts("config.js");

const base = () => `http://127.0.0.1:${self.BOT_CONFIG?.port || 3000}`;

async function call(path, body) {
  const cfg = self.BOT_CONFIG;
  if (!cfg?.token) return { ok: false, error: "Nicht gekoppelt" };
  try {
    const r = await fetch(base() + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: j.error || `Fehler ${r.status}`, status: r.status };
    return { ok: true, data: j };
  } catch {
    return { ok: false, error: "Der Bot läuft nicht", offline: true };
  }
}

const ROUTES = { ping: ["/api/ext/ping"], campaigns: ["/api/ext/campaigns"], lookup: ["/api/ext/lookup", true], import: ["/api/ext/import", true] };

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (sender.id !== chrome.runtime.id || !ROUTES[msg?.type]) return false;
  const [path, post] = ROUTES[msg.type];
  call(path, post ? msg.body ?? {} : undefined).then(send);
  return true;
});

// Nach einem Bot-Update lädt sich die Erweiterung selbst neu (der Bot kopiert die neuen Dateien in den Ordner)
async function checkUpdate() {
  const r = await call("/api/ext/ping");
  if (r.ok && r.data.extension && r.data.extension !== chrome.runtime.getManifest().version) chrome.runtime.reload();
}
chrome.alarms.create("update", { periodInMinutes: 30 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "update") checkUpdate(); });
checkUpdate();
