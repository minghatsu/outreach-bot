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
      // Sales Navigator: /sales/lead/<Kennung>,NAME_SEARCH,… – die Kennung öffnet auch als normales Profil (/in/<Kennung>)
      const m = u.pathname.match(/^\/in\/([^/?#]+)/) || u.pathname.match(/^\/sales\/(?:lead|people)\/([A-Za-z0-9_-]{10,})/);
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
    .panel{position:fixed;left:0;top:0;z-index:2147483000;width:330px;max-width:calc(100vw - 16px);background:#fff;color:#1f2937;border:1px solid #d1d5db;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:13px;overflow:hidden}
    .head{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 12px;background:#0f766e;color:#fff;cursor:grab;font-weight:600;user-select:none;touch-action:none}.head:active{cursor:grabbing}.head .sp{flex:1}.head button{background:rgba(255,255,255,.18);padding:2px 9px;font-size:15px;line-height:1.2}.panel.min .body,.panel.min .bar{display:none!important}.fab{position:fixed;z-index:2147483000;width:44px;height:44px;border-radius:50%;background:#0f766e;color:#fff;border:2px solid #fff;box-shadow:0 4px 16px rgba(0,0,0,.3);font:700 14px system-ui;cursor:pointer;display:none;padding:0}
    .dot{width:8px;height:8px;border-radius:50%;background:#9ca3af}.dot.on{background:#4ade80}.dot.off{background:#f87171}
    .body{padding:10px 12px;display:flex;flex-direction:column;gap:8px;max-height:50vh;overflow:auto}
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
    .bar{display:none;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border-top:1px solid #e5e7eb;font-size:13px;color:#1f2937}
    .bar select,.bar input{flex:1 1 120px;width:auto;min-width:0}.bar input[type=number]{flex:0 0 70px}.bar .m,.bar .t{flex:1 1 100%}
  </style>
  <button class="fab" id="fab" title="Outreach-Bot öffnen">OB</button>
  <div class="panel" id="panel"><div class="head" id="head"><span class="dot" id="dot"></span><span>Outreach-Bot</span><span class="sp"></span><button id="bmin" title="Minimieren">–</button><button id="bclose" title="Schließen">×</button></div><div class="body" id="body"></div><div class="bar" id="bar"></div></div>`;
  const $ = (id) => root.getElementById(id);
  // Fenster: verschiebbar, minimierbar, schließbar; Lage und Zustand werden gemerkt
  const ui = (() => { try { return JSON.parse(localStorage.getItem("ob_ui") || "{}"); } catch { return {}; } })();
  const saveUi = () => { try { localStorage.setItem("ob_ui", JSON.stringify(ui)); } catch { /* egal */ } };
  const panel = $("panel"), fab = $("fab");
  function place() {
    const w = panel.offsetWidth || 330;
    let x = typeof ui.x === "number" ? ui.x : innerWidth - w - 16;
    let y = typeof ui.y === "number" ? ui.y : 64;
    x = Math.max(0, Math.min(innerWidth - Math.min(w, 120), x)); y = Math.max(0, Math.min(innerHeight - 40, y));
    panel.style.left = x + "px"; panel.style.top = y + "px";
    fab.style.left = Math.max(0, Math.min(innerWidth - 48, x + w - 44)) + "px"; fab.style.top = y + "px";
  }
  function applyUi() {
    panel.style.display = ui.closed ? "none" : "block"; fab.style.display = ui.closed ? "block" : "none";
    panel.classList.toggle("min", !!ui.min); $("bmin").textContent = ui.min ? "▢" : "–"; place();
  }
  $("bmin").addEventListener("click", () => { ui.min = !ui.min; saveUi(); applyUi(); });
  $("bclose").addEventListener("click", () => { ui.closed = true; if (getJob()) { setJob(null); say("m", "Import gestoppt"); } saveUi(); applyUi(); document.querySelectorAll(".ob-check").forEach((n) => n.remove()); });
  fab.addEventListener("click", () => { ui.closed = false; saveUi(); applyUi(); sig = ""; refresh(); });
  $("head").addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const r = panel.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    $("head").setPointerCapture(e.pointerId);
    const move = (ev) => { ui.x = ev.clientX - dx; ui.y = ev.clientY - dy; place(); };
    const up = () => { $("head").removeEventListener("pointermove", move); $("head").removeEventListener("pointerup", up); saveUi(); };
    $("head").addEventListener("pointermove", move); $("head").addEventListener("pointerup", up);
  });
  addEventListener("resize", place);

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
      const r = await send("import", { profiles: [d], campaignId: sel.value ? Number(sel.value) : null, tags: tags.value, source: "profile", sourceTag: false });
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
  const LIST_PATHS = /^\/(search\/results\/(people|all)|mynetwork\/|company\/[^/]+\/(people|posts)|school\/[^/]+\/people|groups\/|events\/|sales\/|feed\/hashtag|feed\/update\/|posts\/|in\/[^/]+\/recent-activity)/;
  const ANCHOR = 'a[href*="/in/"], a[href*="/sales/lead/"], a[href*="/sales/people/"]';
  // Quellen, bei denen die Liste durch Scrollen nachlädt (statt über ?page=)
  const PAGED = new Set(["search", "sales"]);
  const SOURCE_LABEL = { search: "Suche", connections: "Kontakte", reactions: "Reaktionen", comments: "Kommentare", event: "Event", group: "Gruppe", company: "Firma", sales: "Sales Navigator" };
  const openDialog = () => [...document.querySelectorAll('[role="dialog"], .artdeco-modal')].find((d) => d.getBoundingClientRect().height > 80 && !d.closest('.msg-overlay-container') && d.querySelector(ANCHOR)) || null;
  // Woher die Personen kommen: aus Adresse und geöffnetem Fenster erkannt
  function sourceNow() {
    const p = location.pathname;
    if (/^\/sales\//.test(p)) return "sales";
    if (/^\/events\//.test(p)) return "event";
    if (/^\/groups\//.test(p)) return "group";
    const dlg = openDialog();
    if (dlg && /reaktion|reaction|gefällt|likes?\b/i.test((dlg.innerText || "").slice(0, 300))) return "reactions"; // Fenster „Wer hat reagiert“
    if (/^\/(feed\/update|posts)\//.test(p) || /recent-activity/.test(p) || /^\/company\/[^/]+\/posts/.test(p)) return "comments";
    if (/^\/(company|school)\//.test(p)) return "company";
    if (/^\/mynetwork\//.test(p)) return "connections";
    if (/^\/search\//.test(p)) return "search";
    return "";
  }
  const selected = new Map(); // url -> Eintrag
  const known = new Map(); // url -> Karte
  function findCards() {
    const out = new Map();
    // Listeneinträge (Suche, Kontakte): ganze Karte mit Foto, erster Profil-Link ist die Person
    // Ist ein Fenster offen (Reaktionen, Teilnehmer), zählt nur dessen Inhalt
    const scope = openDialog() || document.querySelector("main") || document.body;
    const ITEM = '[role="listitem"], li, .comments-comment-entity, article.comments-comment-item';
    const items = [...scope.querySelectorAll(ITEM)].filter((x) => !host.contains(x));
    for (const it of items) {
      const parent = it.parentElement?.closest(ITEM);
      if (parent && items.includes(parent) && !it.matches(".comments-comment-entity, article")) continue;
      const a = [...it.querySelectorAll(ANCHOR)].find((x) => profileUrlOf(x.href));
      const url = a ? profileUrlOf(a.href) : "";
      if (url && !out.has(url) && it.getBoundingClientRect().height > 40) out.set(url, it);
    }
    if (out.size) return out;
    for (const a of scope.querySelectorAll(ANCHOR)) {
      if (host.contains(a)) continue;
      const url = profileUrlOf(a.href);
      if (!url || out.has(url)) continue;
      let card = a, best = null;
      while (card.parentElement && card.parentElement !== document.body) {
        const urls = new Set([...card.parentElement.querySelectorAll(ANCHOR)].map((x) => profileUrlOf(x.href)).filter(Boolean));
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
    for (const a of card.querySelectorAll(ANCHOR)) {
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
    if (ui.closed || !(LIST_PATHS.test(location.pathname) || sourceNow() === "reactions")) { bar.style.display = "none"; document.querySelectorAll(".ob-check").forEach((n) => n.remove()); return; }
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
  // Eingaben der Leiste bleiben erhalten, auch wenn sie neu gezeichnet wird
  const barState = { count: 10, list: "", campaign: "", sourceTag: true };
  let lists = [];
  const JOB = "ob_job";
  const getJob = () => { try { return JSON.parse(sessionStorage.getItem(JOB) || "null"); } catch { return null; } };
  const setJob = (j) => { try { j ? sessionStorage.setItem(JOB, JSON.stringify(j)) : sessionStorage.removeItem(JOB); } catch { /* egal */ } };
  let barMsg = { cls: "m", text: "" };
  const say = (cls, text) => { barMsg = { cls, text }; const m = $("bar").querySelector(".m"); if (m) { m.className = cls; m.textContent = text; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function renderBar() {
    const bar = $("bar");
    const job = getJob();
    bar.style.display = cardMap.size || job ? "flex" : "none";
    if (!cardMap.size && !job) return;
    bar.replaceChildren();
    const msg = el("span", { className: barMsg.cls, textContent: barMsg.text });
    if (job) {
      const stop = el("button", { className: "sec2", textContent: "Abbrechen" });
      stop.addEventListener("click", () => { setJob(null); say("m", "Abgebrochen"); renderBar(); });
      bar.append(el("span", { className: "t", textContent: `Import läuft: ${job.done} von ${job.target}` }), stop, msg);
      return;
    }
    const all = el("button", { className: "sec2", textContent: selected.size === cardMap.size ? "Keine" : `Alle ${cardMap.size}` });
    all.addEventListener("click", () => {
      const on = selected.size !== cardMap.size;
      selected.clear();
      for (const [u, c] of cardMap) if (on) selected.set(u, entryOf(u, c));
      document.querySelectorAll(".ob-check input").forEach((i) => { i.checked = on; });
      renderBar();
    });
    const count = el("input", { type: "number", min: "1", max: "100", value: String(barState.count), title: "Anzahl (über mehrere Seiten)" });
    count.style.width = "64px";
    count.addEventListener("change", () => { barState.count = Math.max(1, Math.min(100, Number(count.value) || 10)); });
    const list = el("select", { title: "Liste" });
    list.append(el("option", { value: "", textContent: "Keine Liste" }));
    for (const l of lists) list.append(el("option", { value: l.name, textContent: `${l.name} (${l.n})` }));
    list.append(el("option", { value: "__new", textContent: "Neue Liste …" }));
    list.value = barState.list;
    list.addEventListener("change", () => {
      if (list.value === "__new") {
        const inp = el("input", { placeholder: "Name der Liste" });
        inp.addEventListener("change", () => { const v = inp.value.trim().slice(0, 60); if (v) { if (!lists.some((l) => l.name === v)) lists.unshift({ name: v, n: 0 }); barState.list = v; } renderBar(); });
        list.replaceWith(inp); inp.focus();
      } else barState.list = list.value;
    });
    const sel = campaignSelect();
    sel.value = barState.campaign;
    sel.addEventListener("change", () => { barState.campaign = sel.value; });
    const src = sourceNow();
    const srcTag = el("label", { className: "m", title: "Jede Person bekommt automatisch den Tag zur Herkunft" });
    const srcBox = el("input", { type: "checkbox", checked: barState.sourceTag });
    srcBox.style.width = "auto";
    srcBox.addEventListener("change", () => { barState.sourceTag = srcBox.checked; });
    srcTag.append(srcBox, ` Tag „Quelle: ${SOURCE_LABEL[src] || "?"}“`);
    const manual = selected.size > 0;
    const go = el("button", { textContent: manual ? `${selected.size} übernehmen` : `${barState.count} importieren` });
    go.addEventListener("click", async () => {
      go.disabled = true;
      barState.count = Math.max(1, Math.min(100, Number(count.value) || 10));
      const base = { campaignId: barState.campaign ? Number(barState.campaign) : null, tags: barState.list, source: src, sourceTag: barState.sourceTag };
      if (manual) {
        const r = await send("import", { profiles: [...selected.values()], ...base });
        if (!r.ok) { go.disabled = false; say("err", r.error); return; }
        for (const u of selected.keys()) known.set(u, { name: "" });
        selected.clear();
        document.querySelectorAll(".ob-check input").forEach((i) => { i.checked = false; });
        document.querySelectorAll(".ob-check").forEach((n) => { if (known.has(n.dataset.url)) n.lastChild.textContent = "Im Bot"; });
        say("ok", resultText(r.data));
        renderBar();
      } else if (src && !PAGED.has(src)) {
        await scrollImport(base, go);
      } else {
        const pg = Number(new URL(location.href).searchParams.get("page") || 1);
        setJob({ target: barState.count, done: 0, created: 0, updated: 0, duplicates: 0, enrolled: 0, page: pg, ...base, path: location.pathname });
        say("m", "");
        runJob();
      }
    });
    bar.append(all, count, list, sel, ...(src ? [srcTag] : []), go, msg);
  }

  const resultText = (d) =>
    `${d.created} neu, ${d.updated} schon im Bot${d.duplicates ? ` (${d.duplicates} davon am Namen erkannt)` : ""}${d.enrolled ? `, ${d.enrolled} in Kampagne` : ""}`;

  // Quellen ohne Seitenzahl (Reaktionen, Kommentare, Events, Gruppen, Kontakte): Liste langsam nach unten scrollen, bis genug Einträge da sind
  function scrollerOf(node) {
    for (let e = node?.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const o = getComputedStyle(e).overflowY;
      if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight + 50) return e;
    }
    return null;
  }
  async function scrollImport(base, go) {
    const target = barState.count;
    let rounds = 0, stale = 0;
    const got = new Map(); // über alle Runden sammeln: lange Listen entfernen obere Einträge wieder aus der Seite
    say("m", "Lese Einträge …");
    for (;;) {
      cardMap = findCards();
      const before = got.size;
      for (const [u, c] of cardMap) if (!got.has(u)) { const e = entryOf(u, c); if (e.name) got.set(u, e); }
      if (got.size >= target || rounds >= 12) break;
      if (got.size === before) { if (++stale >= 3) break; } else stale = 0;
      const sc = scrollerOf(cardMap.values().next().value);
      if (sc) sc.scrollBy(0, sc.clientHeight * 0.8); else window.scrollBy(0, innerHeight * 0.8);
      rounds++;
      await sleep(900 + Math.random() * 900);
    }
    const entries = [...got.values()].slice(0, target);
    if (!entries.length) { go.disabled = false; say("m", "Keine Einträge gefunden"); return; }
    const r = await send("import", { profiles: entries, ...base, pages: rounds });
    if (!r.ok) { go.disabled = false; say("err", r.error); return; }
    for (const e of entries) known.set(e.url, { name: "" });
    document.querySelectorAll(".ob-check").forEach((n) => { if (known.has(n.dataset.url)) n.lastChild.textContent = "Im Bot"; });
    say("ok", resultText(r.data));
    renderBar();
  }

  // Import über mehrere Suchseiten: pro Seite alle Einträge lesen, senden, mit zufälliger Pause zur nächsten Seite
  let jobRunning = false;
  async function runJob() {
    let job = getJob();
    if (!job || jobRunning || !LIST_PATHS.test(location.pathname)) return;
    jobRunning = true;
    try {
      renderBar();
      if (/checkpoint|authwall|login/.test(location.href)) { setJob(null); say("err", "LinkedIn verlangt eine Prüfung, Import gestoppt"); return; }
      await sleep(2500 + Math.random() * 1500);
      // langsam nach unten scrollen, damit alle Einträge geladen sind
      let sc = null;
      for (let i = 0; i < 4; i++) {
        sc = scrollerOf(findCards().values().next().value); // Sales Navigator scrollt in einem eigenen Bereich
        if (sc) sc.scrollBy(0, sc.clientHeight * 0.8); else window.scrollBy(0, innerHeight * 0.8);
        await sleep(500 + Math.random() * 500);
      }
      if (sc) sc.scrollTo(0, 0); else window.scrollTo(0, 0);
      cardMap = findCards();
      job = getJob();
      if (!job) return;
      const entries = [...cardMap].map(([u, c]) => entryOf(u, c)).filter((e) => e.name).slice(0, job.target - job.done);
      if (!entries.length) { setJob(null); say("m", `Fertig: keine weiteren Einträge (${job.done} importiert)`); renderBar(); return; }
      const r = await send("import", { profiles: entries, campaignId: job.campaignId, tags: job.tags, source: job.source, sourceTag: job.sourceTag, pages: 1 });
      if (!r.ok) { setJob(null); say("err", r.error); renderBar(); return; }
      job = getJob();
      if (!job) return;
      job.done += entries.length; job.created += r.data.created; job.updated += r.data.updated; job.duplicates += r.data.duplicates || 0; job.enrolled += r.data.enrolled;
      if (job.done >= job.target) {
        setJob(null);
        say("ok", `Fertig: ${resultText(job)}`);
        for (const [u] of cardMap) known.set(u, { name: "" });
        renderBar();
        return;
      }
      job.page += 1; setJob(job); renderBar();
      await sleep(4000 + Math.random() * 5000);
      if (!getJob()) return; // abgebrochen
      const u = new URL(location.href); u.searchParams.set("page", String(job.page));
      location.href = u.toString();
    } finally { jobRunning = false; }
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
      if (!campaigns.length) { const c = await send("campaigns"); if (c.ok) { campaigns = c.data.campaigns; lists = c.data.lists || []; } }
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
  applyUi();
  let timer = 0;
  const kick = () => { clearTimeout(timer); timer = setTimeout(refresh, 700); };
  new MutationObserver(kick).observe(document.body, { childList: true, subtree: true });
  setInterval(kick, 3000);
  refresh().then(() => { if (getJob()) runJob(); });
})();
