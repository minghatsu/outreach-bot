/*
 * Outreach-Bot: gemeinsame Hülle (Seitenleiste, Planer-Status, Hilfsfunktionen).
 *
 * So bindet eine Seite die Hülle ein (siehe docs/UI.md):
 *   <link rel="stylesheet" href="/ui/app.css">
 *   <script src="/ui/shell.js"></script>
 *   <body data-page="email">  ...Inhalt...  </body>
 *
 * Die Hülle legt Navigation und Rahmen um den vorhandenen Inhalt.
 * Hilfsfunktionen stehen danach unter window.OB bereit.
 */
(() => {
  const ICONS = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7"/><path d="M18 14.8c1.8.8 3 2.6 3.5 5.2"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v4a6 6 0 01-12 0z"/><path d="M12 18v3"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    msg: '<path d="M4 5h16v11H8l-4 4z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  };
  const icon = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

  // Navigation. "module": Seite wird von einem anderen Teil gebaut; sie wird
  // ausgegraut, solange es die Datei noch nicht gibt.
  const NAV = [
    { group: "Arbeiten" },
    { id: "dashboard", href: "/", label: "Übersicht", icon: "home" },
    { id: "campaigns", href: "/campaigns.html", label: "Kampagnen", icon: "flag" },
    { id: "contacts", href: "/contacts.html", label: "Kontakte", icon: "users" },
    { id: "inbox", href: "/inbox.html", label: "Inbox", icon: "inbox" },
    { group: "Module" },
    { id: "email", href: "/email.html", label: "E-Mail", icon: "mail", module: true },
    { id: "finder", href: "/finder.html", label: "Lead-Finder", icon: "search", module: true },
    { id: "ai", href: "/ai.html", label: "KI-Assistent", icon: "spark", module: true },
    { id: "integrations", href: "/integrations.html", label: "Integrationen", icon: "plug", module: true },
    { group: "System" },
    { id: "settings", href: "/settings.html", label: "Einstellungen", icon: "gear" },
  ];

  // ---------- Hilfsfunktionen ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers ?? {}), "X-Outreach": "1" } });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.login) {
      // Fernzugriff: Sitzung abgelaufen, zur Anmeldung und danach zurück
      location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
      throw new Error("Bitte anmelden");
    }
    if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
    return data;
  }
  const post = (p, body) => api(p, { method: "POST", body: JSON.stringify(body ?? {}) });

  /** SQLite speichert UTC als "YYYY-MM-DD HH:MM:SS". */
  const toDate = (s) => (s ? new Date(String(s).includes("T") ? s : String(s).replace(" ", "T") + "Z") : null);
  const fmtDate = (s, withTime = true) => {
    const d = toDate(s);
    if (!d || isNaN(d)) return "";
    return d.toLocaleString("de-DE", withTime
      ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }
      : { day: "2-digit", month: "2-digit", year: "numeric" });
  };
  const rel = (s) => {
    const d = toDate(s);
    if (!d || isNaN(d)) return "";
    const diff = (d.getTime() - Date.now()) / 1000;
    const abs = Math.abs(diff);
    const f = new Intl.RelativeTimeFormat("de", { numeric: "auto" });
    if (abs < 60) return diff < 0 ? "gerade eben" : "gleich";
    if (abs < 3600) return f.format(Math.round(diff / 60), "minute");
    if (abs < 86400) return f.format(Math.round(diff / 3600), "hour");
    if (abs < 86400 * 30) return f.format(Math.round(diff / 86400), "day");
    return fmtDate(s, false);
  };
  /** Nur echte LinkedIn-Adressen als Link verwenden (kein javascript: o. Ä. aus CSV-Daten). */
  const isLinkedIn = (u) => /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(u ?? "");
  const parseSteps = (json) => { try { const s = JSON.parse(json); return Array.isArray(s) ? s : []; } catch { return []; } };
  /** Zahl im deutschen Format, z. B. 16,7 */
  const num = (n, digits = 0) => Number(n).toLocaleString("de-DE", { maximumFractionDigits: digits });
  const initials = (a, b) => ((a?.[0] ?? "") + (b?.[0] ?? "")).toUpperCase() || "?";
  const person = (c, sub) => `<div class="person"><span class="avatar">${esc(initials(c.first_name, c.last_name))}</span>
    <div class="who"><b>${esc(`${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || c.email || "Ohne Namen")}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</div></div>`;

  function toast(text, kind = "") {
    let box = document.querySelector(".ob-toasts");
    if (!box) { box = document.createElement("div"); box.className = "ob-toasts"; box.setAttribute("role", "status"); document.body.append(box); }
    const t = document.createElement("div");
    t.className = `ob-toast ${kind}`; t.textContent = text; box.append(t);
    setTimeout(() => t.remove(), kind === "err" ? 7000 : 3500);
  }

  /** Bestätigungsdialog; liefert true/false. */
  function confirmDlg(title, text = "", { ok = "OK", danger = false } = {}) {
    return new Promise((resolve) => {
      const d = document.createElement("dialog");
      d.innerHTML = `<div class="dlg-body"><h2>${esc(title)}</h2>${text ? `<p class="muted" style="margin:0">${esc(text)}</p>` : ""}</div>
        <div class="dlg-foot"><button class="btn sec" value="no">Abbrechen</button><button class="btn ${danger ? "danger" : ""}" value="yes">${esc(ok)}</button></div>`;
      document.body.append(d);
      d.querySelectorAll("button").forEach((b) => b.onclick = () => { d.close(b.value); });
      d.onclose = () => { resolve(d.returnValue === "yes"); d.remove(); };
      d.showModal();
    });
  }

  /** Fehler einheitlich anzeigen. */
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, "err"); console.error(e); } };

  const STATES = {
    active: { label: "Aktiv", cls: "info" },
    replied: { label: "Geantwortet", cls: "ok" },
    done: { label: "Fertig", cls: "" },
    skipped: { label: "Übersprungen", cls: "" },
    failed: { label: "Fehler", cls: "err" },
    unsubscribed: { label: "Abgemeldet", cls: "warn" },
  };
  const stateBadge = (s) => { const x = STATES[s] ?? { label: s, cls: "" }; return `<span class="badge ${x.cls}">${esc(x.label)}</span>`; };
  const ACTIONS = { visit: "Profilbesuche", invite: "Einladungen", message: "LinkedIn-Nachrichten", email: "E-Mails" };
  const ACTION = { visit: "Profilbesuch", invite: "Einladung", message: "LinkedIn-Nachricht", email: "E-Mail" };
  const days = (n) => `${n} ${Number(n) === 1 ? "Tag" : "Tage"}`;

  // ---------- Status (gemeinsam für alle Seiten) ----------
  let lastStatus = null;
  async function refreshStatus() {
    try {
      lastStatus = await api("/api/status");
      renderRunner();
      document.dispatchEvent(new CustomEvent("ob:status", { detail: lastStatus }));
    } catch { renderRunner(true); }
    return lastStatus;
  }

  function renderRunner(offline = false) {
    const el = document.querySelector(".ob-runner");
    if (!el) return;
    if (offline || !lastStatus) {
      el.className = "ob-runner";
      el.innerHTML = `<div><span class="dot"></span>Keine Verbindung</div><div class="why">Läuft <code>npm start</code>?</div>`;
      return;
    }
    const p = lastStatus.pause;
    el.className = `ob-runner ${p.paused ? "paused" : "run"}`;
    el.innerHTML = p.paused
      ? `<div><span class="dot"></span><b>Planer pausiert</b></div><div class="why">${esc(p.reason ?? "")}</div>
         <button class="btn sm" data-act="resume">${icon("play")}Fortsetzen</button>`
      : `<div><span class="dot"></span><b>Planer läuft</b></div><div class="why">${lastStatus.limits.workingHours.start}–${lastStatus.limits.workingHours.end} Uhr, ${dayList(lastStatus.limits.workingHours.days)}</div>
         <button class="btn sm sec" data-act="pause">${icon("pause")}Pausieren</button>`;
    el.querySelector("button").onclick = guard(async (ev) => {
      const act = ev.currentTarget.dataset.act;
      await post(act === "pause" ? "/api/pause" : "/api/resume");
      toast(act === "pause" ? "Planer pausiert" : "Planer läuft wieder");
      refreshStatus();
    });
    const replied = (lastStatus.enrollments ?? []).find((e) => e.state === "replied")?.n ?? 0;
    for (const inbox of document.querySelectorAll('.ob-nav a[data-id="inbox"], .ob-tabbar a[data-id="inbox"]')) {
      inbox.querySelector(".count")?.remove();
      if (replied) inbox.insertAdjacentHTML("beforeend", `<span class="count">${replied}</span>`);
    }
  }
  const DAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  function dayList(days = []) {
    const s = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const key = s.join(",");
    if (key === "1,2,3,4,5") return "Mo–Fr";
    if (key === "1,2,3,4,5,6") return "Mo–Sa";
    return s.map((d) => DAYS[d]).join(", ") || "keine Tage";
  }

  // ---------- Hülle aufbauen ----------
  async function moduleExists(href) {
    const key = `ob-mod:${href}`;
    // nur Treffer merken, damit eine neu hinzugekommene Seite beim nächsten Laden erscheint
    try { if (sessionStorage.getItem(key) === "1") return true; } catch {}
    let ok = false;
    try { ok = (await fetch(href, { method: "HEAD" })).ok; } catch {}
    if (ok) try { sessionStorage.setItem(key, "1"); } catch {}
    return ok;
  }

  // ---------- Installierbare App (PWA) ----------
  function addHead(tag, attrs) {
    const sel = `${tag}${Object.entries(attrs).filter(([k]) => k === "rel" || k === "name").map(([k, v]) => `[${k}="${v}"]`).join("")}`;
    if (document.head.querySelector(sel)) return;
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.head.append(el);
  }
  function setupPwa() {
    addHead("link", { rel: "manifest", href: "/manifest.webmanifest" });
    addHead("link", { rel: "icon", href: "/icons/icon.svg", type: "image/svg+xml" });
    addHead("link", { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" });
    addHead("meta", { name: "theme-color", content: "#0f766e" });
    addHead("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    addHead("meta", { name: "mobile-web-app-capable", content: "yes" });
    addHead("meta", { name: "apple-mobile-web-app-title", content: "Outreach" });
    addHead("meta", { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" });
    // Bildschirmränder (Notch, Home-Balken) per CSS berücksichtigen
    const vp = document.head.querySelector('meta[name="viewport"]');
    if (vp && !vp.content.includes("viewport-fit")) vp.content += ", viewport-fit=cover";
    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service Worker:", e));
    }
  }
  setupPwa();

  // Unten am Handy: die wichtigsten Seiten mit dem Daumen erreichbar
  const TABS = [
    { id: "dashboard", href: "/", label: "Übersicht", icon: "home" },
    { id: "campaigns", href: "/campaigns.html", label: "Kampagnen", icon: "flag" },
    { id: "inbox", href: "/inbox.html", label: "Inbox", icon: "inbox" },
    { id: "contacts", href: "/contacts.html", label: "Kontakte", icon: "users" },
  ];

  async function setupRemote(app) {
    let s = null;
    try { s = await (await fetch("/api/auth/status")).json(); } catch { return; }
    if (!s?.remote) return;
    const btn = document.createElement("button");
    btn.className = "ob-theme"; btn.type = "button"; btn.textContent = "Abmelden";
    btn.onclick = guard(async () => { await post("/api/auth/logout"); location.href = "/login.html"; });
    app.querySelector(".ob-side-foot").append(btn);
  }

  function applyTheme() {
    let t = null;
    try { t = localStorage.getItem("ob-theme"); } catch {}
    if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  }
  applyTheme();

  function build() {
    if (document.querySelector(".ob-app")) return;
    const page = document.body.dataset.page ?? "";
    const app = document.createElement("div");
    app.className = "ob-app";
    const nav = NAV.map((n) => n.group
      ? `<div class="ob-navgroup">${esc(n.group)}</div>`
      : `<a href="${n.href}" data-id="${n.id}" class="${n.id === page ? "on" : ""}" ${n.id === page ? 'aria-current="page"' : ""}>${icon(n.icon)}<span>${esc(n.label)}</span></a>`).join("");
    app.innerHTML = `
      <aside class="ob-side" aria-label="Navigation">
        <a class="ob-brand" href="/">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect width="26" height="26" rx="7" fill="#2bb3a3"/><path d="M7 13.5h6.5M13.5 13.5l-3-3M13.5 13.5l-3 3M15 8.5h4v10h-4" stroke="#08201d" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Outreach-Bot
        </a>
        <nav class="ob-nav">${nav}</nav>
        <div class="ob-side-foot">
          <div class="ob-runner"><span class="dot"></span>Lade Status …</div>
          <button class="ob-theme" type="button"></button>
        </div>
      </aside>
      <main class="ob-main"></main>
      <nav class="ob-tabbar" aria-label="Schnellnavigation">
        ${TABS.map((t) => `<a href="${t.href}" data-id="${t.id}" class="${t.id === page ? "on" : ""}" ${t.id === page ? 'aria-current="page"' : ""}>${icon(t.icon)}<span>${esc(t.label)}</span></a>`).join("")}
        <button type="button" class="ob-tab-more" aria-label="Weitere Seiten">${icon("menu")}<span>Mehr</span></button>
      </nav>`;
    const main = app.querySelector(".ob-main");
    while (document.body.firstChild) main.append(document.body.firstChild);
    document.body.append(app);

    // Menüknopf für schmale Fenster vor die Seitenüberschrift setzen
    const burger = document.createElement("button");
    burger.className = "btn sec icon ob-burger"; burger.type = "button";
    burger.setAttribute("aria-label", "Menü öffnen"); burger.innerHTML = icon("menu");
    burger.onclick = () => document.body.classList.toggle("ob-open");
    const top = main.querySelector(".ob-top");
    (top ?? main).prepend(burger);
    app.querySelector(".ob-tab-more").onclick = () => document.body.classList.toggle("ob-open");
    document.addEventListener("click", (e) => {
      if (document.body.classList.contains("ob-open") && !e.target.closest(".ob-side, .ob-burger, .ob-tab-more")) document.body.classList.remove("ob-open");
    });

    const themeBtn = app.querySelector(".ob-theme");
    const isDark = () => getComputedStyle(document.documentElement).colorScheme.includes("dark");
    const drawTheme = () => {
      themeBtn.innerHTML = isDark()
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>Helles Design'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/></svg>Dunkles Design';
    };
    themeBtn.onclick = () => {
      try { localStorage.setItem("ob-theme", isDark() ? "light" : "dark"); } catch {}
      applyTheme(); drawTheme();
    };
    drawTheme();

    for (const n of NAV.filter((x) => x.module && x.id !== page)) {
      moduleExists(n.href).then((ok) => {
        if (ok) return;
        const a = app.querySelector(`.ob-nav a[data-id="${n.id}"]`);
        a.classList.add("off"); a.setAttribute("aria-disabled", "true"); a.title = "Wird gerade gebaut";
        a.insertAdjacentHTML("beforeend", '<span class="soon">bald</span>');
      });
    }

    setupRemote(app);
    refreshStatus();
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 30000);
  }

  window.OB = { api, post, esc, toast, confirm: confirmDlg, guard, fmtDate, rel, toDate, initials, person, icon, stateBadge, STATES, ACTIONS, ACTION, days, dayList,
    isLinkedIn, parseSteps, num, refreshStatus, get status() { return lastStatus; } };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
