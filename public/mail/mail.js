/* Gemeinsame Bausteine des Mailprogramms (Hauptseite, Lese- und Schreibfenster). */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  async function api(path, opts = {}) {
    let res;
    try { res = await fetch(path, { ...opts, headers: { ...(opts.body && !(opts.body instanceof Blob) ? { "Content-Type": "application/json" } : {}), ...(opts.headers ?? {}), "X-Outreach": "1" } }); }
    catch { throw new TypeError("Tria antwortet gerade nicht. Bitte prüfe die Verbindung und versuche es gleich noch einmal."); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.login) { location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`; throw new Error("Bitte melde dich an."); }
    if (!res.ok) throw Object.assign(new Error(data.error || "Das hat nicht geklappt. Bitte lade die Seite neu und versuche es noch einmal."), { status: res.status });
    return data;
  }
  const q = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""))).toString();
  const get = (p, o = {}) => api(`${p}?${q(o)}`);
  const post = (p, body = {}) => api(p, { method: "POST", body: JSON.stringify(body) });

  const same = (a, b) => a.toDateString() === b.toDateString();
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso), now = new Date();
    if (same(d, now)) return d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("de-DE", { day: "2-digit", month: "short" });
    return d.toLocaleDateString("de-DE");
  }
  const fmtFull = (iso) => (iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "full", timeStyle: "short" }) : "");
  const hue = (a) => { let h = 0; const t = who(a); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 360; return h; };
  const first = (w) => { try { return [...new Intl.Segmenter().segment(w)][0]?.segment ?? ""; } catch { return [...w][0] ?? ""; } };
  const initials = (a) => {
    const raw = who(a).trim(), t = raw.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/).filter(Boolean);
    if (!t.length) return first(raw) || "?"; // nur Emoji/Zeichen im Namen: das erste Zeichen zeigen
    return (first(t[0]) + (t.length > 1 ? first(t[t.length - 1]) : "")).toUpperCase();
  };
  const who = (a) => (a && (a.name || a.address)) || "(unbekannt)";
  const whoFull = (a) => (a ? (a.name ? `${esc(a.name)} &lt;${esc(a.address)}&gt;` : esc(a.address)) : "");
  const sizeText = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

  function toast(text, opts = {}) {
    document.querySelector(".mb-toast")?.remove();
    const t = document.createElement("div");
    t.className = "mb-toast" + (opts.kind === "err" ? " err" : "");
    t.append(Object.assign(document.createElement("span"), { textContent: text }));
    if (opts.action) {
      const b = document.createElement("button");
      b.textContent = opts.action.label;
      b.onclick = () => { t.remove(); opts.action.fn(); };
      t.append(b);
    }
    document.body.append(t);
    const timer = setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 260); }, opts.ms ?? (opts.kind === "err" ? 8000 : 3500));
    t.addEventListener("remove", () => clearTimeout(timer));
    return t;
  }
  // Platzhalter statt leerer Fläche (erscheinen erst, wenn das Laden länger als 200 ms dauert)
  const skeleton = (kind) => kind === "read"
    ? `<div class="mb-sk mb-sk-read" aria-hidden="true"><i class="t"></i><i class="t s"></i><div class="who"><i class="a"></i><div><i class="b"></i><i class="c"></i></div></div><i class="l"></i><i class="l"></i><i class="l m"></i></div>`
    : `<div class="mb-sk" aria-hidden="true" role="presentation">${"<div class=\"mb-sk-r\"><i class=\"a\"></i><i class=\"b\"></i><i class=\"c\"></i></div>".repeat(7)}</div>`;
  const fail = (e) => toast(e.message || String(e), { kind: "err" });

  // ---- Fenster ----
  function openWin(url, name) {
    const w = window.open(url, name, "popup=yes,width=960,height=780");
    if (!w) location.href = url; // Popups gesperrt: im selben Fenster
    return w;
  }
  const openCompose = (p = {}) => openWin(`/mail-compose.html?${q(p)}`, `c${Date.now()}`);
  const openView = (p) => openWin(`/mail-view.html?${q(p)}`, `v${p.account}${p.folder}${p.uid}`);

  // Links aus Mails: im Standard-Browser öffnen (Programmfenster: über den Bot; sonst normaler neuer Tab)
  function openExternal(url) {
    fetch("/api/mail/open-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) })
      .then((r) => { if (!r.ok) throw new Error(); })
      .catch(() => window.open(url, "_blank", "noopener"));
  }

  // ---- Pop-ups (Menü, Emoji) ----
  // Pop-ups blenden kurz aus statt zu verschwinden (Eingang und Ausgang gleich schnell, 110 ms)
  function closePop(el) {
    if (!el.isConnected || el.classList.contains("out")) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.remove(); return; }
    el.classList.add("out");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 200);
  }
  function popup(anchor, el) {
    document.querySelectorAll(".pop").forEach(closePop);
    el.classList.add("pop");
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(6, Math.min(r.left, innerWidth - w - 6)) + "px";
    const up = r.bottom + h + 8 > innerHeight;
    el.style.top = (up ? Math.max(6, r.top - h - 4) : r.bottom + 4) + "px";
    el.style.setProperty("--ox", Math.max(0, r.left + r.width / 2 - parseFloat(el.style.left)) + "px");
    el.style.setProperty("--oy", up ? "100%" : "0");
    setTimeout(() => {
      const off = (e) => { if (!el.contains(e.target)) { closePop(el); document.removeEventListener("mousedown", off, true); } };
      document.addEventListener("mousedown", off, true);
    });
    return el;
  }
  function menu(anchor, items) {
    const el = document.createElement("div");
    el.className = "menu";
    for (const it of items) {
      if (!it) continue;
      const b = document.createElement("button");
      b.textContent = it.label;
      b.onclick = () => { closePop(el); it.fn(); };
      el.append(b);
    }
    popup(anchor, el);
  }

  let emojiData = null;
  async function emojiPicker(anchor, onPick) {
    emojiData ??= await fetch("/mail/emoji.json").then((r) => r.json());
    const el = document.createElement("div");
    el.className = "emo";
    const tabIcons = ["😀", "👋", "🐻", "🍔", "✈️", "⚽", "💡", "❤️", "🏁"];
    el.innerHTML = `<input type="search" placeholder="Emoji suchen (z. B. herz, lachen, daumen)"><div class="emo-tabs"></div><div class="emo-grid"></div><div class="emo-name">&nbsp;</div>`;
    const grid = el.querySelector(".emo-grid"), tabs = el.querySelector(".emo-tabs"), name = el.querySelector(".emo-name"), input = el.querySelector("input");
    let cur = 0;
    const show = (items) => {
      grid.innerHTML = "";
      const frag = document.createDocumentFragment();
      for (const [ch, label] of items.slice(0, 600)) {
        const b = document.createElement("button");
        b.textContent = ch; b.title = label.split(" ")[0] ? label : "";
        b.onmouseenter = () => (name.textContent = label.split(" ").slice(0, 4).join(" "));
        b.onclick = () => onPick(ch);
        frag.append(b);
      }
      grid.append(frag);
    };
    emojiData.forEach((g, i) => {
      const b = document.createElement("button");
      b.textContent = tabIcons[i] ?? "•"; b.title = g.label;
      b.onclick = () => { cur = i; input.value = ""; sel(); show(g.items); };
      tabs.append(b);
    });
    const sel = () => [...tabs.children].forEach((b, i) => b.classList.toggle("on", i === cur));
    input.oninput = () => {
      const s = input.value.trim().toLowerCase();
      if (!s) { sel(); return show(emojiData[cur].items); }
      [...tabs.children].forEach((b) => b.classList.remove("on"));
      show(emojiData.flatMap((g) => g.items).filter(([, l]) => l.toLowerCase().includes(s)));
    };
    sel(); show(emojiData[0].items);
    popup(anchor, el);
    input.focus();
  }

  // ---- Mail anzeigen (Hauptseite und eigenes Fenster) ----
  /**
   * ctx: { account, folder, uid, folders, onChange(kind), container, standalone }
   * Zeigt Kopf, Aktionen, Anhänge und den Text (im abgesicherten Rahmen) an.
   */
  async function renderMessage(ctx) {
    const box = ctx.container;
    const seq = box._seq = (box._seq ?? 0) + 1;
    const sk = setTimeout(() => { if (box._seq === seq) box.innerHTML = skeleton("read"); }, 200);
    let m;
    try { m = await get("/api/mail/message", { account: ctx.account, folder: ctx.folder, uid: ctx.uid, images: ctx.images ? 1 : undefined }); }
    catch (e) { clearTimeout(sk); box.innerHTML = `<div class="mb-empty">${esc(e.message)}</div>`; return null; }
    clearTimeout(sk);
    window.OBTabs?.reload(); // Zahl am Reiter nach dem Öffnen nachführen
    if (box._seq !== seq) return null; // inzwischen wurde eine andere Mail geöffnet
    const role = (ctx.folders?.find((f) => f.path === ctx.folder) ?? {}).role;
    const p = { account: ctx.account, folder: ctx.folder, uid: ctx.uid };
    const to = m.to.map(whoFull).join(", "), cc = m.cc.map(whoFull).join(", ");
    const many = m.to.length + m.cc.length > 4; // sehr viele Empfänger: Kopf bleibt klein, Rest klappt auf
    box.innerHTML = `
      <div class="mb-head"><h2>${esc(m.subject || "(kein Betreff)")}</h2>
        <div class="mb-who"><span class="av" style="--h:${hue(m.from)}" aria-hidden="true">${esc(initials(m.from))}</span><div class="meta"><b>${whoFull(m.from)}</b><div class="rcpt${many ? " many" : ""}">An: ${to || "–"}${cc ? `<br>Cc: ${cc}` : ""}</div>${many ? `<button class="btn sm sec rcpt-t" type="button">${m.to.length + m.cc.length} Empfänger anzeigen</button>` : ""}<div>${esc(fmtFull(m.date))}</div></div></div></div>
      <div class="mb-acts"></div>
      ${m.attachments.some((a) => !a.inline) ? `<div class="mb-atts">${m.attachments.filter((a) => !a.inline).map((a) =>
        `<a class="mb-att" href="/api/mail/attachment?${q({ ...p, idx: a.idx })}" download>📎 ${esc(a.filename)} <small>${sizeText(a.size)}</small></a>`).join("")}</div>` : ""}
      ${m.hasRemote && !ctx.images ? `<div class="mb-banner">Bilder aus dem Internet sind blockiert (Datenschutz). <button class="btn sm sec" id="mbImg">Bilder laden</button></div>` : ""}
      <iframe class="mb-frame" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" referrerpolicy="no-referrer" title="Mailtext"></iframe>`;
    box.querySelector(".rcpt-t")?.addEventListener("click", (e) => { const on = box.querySelector(".rcpt").classList.toggle("many") === false; e.target.textContent = on ? "Empfänger ausblenden" : `${m.to.length + m.cc.length} Empfänger anzeigen`; });
    const frame = box.querySelector("iframe");
    // Ohne Skripte im Mailtext ist allow-same-origin unbedenklich; so lassen sich Klicks auf Links abfangen
    // Breite Mails: erst umbrechen (CSS), nur was dann noch zu breit ist, höchstens bis 60 % verkleinern
    const fit = () => {
      const el = frame.contentDocument?.getElementById("w"); if (!el) return;
      el.style.zoom = "";
      const w = el.clientWidth, sw = el.scrollWidth;
      if (w && sw > w + 1) el.style.zoom = String(Math.max(0.6, w / sw));
    };
    frame.addEventListener("load", () => { fit(); frame.contentDocument?.querySelectorAll("img").forEach((i) => i.addEventListener("load", fit)); });
    new ResizeObserver(fit).observe(frame);
    frame.addEventListener("load", () => frame.contentDocument?.addEventListener("click", (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a || e.defaultPrevented) return;
      const href = a.href;
      if (!/^https?:/i.test(href)) return;
      e.preventDefault();
      openExternal(href);
    }));
    frame.srcdoc = m.srcdoc;
    box.querySelector("#mbImg")?.addEventListener("click", () => renderMessage({ ...ctx, images: true }));
    const acts = box.querySelector(".mb-acts");
    const add = (label, fn, cls = "sec") => { const b = document.createElement("button"); b.className = `btn sm ${cls}`; b.textContent = label; b.onclick = () => Promise.resolve(fn(b)).catch(fail); acts.append(b); };
    const done = (kind, text) => { if (text) toast(text); ctx.onChange?.(kind); window.OBTabs?.reload(); };
    add("↩ Antworten", () => openCompose({ ...p, mode: "reply" }), "");
    add("↩↩ Allen", () => openCompose({ ...p, mode: "replyall" }));
    add("↪ Weiterleiten", () => openCompose({ ...p, mode: "forward" }));
    const move = async (to, text) => { const r = await post("/api/mail/move", { ...p, uids: [ctx.uid], to }); done("moved", text ?? `Verschoben: ${r.result}`); };
    const sp = document.createElement("span"); sp.className = "sp"; acts.append(sp);
    const icon = (sym, title, fn) => { const b = document.createElement("button"); b.className = "btn sm sec ico"; b.textContent = sym; b.title = title; b.setAttribute("aria-label", title); b.onclick = () => Promise.resolve(fn(b)).catch(fail); acts.append(b); };
    if (role !== "archive") icon("🗄", "Archivieren", () => move("archive"));
    if (role === "junk") icon("✔", "Kein Spam", () => move("inbox", "Zurück in den Posteingang"));
    else icon("🚫", "Als Spam markieren", () => move("junk", "Als Spam markiert und verschoben"));
    icon("🗑", "Löschen", () => move("trash", role === "trash" ? "Endgültig gelöscht" : "In den Papierkorb verschoben"));
    icon(m.seen ? "○" : "●", m.seen ? "Als ungelesen markieren" : "Als gelesen markieren", async () => { await post("/api/mail/flags", { ...p, uids: [ctx.uid], ...(m.seen ? { remove: ["\\Seen"] } : { add: ["\\Seen"] }) }); done("flags"); });
    icon(m.flagged ? "★" : "☆", m.flagged ? "Markierung entfernen" : "Mit Stern markieren", async () => { await post("/api/mail/flags", { ...p, uids: [ctx.uid], ...(m.flagged ? { remove: ["\\Flagged"] } : { add: ["\\Flagged"] }) }); done("flags", "Gespeichert"); });
    if (!ctx.standalone) icon("⧉", "In eigenem Fenster öffnen", () => openView(p));
    icon("🖨", "Drucken", () => { const f = box.querySelector("iframe"); f.contentWindow.focus(); f.contentWindow.print(); });
    document.title = `${m.subject || "Mail"} · Tria`;
    return m;
  }

  window.MB = { hue, initials, esc, api, get, post, fmtDate, fmtFull, who, whoFull, sizeText, toast, fail, skeleton, openCompose, openView, emojiPicker, menu, popup, renderMessage, q };
})();
