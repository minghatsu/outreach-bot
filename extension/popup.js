chrome.runtime.sendMessage({ type: "ping" }, (r) => {
  const el = document.getElementById("s");
  if (r?.ok) { el.className = "ok"; el.textContent = `Mit dem Bot verbunden (Version ${r.data.version})`; }
  else { el.className = "bad"; el.textContent = r?.error || "Keine Verbindung zum Bot"; }
});
