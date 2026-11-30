// Läuft auf linkedin.com: liest nur, was du gerade siehst, und zeigt Bot-Infos. Es wird nichts auf LinkedIn geklickt oder gesendet.
(() => {
  if (window.__outreachBot) return;
  window.__outreachBot = true;

  const send = (type, body) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage({ type, body }, (r) => resolve(r || { ok: false, error: "Keine Antwort" })); }
    catch { resolve({ ok: false, error: "Erweiterung wurde aktualisiert – Seite neu laden" }); }
  });

  // ---------- Hilfen ----------
  const profileUrlOf = (href) => {
    try {
      const u = new URL(href, location.href);
      if (!/(^|\.)linkedin\.com$/.test(u.hostname)) return "";
      const m = u.pathname.match(/^\/in\/([^/?#]+)/);
      return m ? `https://www.linkedin.com/in/${m[1]}/` : "";
    } catch { return ""; }
  };
  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    for (const k of kids) e.append(k);
    return e;
  };
  const firstLine = (t) => (t || "").split("\n").map((s) => s.trim()).filter(Boolean)[0] || "";
  const avatarIn = (root) => {
    for (const i of root.querySelectorAll("img")) {
      const s = i.currentSrc || i.src || "";
      if (/^https:\/\/media\.licdn\.com\//.test(s) && !/ghost|company-logo/.test(s)) return s;
    }
    return "";
  };

  // ---------- Panel ----------
  const host = el("div");
  host.id = "outreach-bot-host";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
    .panel{position:fixed;right:16px;top:64px;z-index:2147483000;width:300px;background:#fff;color:#1f2937;border:1px solid #d1d5db;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:13px;overflow:hidden}
    .head{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#0f766e;color:#fff;cursor:pointer;font-weight:600}
    .dot{width:8px;height:8px;border-radius:50%;background:#9ca3af}.dot.on{background:#4ade80}.dot.off{background:#f87171}
    .body{padding:10px 12px;display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow:auto}
    .body.hide{display:none}
    .sec{border-top:1px solid #e5e7eb;padding-top:8px}.sec:first-child{border:0;padding:0}
    .t{font-weight:600}.m{color:#6b7280;font-size:12px}
    .row{display:flex;gap:8px;align-items:center}
    img.av{width:40px;height:40px;border-radius:50%;object-fit:cover;background:#e5e7eb}
    select,input{width:100%;padding:6px 8px;border:1px solid #d1d5db;border-radius:8px;font-size:13px}
    button{padding:7px 10px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-weight:600;cursor:pointer;font-size:13px}
    button:disabled{opacity:.5;cursor:default}button.sec2{background:#e5e7eb;color:#1f2937}
    .tag{display:inline-block;background:#ecfdf5;color:#065f46;border-radius:6px;padding:1px 6px;margin:2px 4px 0 0;font-size:12px}
    .ok{color:#15803d;font-weight:600}.err{color:#b91c1c}
    .bar{position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:2147483000;background:#fff;border:1px solid #d1d5db;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:8px 12px;display:none;gap:8px;align-items:center;font-size:13px;color:#1f2937}
    .bar select,.bar input{width:150px}
  </style>
  <div class="bar" id="bar"></div>
  <div class="panel" id="panel"><div class="head" id="head"><span class="dot" id="dot"></span><span>Outreach-Bot</span></div><div class="body" id="body"></div></div>`;
  const $ = (id) => root.getElementById(id);
  let collapsed = false;
  $("head").addEventListener("click", () => { collapsed = !collapsed; $("body").classList.toggle("hide", collapsed); });

  let online = null; // null = unbekannt
  let campaigns = [];
  let lastTags = "";
  const setOnline = (v) => { online = v; $("dot").className = "dot " + (v ? "on" : v === false ? "off" : ""); };

  function campaignSelect() {
    const s = el("select");
    s.append(el("option", { value: "", textContent: "Keine Kampagne" }));
    for (const c of campaigns) s.append(el("option", { value: String(c.id), textContent: c.name }));
    return s;
  }
  function cardView(c) {
    const box = el("div");
    const top = el("div", { className: "row" });
    if (c.avatarUrl) top.append(el("img", { className: "av", src: c.avatarUrl, referrerPolicy: "no-referrer" }));
    const info = el("div");
    info.append(el("div", { className: "t", textContent: c.name }));
    const sub = [c.position, c.company].filter(Boolean).join(" · ");
    if (sub) info.append(el("div", { className: "m", textContent: sub }));
    if (c.region) info.append(el("div", { className: "m", textContent: c.region }));
    top.append(info); box.append(top);
    if (c.email) box.append(el("div", { className: "m", textContent: c.email }));
    const tags = (c.tags || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (tags.length) { const d = el("div"); for (const t of tags) d.append(el("span", { className: "tag", textContent: t })); box.append(d); }
    const states = { active: "läuft", replied: "hat geantwortet", done: "abgeschlossen", failed: "Fehler", unsubscribed: "abgemeldet" };
    for (const k of c.campaigns || []) box.append(el("div", { className: "m", textContent: `Kampagne „${k.campaign}“: ${states[k.state] || k.state}` }));
    if (!(c.campaigns || []).length) box.append(el("div", { className: "m", textContent: "In keiner Kampagne" }));
    return box;
  }

  // ---------- Profilseite ----------
  function profileData() {
    const main = document.querySelector("main") || document.body;
    const h2 = [...main.querySelectorAll("h2")].find((h) => !h.closest("aside") && firstLine(h.innerText));
    const name = firstLine(main.querySelector("h1")?.innerText || h2?.innerText || "") ||
      document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*\|\s*LinkedIn\s*$/, "").trim();
    let av = "";
    for (const i of main.querySelectorAll("img")) {
      const s = i.currentSrc || i.src || "";
      if (/profile-displayphoto/.test(s)) { av = s; break; }
    }
    return { url: profileUrlOf(location.href), name, text: main.innerText.slice(0, 12000), avatarUrl: av };
  }
  async function profileSection(known) {
    const sec = el("div", { className: "sec" });
    const state = el("div");
    const render = (c) => {
      state.replaceChildren();
      if (c) state.append(el("div", { className: "ok", textContent: "Im Bot" }), cardView(c));
      else state.append(el("div", { className: "m", textContent: "Noch nicht im Bot" }));
    };
    render(known);
    const sel = campaignSelect();
    const tags = el("input", { placeholder: "Tags (Komma getrennt)", value: lastTags });
    const msg = el("div", { className: "m" });
    const btn = el("button", { textContent: known ? "Kampagne zuweisen / Daten ergänzen" : "In den Bot übernehmen" });
    btn.addEventListener("click", async () => {
      const d = profileData();
      if (!d.name) { msg.className = "err"; msg.textContent = "Profil noch nicht geladen, bitte kurz warten"; return; }
      btn.disabled = true; lastTags = tags.value;
      const r = await send("import", { profiles: [d], campaignId: sel.value ? Number(sel.value) : null, tags: tags.value });
      btn.disabled = false;
      if (!r.ok) { msg.className = "err"; msg.textContent = r.error; return; }
      const card = r.data.cards[0];
      render(card); msg.className = "ok";
      msg.textContent = r.data.enrolled ? "Übernommen und Kampagne zugewiesen" : card ? "Übernommen" : "Nicht übernommen";
      btn.textContent = "Kampagne zuweisen / Daten ergänzen";
    });
    sec.append(state, sel, tags, btn, msg);
    return sec;
  }

  // ---------- Nachrichten ----------
  function chatProfileUrl() {
    const bubble = document.querySelector(".msg-overlay-conversation-bubble--is-active, .msg-overlay-conversation-bubble");
    if (bubble) {
      const a = [...bubble.querySelectorAll('a[href*="/in/"]')].find((x) => profileUrlOf(x.href));
      if (a) return profileUrlOf(a.href);
    }
    if (!location.pathname.startsWith("/messaging")) return "";
    // rechte Seite (geöffnete Unterhaltung), oben: erster Profil-Link
    const a = [...document.querySelectorAll('a[href*="/in/"]')].find((x) => {
      const r = x.getBoundingClientRect();
      return profileUrlOf(x.href) && r.left > innerWidth * 0.3 && r.top < 260 && r.width > 0;
    });
    return a ? profileUrlOf(a.href) : "";
  }
  async function chatSection(url) {
    const r = await send("lookup", { urls: [url] });
    const sec = el("div", { className: "sec" });
    sec.append(el("div", { className: "t", textContent: "Aktuelle Unterhaltung" }));
    const c = r.ok ? Object.values(r.data.found)[0] : null;
    if (c) sec.append(cardView(c));
    else sec.append(el("div", { className: "m", textContent: r.ok ? "Nicht im Bot. Öffne das Profil, um die Person zu übernehmen." : r.error }));
    return sec;
  }

  // ---------- Listen und Suchergebnisse ----------
  const LIST_PATHS = /^\/(search\/results\/(people|all)|mynetwork\/|company\/[^/]+\/people|school\/[^/]+\/people|groups\/|events\/|sales\/|feed\/hashtag)/;
  const selected = new Map(); // url -> Eintrag
  const known = new Map(); // url -> Karte
  function findCards() {
    const out = new Map();
    // Listeneinträge (Suche, Kontakte): ganze Karte mit Foto, erster Profil-Link ist die Person
    const items = [...document.querySelectorAll('main [role="listitem"], main li')].filter((x) => !host.contains(x));
    for (const it of items) {
      if (it.parentElement?.closest('[role="listitem"], li') && items.includes(it.parentElement.closest('[role="listitem"], li'))) continue;
      const a = [...it.querySelectorAll('a[href*="/in/"]')].find((x) => profileUrlOf(x.href));
      const url = a ? profileUrlOf(a.href) : "";
      if (url && !out.has(url) && it.getBoundingClientRect().height > 40) out.set(url, it);
    }
    if (out.size) return out;
    for (const a of document.querySelectorAll('a[href*="/in/"]')) {
      if (host.contains(a)) continue;
      const url = profileUrlOf(a.href);
      if (!url || out.has(url)) continue;
      let card = a, best = null;
      while (card.parentElement && card.parentElement !== document.body) {
        const urls = new Set([...card.parentElement.querySelectorAll('a[href*="/in/"]')].map((x) => profileUrlOf(x.href)).filter(Boolean));
        if (urls.size > 1) break;
        card = card.parentElement;
        if ((card.innerText || "").length > 20) best = card;
      }
      if (best && best.getBoundingClientRect().height > 40) out.set(url, best);
    }
    return out;
  }
  function entryOf(url, card) {
    let name = "";
    for (const a of card.querySelectorAll('a[href*="/in/"]')) {
      const t = firstLine(a.innerText);
      if (t && profileUrlOf(a.href) === url && !/^(profil|view|ansehen)/i.test(t)) { name = t; break; }
    }
    const text = card.innerText.split("\n").filter((l) => !/^(Im Bot|Bot)$/.test(l.trim())).join("\n");
    name = name.replace(/\s*[•·].*$/, "").trim();
    return { url, name, card: text.slice(0, 2000), avatarUrl: avatarIn(card) };
  }
  let cardMap = new Map();
  function decorate() {
    const bar = $("bar");
    if (!LIST_PATHS.test(location.pathname)) { bar.style.display = "none"; document.querySelectorAll(".ob-check").forEach((n) => n.remove()); return; }
    cardMap = findCards();
    for (const [url, card] of cardMap) {
      if (card.querySelector(".ob-check")) continue;
      const cb = document.createElement("label");
      cb.className = "ob-check";
      cb.style.cssText = "position:absolute;bottom:8px;right:8px;z-index:50;background:#fff;border:1px solid #0f766e;border-radius:6px;padding:2px 6px;font:600 12px system-ui;color:#0f766e;cursor:pointer;display:flex;gap:4px;align-items:center";
      const box = document.createElement("input"); box.type = "checkbox"; box.checked = selected.has(url);
      cb.addEventListener("click", (e) => e.stopPropagation());
      box.addEventListener("change", () => { if (box.checked) selected.set(url, entryOf(url, card)); else selected.delete(url); renderBar(); });
      const txt = document.createElement("span"); txt.textContent = known.has(url) ? "Im Bot" : "Bot";
      cb.dataset.url = url; cb.append(box, txt);
      if (getComputedStyle(card).position === "static") card.style.position = "relative";
      card.append(cb);
    }
    renderBar();
    // bekannte Kontakte markieren
    const unknown = [...cardMap.keys()].filter((u) => !known.has(u) && !checked.has(u)).slice(0, 100);
    if (unknown.length) {
      unknown.forEach((u) => checked.add(u));
      send("lookup", { urls: unknown }).then((r) => {
        if (!r.ok) return;
        for (const [u, c] of Object.entries(r.data.found)) known.set(u, c);
        document.querySelectorAll(".ob-check").forEach((n) => { if (known.has(n.dataset.url)) n.lastChild.textContent = "Im Bot"; });
      });
    }
  }
  const checked = new Set();
  function renderBar() {
    const bar = $("bar");
    bar.style.display = cardMap.size ? "flex" : "none";
    if (!cardMap.size) return;
    bar.replaceChildren();
    const all = el("button", { className: "sec2", textContent: selected.size === cardMap.size ? "Keine" : `Alle ${cardMap.size}` });
    all.addEventListener("click", () => {
      const on = selected.size !== cardMap.size;
      selected.clear();
      for (const [u, c] of cardMap) if (on) selected.set(u, entryOf(u, c));
      document.querySelectorAll(".ob-check input").forEach((i) => { i.checked = on; });
      renderBar();
    });
    const sel = campaignSelect();
    const tags = el("input", { placeholder: "Tags", value: lastTags });
    const go = el("button", { textContent: `${selected.size} übernehmen`, disabled: !selected.size });
    const msg = el("span", { className: "m" });
    go.addEventListener("click", async () => {
      go.disabled = true; lastTags = tags.value;
      const r = await send("import", { profiles: [...selected.values()], campaignId: sel.value ? Number(sel.value) : null, tags: tags.value });
      if (!r.ok) { renderBar(); const m = $("bar").querySelector(".m"); if (m) { m.className = "err"; m.textContent = r.error; } return; }
      const d = r.data;
      for (const u of selected.keys()) known.set(u, { name: "" });
      selected.clear();
      document.querySelectorAll(".ob-check input").forEach((i) => { i.checked = false; });
      document.querySelectorAll(".ob-check").forEach((n) => { if (known.has(n.dataset.url)) n.lastChild.textContent = "Im Bot"; });
      renderBar();
      const m = $("bar").querySelector(".m");
      if (m) { m.className = "ok"; m.textContent = `${d.created} neu, ${d.updated} ergänzt${d.enrolled ? `, ${d.enrolled} in Kampagne` : ""}`; }
    });
    bar.append(all, sel, tags, go, msg);
  }

  // ---------- Steuerung ----------
  let sig = "", busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      const path = location.pathname;
      const isProfile = /^\/in\/[^/]+\/?$/.test(path);
      const chat = chatProfileUrl();
      decorate();
      const s = `${path}|${isProfile ? profileData().name : ""}|${chat}|${online}`;
      if (s === sig) return;
      sig = s;
      const ping = await send("ping");
      setOnline(ping.ok);
      const body = $("body");
      body.replaceChildren();
      if (!ping.ok) {
        body.append(el("div", { className: "err", textContent: ping.error || "Keine Verbindung zum Bot" }));
        if (ping.offline) body.append(el("div", { className: "m", textContent: "Bitte den Outreach-Bot starten." }));
        return;
      }
      if (!campaigns.length) { const c = await send("campaigns"); if (c.ok) campaigns = c.data.campaigns; }
      let any = false;
      if (isProfile) {
        const url = profileUrlOf(location.href);
        const r = await send("lookup", { urls: [url] });
        body.append(await profileSection(r.ok ? Object.values(r.data.found)[0] : null));
        any = true;
      }
      if (chat && chat !== profileUrlOf(location.href)) { body.append(await chatSection(chat)); any = true; }
      if (!any) body.append(el("div", { className: "m", textContent: LIST_PATHS.test(path) ? "Wähle Profile in der Liste aus und übernimm sie unten." : "Verbunden. Öffne ein Profil oder eine Suche." }));
    } finally { busy = false; }
  }

  document.documentElement.append(host);
  let timer = 0;
  const kick = () => { clearTimeout(timer); timer = setTimeout(refresh, 700); };
  new MutationObserver(kick).observe(document.body, { childList: true, subtree: true });
  setInterval(kick, 3000);
  refresh();
})();
