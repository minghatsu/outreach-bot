/*
 * Tria: gemeinsame Hülle (Seitenleiste, Planer-Status, Hilfsfunktionen).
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
  // Gewähltes LinkedIn-Konto (Menü oben rechts): jede Anfrage an /api/ trägt es im Kopf X-Account.
  // Ohne Wahl arbeitet der Server mit dem Hauptkonto. Muss vor allen Seitenskripten gelten, darum ganz oben.
  const ACCOUNT_KEY = "ob-account";
  const savedAccount = () => { try { return localStorage.getItem(ACCOUNT_KEY) || ""; } catch { return ""; } };
  if (!window.__obFetch) {
    window.__obFetch = window.fetch.bind(window);
    window.fetch = (input, init = {}) => {
      const acc = savedAccount();
      if (acc) {
        try {
          const u = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url, location.href);
          if (u.origin === location.origin && u.pathname.startsWith("/api/")) {
            const h = new Headers(init.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
            if (!h.has("X-Account")) h.set("X-Account", acc);
            init = { ...init, headers: h };
          }
        } catch { /* ungültige Adresse: unverändert senden */ }
      }
      return window.__obFetch(input, init);
    };
  }
  // Linien-Icons von Lucide (https://lucide.dev, ISC-Lizenz, siehe public/ui/LICENSES.md).
  // Neue Icons: Pfade aus lucide-static/icon-nodes.json übernehmen, Strich kommt aus app.css.
  const ICONS = {
    sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    spark: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
    gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
    calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    link: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
    userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
    key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    test: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    folder: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    queue: '<path d="M10 12h11"/><path d="M10 18h11"/><path d="M10 6h11"/><path d="M4 10h2"/><path d="M4 6h1v4"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    list: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    note: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v6h6"/>',

  };
  // Illustrationen für Leerzustände: eigene Linienzeichnungen im Stil der Lucide-Icons.
  // Farben kommen aus app.css (.empty .art), funktionieren also hell und dunkel.
  const ARTS = {
    campaign: `<ellipse class="fill" cx="66" cy="80" rx="54" ry="9"/>
      <path class="ink soft" d="M28 70c10-16 22-20 32-14s20 16 30 14" stroke-dasharray="3 5"/>
      <circle class="paper ink" cx="28" cy="70" r="7"/><circle class="paper ink" cx="58" cy="55" r="7"/>
      <path class="ink" d="M92 74V14"/><path class="fill" d="M92 15h26l-6 9 6 9H92z"/><path class="ink" d="M92 15h26l-6 9 6 9H92"/>
      <path class="ink" d="M86 74h12"/>`,
    contacts: `<ellipse class="fill" cx="66" cy="80" rx="54" ry="9"/>
      <rect class="paper ink soft" x="34" y="14" width="68" height="44" rx="7"/>
      <rect class="paper ink" x="24" y="26" width="72" height="46" rx="7"/>
      <circle class="fill" cx="44" cy="45" r="9"/><circle class="ink" cx="44" cy="42" r="4"/><path class="ink" d="M37 53c2-4 4-5 7-5s5 1 7 5"/>
      <path class="ink" d="M60 41h24M60 50h16"/>
      <circle class="paper ink" cx="100" cy="68" r="11"/><path class="ink" d="M100 63v10M95 68h10"/>`,
    inbox: `<ellipse class="fill" cx="66" cy="82" rx="54" ry="8"/>
      <path class="paper ink" d="M24 56l10-22h64l10 22v18H24z"/><path class="ink" d="M24 56h22l4 8h32l4-8h22"/>
      <path class="paper ink" d="M50 12h38a6 6 0 016 6v14a6 6 0 01-6 6H62l-8 7v-7h-4a6 6 0 01-6-6V18a6 6 0 016-6z"/>
      <circle class="fill" cx="58" cy="25" r="3"/><circle class="fill" cx="69" cy="25" r="3"/><circle class="fill" cx="80" cy="25" r="3"/>`,
    done: `<ellipse class="fill" cx="66" cy="82" rx="54" ry="8"/>
      <path class="paper ink" d="M24 56l10-22h64l10 22v18H24z"/><path class="ink" d="M24 56h22l4 8h32l4-8h22"/>
      <circle class="paper ink" cx="66" cy="26" r="15"/><path class="ink" d="M59 26l5 5 9-10"/>`,
    activity: `<ellipse class="fill" cx="66" cy="82" rx="54" ry="8"/>
      <path class="ink soft" d="M34 18v54"/>
      <circle class="paper ink" cx="34" cy="22" r="5"/><path class="ink" d="M48 22h44"/>
      <circle class="paper ink soft" cx="34" cy="44" r="5"/><path class="ink soft" d="M48 44h34"/>
      <circle class="paper ink soft" cx="34" cy="66" r="5"/><path class="ink soft" d="M48 66h26"/>
      <circle class="paper ink" cx="100" cy="58" r="14"/><path class="ink" d="M100 51v7l5 3"/>`,
    search: `<ellipse class="fill" cx="66" cy="82" rx="54" ry="8"/>
      <rect class="paper ink soft" x="22" y="18" width="60" height="54" rx="7"/>
      <path class="ink soft" d="M32 32h30M32 42h40M32 52h22"/>
      <circle class="fill" cx="84" cy="46" r="15"/><circle class="ink" cx="84" cy="46" r="15"/><path class="ink" d="M95 57l13 13"/>`,
  };
  // Eigene Bilder (z. B. von Freepik) liegen im Datenordner unter "Eigene Designs" und kommen
  // über /api/designs (src/designs/routes.ts). Ohne eigene Bilder bleiben die Zeichnungen unten.
  let own = null;
  const ownArt = (name) => {
    const u = own?.slots?.[name]?.url;
    return typeof u === "string" && u.startsWith("/eigene-designs/") ? `<img class="art" src="${esc(u)}" alt="" data-art="${esc(name)}">` : null;
  };
  const art = (name) => ownArt(name) ?? `<svg class="art" viewBox="0 0 132 96" aria-hidden="true" data-art="${esc(name)}">${ARTS[name] ?? ""}</svg>`;
  async function loadOwn() {
    try {
      const res = await fetch("/api/designs", { headers: { "X-Outreach": "1" } });
      if (!res.ok) return;
      own = await res.json();
    } catch { return; }
    // schon gezeichnete Leerzustände austauschen
    for (const el of document.querySelectorAll(".art[data-art]")) {
      const html = ownArt(el.dataset.art);
      if (html) el.outerHTML = html;
    }
    drawCredit();
  }
  /** Namensnennung, die die kostenlose Freepik-Lizenz verlangt; erscheint nur, wenn eigene Bilder da sind. */
  function drawCredit() {
    const foot = document.querySelector(".ob-side-foot");
    if (!foot) return;
    foot.querySelector(".ob-credit")?.remove();
    if (!own?.credit) return;
    foot.insertAdjacentHTML("beforeend", `<span class="ob-credit">${esc(own.credit)}</span>`);
  }

  const icon = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

  // Navigation. "module": Seite wird von einem anderen Teil gebaut; sie wird
  // ausgegraut, solange es die Datei noch nicht gibt.
  const NAV = [
    { id: "dashboard", href: "/", label: "Übersicht", icon: "home" },
    { label: "Kontakte", icon: "users", sub: [
      { id: "contacts", href: "/contacts.html", label: "Alle Kontakte" },
      { id: "blocklist", href: "/blocklist.html", label: "Sperrliste" },
    ] },
    { label: "Kampagnen", icon: "rocket", sub: [
      { id: "campaigns", href: "/campaigns.html", label: "Alle Kampagnen" },
      { id: "queue", href: "/queue.html", label: "Warteschlange" },
      { id: "reports", href: "/reports.html", label: "Berichte" },
    ] },
    { id: "inbox", href: "/inbox.html", label: "Inbox", icon: "inbox" },
    { id: "calendar", href: "/calendar.html", label: "Kalender", icon: "calendar" },
    { group: "Werkzeuge" },
    { id: "finder", href: "/finder.html", label: "Lead-Finder", icon: "search", module: true },
    { id: "ai", href: "/ai.html", label: "KI-Assistent", icon: "spark", module: true },
    { id: "integrations", href: "/integrations.html", label: "Integrationen", icon: "plug", module: true },
    { group: "" },
    { id: "settings", href: "/settings.html", label: "Einstellungen", icon: "gear" },
    { id: "help", href: "/help.html", label: "Hilfe", icon: "help" },
  ];
  const SUBICON = { contacts: "users", blocklist: "x", campaigns: "rocket", queue: "calendar", reports: "file" };
  const NAV_FLAT = NAV.flatMap((n) => n.sub ?? [n]).filter((n) => n.id);
  // Seiten mit eigener linker Spalte starten mit eingeklappter Leiste (wie bei Waalaxy)
  const MINI_PAGES = [];

  // ---- Hilfsfunktionen ----
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  async function api(path, opts = {}) {
    let res;
    try { res = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers ?? {}), "X-Outreach": "1" } }); }
    catch { throw new TypeError("Tria antwortet gerade nicht. Bitte prüfe die Verbindung und versuche es gleich noch einmal."); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.login) {
      // Fernzugriff: Sitzung abgelaufen, zur Anmeldung und danach zurück
      location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
      throw new Error("Bitte melde dich an.");
    }
    if (!res.ok) throw Object.assign(new Error(data.error || (res.status >= 500 ? "In Tria ist etwas schiefgelaufen. Bitte versuche es noch einmal." : "Das hat nicht geklappt. Bitte lade die Seite neu und versuche es noch einmal.")), { status: res.status });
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
  const avImg = (c) => /^https:\/\//.test(c.avatar_url || "") ? `<img src="${esc(c.avatar_url)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : "";
  const person = (c, sub) => `<div class="person"><span class="avatar">${esc(initials(c.first_name, c.last_name))}${avImg(c)}</span>
    <div class="who"><b>${esc(`${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || c.email || "Ohne Namen")}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</div></div>`;

  /** Kurze Meldung unten; mit opts.action und opts.fn erscheint ein Knopf (z. B. "Rückgängig"). */
  function toast(text, kind = "", opts = {}) {
    let box = document.querySelector(".ob-toasts");
    if (!box) { box = document.createElement("div"); box.className = "ob-toasts"; box.setAttribute("role", "status"); document.body.append(box); }
    const t = document.createElement("div");
    t.className = `ob-toast ${kind}`;
    const span = document.createElement("span"); span.textContent = text; t.append(span);
    if (opts.action && opts.fn) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ob-toast-act"; b.textContent = opts.action;
      b.onclick = () => { t.remove(); opts.fn(); };
      t.append(b);
    }
    box.append(t);
    setTimeout(() => t.remove(), opts.ms ?? (kind === "err" ? 7000 : 3500));
  }

  /** Waagerechte Reihe (Filterchips): blendet am Rand aus, wo noch mehr zum Scrollen ist. */
  function scrollFade(el) {
    if (!el) return;
    if (el._fade) { el._fade(); return; }
    const upd = () => {
      const l = el.scrollLeft > 4, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      el.dataset.fade = l && r ? "lr" : l ? "l" : r ? "r" : "";
    };
    el.classList.add("scroll-fade"); el._fade = upd;
    el.addEventListener("scroll", upd, { passive: true });
    const onResize = () => { if (!el.isConnected) removeEventListener("resize", onResize); else upd(); };
    addEventListener("resize", onResize);
    upd(); requestAnimationFrame(upd);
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

  /** Befehlsleiste (Strg+K / Cmd+K): "Gehe zu …" per Tastatur. Pfeile wählen, Enter öffnet, Esc schließt. */
  function openPalette() {
    if (document.querySelector("dialog.ob-pal")) return;
    const paused = !!lastStatus?.pause?.paused;
    const cmds = [
      ...NAV_FLAT.map((n) => ({ label: n.label, href: n.href, group: "Gehe zu", icon: n.icon ?? SUBICON[n.id] ?? "rocket", words: n.id + " " + (n.words ?? "") })),
      { label: "Postfach öffnen", href: "/mail.html", group: "Gehe zu", icon: "mail", words: "mail email" },
      { label: "Erste Schritte", href: "/start.html", group: "Gehe zu", icon: "play", words: "start anfang" },
      { label: "Team und Konten", href: "/team.html", group: "Gehe zu", icon: "users", words: "konten mitarbeiter" },
      { label: "Neue Kampagne", href: "/campaigns.html#neu", group: "Anlegen", icon: "plus", words: "kampagne erstellen" },
      { label: "Kontakte importieren", href: "/contacts.html", group: "Anlegen", icon: "upload", words: "csv import" },
      { label: "Termin eintragen", href: "/calendar.html", group: "Anlegen", icon: "calendar", words: "kalender meeting" },
      { label: "Neue Mail schreiben", href: "/mail-compose.html", group: "Anlegen", icon: "mail", words: "email verfassen" },
      { label: lastStatus ? (paused ? "Planer fortsetzen" : "Planer pausieren") : "Planer pausieren oder fortsetzen", group: "Aktionen", icon: paused ? "play" : "pause", words: "bot pause pausieren fortsetzen stopp start anhalten",
        run: async () => {
          const now = !!(await api("/api/status")).pause?.paused; // frischer Stand, sonst wirft api() einen Fehler
          await post(now ? "/api/resume" : "/api/pause");
          toast(now ? "Planer läuft wieder" : "Planer pausiert"); refreshStatus();
        } },
      { label: "Dunkles oder helles Design wechseln", run: () => document.querySelector(".ob-theme")?.click(), group: "Ansicht", icon: "moon", words: "dunkelmodus hell dunkel theme" },
      { label: "Handbuch (PDF)", href: "/handbuch.pdf", group: "Hilfe", icon: "help", words: "anleitung" },
    ].filter((c) => !(c.group === "Aktionen" && document.body.classList.contains("ob-readonly"))) // Leser dürfen den Planer nicht steuern
      .filter((c, i, all) => !c.href || all.findIndex((x) => x.href === c.href && x.label === c.label) === i);
    /** Treffer: Wortanfang schlägt Teilstück; Suchwörter zählen schwächer als die Beschriftung. */
    const score = (c, t) => {
      if (!t) return 1;
      const l = c.label.toLowerCase();
      if (l.startsWith(t)) return 4;
      if (l.split(/\s+/).some((w) => w.startsWith(t))) return 3;
      if (l.includes(t)) return 2;
      return String(c.words ?? "").toLowerCase().includes(t) ? 1 : 0;
    };
    const mark = (label, t) => { const i = t ? label.toLowerCase().indexOf(t) : -1; return i < 0 ? esc(label) : `${esc(label.slice(0, i))}<mark>${esc(label.slice(i, i + t.length))}</mark>${esc(label.slice(i + t.length))}`; };
    const d = document.createElement("dialog");
    d.className = "ob-pal"; d.setAttribute("aria-label", "Befehle");
    d.innerHTML = `<input class="ob-pal-q" role="combobox" aria-expanded="true" aria-controls="ob-pal-l" aria-autocomplete="list" aria-label="Befehl suchen" placeholder="Wohin möchtest du? Tippen, dann Enter" autocomplete="off">
      <ul class="ob-pal-l" id="ob-pal-l" role="listbox" aria-label="Treffer"></ul>
      <p class="ob-pal-h muted"><kbd>↑</kbd> <kbd>↓</kbd> wählen · <kbd>Enter</kbd> öffnen · <kbd>Esc</kbd> schließen</p>`;
    const q = d.querySelector("input"), ul = d.querySelector("ul");
    let shown = [], at = 0;
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      shown = cmds.map((c) => ({ c, s: score(c, t) })).filter((x) => x.s).sort((x, y) => y.s - x.s).map((x) => x.c);
      at = Math.min(at, Math.max(0, shown.length - 1));
      let last = "", html = "";
      shown.forEach((c, i) => {
        if (!t && c.group !== last) { last = c.group; html += `<li class="ob-pal-g" role="presentation">${esc(c.group)}</li>`; }
        html += `<li role="option" id="ob-pal-${i}" aria-selected="${i === at}" data-i="${i}"><span>${c.icon ? icon(c.icon) : ""}<span class="ob-pal-t">${mark(c.label, t)}</span></span><small>${t ? esc(c.group) : ""}</small></li>`;
      });
      ul.innerHTML = html || '<li class="ob-pal-none" role="presentation">Nichts gefunden. Versuch ein anderes Wort.</li>';
      if (shown.length) q.setAttribute("aria-activedescendant", `ob-pal-${at}`); else q.removeAttribute("aria-activedescendant");
      ul.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    };
    const go = (c) => { d.close(); if (!c) return; if (c.run) guard(c.run)(); else location.href = c.href; };
    q.oninput = () => { at = 0; draw(); };
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (shown.length) { at = (at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length; draw(); } }
      else if (e.key === "Enter") { e.preventDefault(); go(shown[at]); }
    };
    ul.onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) go(shown[+li.dataset.i]); };
    const back = document.activeElement;
    d.onclose = () => { d.remove(); back?.focus?.(); };
    document.body.append(d); draw(); d.showModal(); q.focus();
  }
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && document.querySelector(".ob-app") && !document.querySelector("dialog[open]")) { e.preventDefault(); openPalette(); }
  });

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
  const ACTIONS = { visit: "Profilbesuche", invite: "Einladungen", message: "LinkedIn-Nachrichten", email: "E-Mails", follow: "Folgen", like: "Beitrags-Likes", endorse: "Bestätigungen" };
  const ACTION = { visit: "Profilbesuch", invite: "Einladung", message: "LinkedIn-Nachricht", email: "E-Mail", follow: "Folgen", like: "Beitrag geliked", endorse: "Fähigkeit bestätigt", react: "Reaktion gesetzt", reply_detected: "Antwort erkannt", wait_accept: "Annahme geprüft", withdraw: "Einladung zurückgezogen", note: "Notiz" };
  const days = (n) => `${n} ${Number(n) === 1 ? "Tag" : "Tage"}`;


  // ---- Schnellstart "Neue Kampagne" (Vorlagen aus public/ui/presets.js) ----
  const QUICK = [
    ["kalt", "Kaltkontakt B2B", "Vernetzen, zwei Nachrichten, sonst E-Mail"],
    ["messe", "Messe nachfassen", "Nach dem Gespräch vernetzen und nachfragen"],
    ["reaktiv", "Wiederaktivierung", "Stille Kontakte freundlich anschreiben"],
    ["termin", "Terminvereinbarung", "Gespräch vorschlagen, zweimal erinnern"],
    ["event", "Veranstaltung einladen", "Interesse erfragen, einmal erinnern"],
  ];
  const newCampaignMenu = (cls = "") => `<details class="menu ${cls}"><summary class="btn">${icon("plus")}Neue Kampagne${icon("down", "caret")}</summary>
    <div class="menu-pop"><div class="menu-label">Schnellstart mit Vorlage</div>
    ${QUICK.map(([k, n, d]) => `<a href="/campaigns.html#neu-${k}"><b>${n}</b><span>${d}</span></a>`).join("")}
    <a class="menu-all" href="/campaigns.html#neu">${icon("pencil")}Alle Vorlagen oder eigene Sequenz</a></div></details>`;
  document.addEventListener("click", (e) => {
    for (const d of document.querySelectorAll("details.menu[open]")) if (!d.contains(e.target)) d.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") for (const d of document.querySelectorAll("details.menu[open]")) { d.open = false; d.querySelector("summary")?.focus(); }
  });

  /** "Besuch + Einladung + 2 Nachrichten": Sequenz in einer Zeile, Warte-Schritte zählen nicht. */
  const SEQ_WORD = { visit: ["Besuch", "Besuche"], invite: ["Einladung", "Einladungen"], message: ["Nachricht", "Nachrichten"], email: ["E-Mail", "E-Mails"], follow: ["Folgen", "Folgen"], like: ["Like", "Likes"], endorse: ["Bestätigung", "Bestätigungen"] };
  function seqSummary(steps) {
    const order = [], n = {};
    for (const s of steps ?? []) {
      if (!SEQ_WORD[s.type]) continue;
      if (!n[s.type]) order.push(s.type);
      n[s.type] = (n[s.type] ?? 0) + 1;
    }
    return order.map((t) => (n[t] === 1 ? SEQ_WORD[t][0] : `${n[t]} ${SEQ_WORD[t][1]}`)).join(" + ") || "Keine Aktionen";
  }

  // ---- Auswertung (Übersicht und Kampagnen-Detail), Daten aus /api/insights ----
  const SENT = [["visit", "Besuche", "eye"], ["invite", "Einladungen", "link"], ["message", "Nachrichten", "msg"], ["email", "E-Mails", "mail"]];
  const pct = (x) => `${num(100 * x, 1)} %`;
  const shortDay = (key) => { const [, m, d] = key.split("-"); return `${+d}.${+m}.`; };
  /** Fortschrittsring mit Prozentzahl in der Mitte (x zwischen 0 und 1). */
  const ring = (x, cls = "") => {
    const r = 42, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, Number(x) || 0));
    return `<span class="ring ${cls}" role="img" aria-label="${pct(v)}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="track" cx="50" cy="50" r="${r}"/>
      <circle class="val" cx="50" cy="50" r="${r}" stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}"/></svg><b class="num">${pct(v)}</b></span>`;
  };
  /** Weiche Linie durch die Punkte (x und y in Prozent), ohne Überschwingen. */
  const smooth = (pts) => pts.map(([x, y], i) => {
    if (!i) return `M${x},${y}`;
    const [px, py] = pts[i - 1], dx = (x - px) / 2;
    return `C${px + dx},${py} ${x - dx},${y} ${x},${y}`;
  }).join(" ");
  /** Zeichnet Quoten (optional), Kacheln je Aktionsart und den Tagesverlauf als Linie in el. */
  function drawInsights(el, d, sel = "invite", { rates = true } = {}) {
    const rate = (label, x, text) => `<div class="rate"><div class="label">${label}</div><div class="big num">${pct(x)}</div>
      <div class="meter"><i style="width:${Math.min(100, 100 * x)}%"></i></div><div class="sub">${text}</div></div>`;
    const draw = () => {
      const max = Math.max(1, ...d.daily.map((x) => x[sel]));
      const label = SENT.find((x) => x[0] === sel)[1];
      const n = d.daily.length;
      const pts = d.daily.map((x, i) => [n === 1 ? 50 : (100 * i) / (n - 1), 100 - (92 * x[sel]) / max]);
      const line = smooth(pts);
      el.innerHTML = `${rates ? `<div class="ins-rates">
          ${rate("Annahmequote", d.acceptRate, `${num(d.accepted)} von ${num(d.invited)} Eingeladenen haben angenommen`)}
          ${rate("Antwortquote", d.replyRate, `${num(d.replied)} von ${num(d.messaged)} Angeschriebenen haben geantwortet`)}
        </div>` : ""}
        <div class="ins-tiles" role="tablist" aria-label="Gesendete Aktionen">${SENT.map(([k, l, ic]) => `<button role="tab" aria-selected="${k === sel}" data-t="${k}" class="t-${k}">
          <span class="ico">${icon(ic)}</span><b class="num">${num(d.sent[k])}</b><span>${l}</span></button>`).join("")}</div>
        <div class="ins-title">${esc(label)} pro Tag</div>
        <div class="ins-chart" role="img" aria-label="${esc(label)} pro Tag, letzte ${d.days} Tage, höchstens ${max} an einem Tag">
          <div class="ins-y"><span class="num">${max}</span><span class="num">${Math.round(max / 2)}</span><span>0</span></div>
          <div class="ins-plot">
            <svg class="ins-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path class="area" d="${line} L100,100 L0,100 Z"/><path class="stroke" d="${line}"/></svg>
            <div class="ins-cross" hidden></div><div class="ins-dot" hidden></div>
            <div class="ins-bars">${d.daily.map((x, i) => `<span class="bar" data-i="${i}" data-tip="${esc(`${shortDay(x.day)}: ${x[sel]} ${label}`)}"></span>`).join("")}</div>
            <div class="ins-x"><span>${shortDay(d.daily[0].day)}</span><span>${shortDay(d.daily[Math.floor(n / 2)].day)}</span><span>Heute</span></div>
            <div class="ins-tip" hidden></div></div>
        </div>`;
      el.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { sel = b.dataset.t; draw(); el.querySelector(`[data-t="${sel}"]`)?.focus(); });
      const tip = el.querySelector(".ins-tip"), plot = el.querySelector(".ins-plot"), cross = el.querySelector(".ins-cross"), dot = el.querySelector(".ins-dot");
      el.querySelectorAll(".bar").forEach((bar) => {
        bar.onmouseenter = () => {
          const [x, y] = pts[+bar.dataset.i];
          cross.style.left = dot.style.left = `${x}%`;
          dot.style.top = `${(y / 100) * (plot.querySelector(".ins-line").getBoundingClientRect().height)}px`;
          cross.hidden = dot.hidden = false;
          tip.textContent = bar.dataset.tip; tip.hidden = false;
          const p = plot.getBoundingClientRect();
          tip.style.left = `${Math.min(p.width - tip.offsetWidth, Math.max(0, (x / 100) * p.width - tip.offsetWidth / 2))}px`;
        };
        bar.onmouseleave = () => { tip.hidden = cross.hidden = dot.hidden = true; };
      });
    };
    draw();
  }

  // ---- Status (gemeinsam für alle Seiten) ----
  let lastStatus = null;
  async function refreshStatus() {
    try {
      lastStatus = await api("/api/status");
      renderRunner();
      renderVersion();
      document.dispatchEvent(new CustomEvent("ob:status", { detail: lastStatus }));
    } catch { renderRunner(true); }
    return lastStatus;
  }

  let noticeShown = false;
  function renderVersion() {
    const el = document.querySelector(".ob-ver");
    if (el && lastStatus?.version) el.textContent = `Version ${lastStatus.version}`;
    const n = lastStatus?.updateNotice;
    if (!n || noticeShown || !document.querySelector(".ob-app")) return;
    noticeShown = true;
    const d = document.createElement("dialog");
    d.className = "ob-update";
    d.innerHTML = `<div class="dlg-body">${art("done")}<h2>Update auf Version ${esc(n.version)} installiert</h2>
      <p class="muted" style="margin:0 0 8px">Das ist neu:</p><ul>${n.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>
      <div class="dlg-foot"><button class="btn" value="ok">Alles klar</button></div>`;
    document.body.append(d);
    d.querySelector("button").onclick = () => d.close();
    d.onclose = () => { d.remove(); post("/api/app/seen-version").catch(() => {}); };
    d.showModal();
  }

  function renderRunner(offline = false) {
    const el = document.querySelector(".ob-runner");
    if (!el) return;
    const wasOpen = el.open;
    if (offline || !lastStatus) {
      el.className = "ob-runner";
      el.innerHTML = `<summary><span class="dot"></span>Keine Verbindung</summary><div class="pop"><div class="why">Das Programm im Hintergrund antwortet nicht. Starte Tria neu.</div></div>`;
      return;
    }
    const p = lastStatus.pause, wh = lastStatus.limits.workingHours;
    const idle = !p.paused && (lastStatus.activeCampaigns ?? 1) === 0;
    el.className = `ob-runner ${p.paused ? "paused" : idle ? "idle" : "run"}`;
    el.innerHTML = `<summary><span class="dot"></span><span class="rl">${p.paused ? "Planer pausiert" : idle ? "Planer bereit" : "Planer läuft"}</span>${p.paused ? `<span class="rs" aria-hidden="true">Pausiert</span>` : ""}${icon("down", "caret")}</summary>
      <div class="pop">${p.paused
        ? `<b>Pausiert</b><div class="why">${esc(p.reason ?? "")}</div><button class="btn sm" data-act="resume">${icon("play")}Fortsetzen</button>`
        : `<b>${idle ? "Bereit, noch keine Kampagne aktiv" : "Arbeitet automatisch"}</b><div class="why">${esc(lastStatus.guard?.reason ?? "")}${(lastStatus.guard?.notes ?? []).map((n) => `<br>${esc(n)}`).join("")}<br>${wh.start}–${wh.end} Uhr${wh.end < wh.start ? " (über Mitternacht)" : ""}, ${dayList(wh.days)}</div><button class="btn sm sec" data-act="pause">${icon("pause")}Pausieren</button>`}</div>`;
    el.open = wasOpen;
    el.querySelector("button").onclick = guard(async (ev) => {
      const act = ev.currentTarget.dataset.act;
      await post(act === "pause" ? "/api/pause" : "/api/resume");
      toast(act === "pause" ? "Planer pausiert" : "Planer läuft wieder");
      el.open = false;
      refreshStatus();
    });
    const who = document.querySelector(".ob-who");
    if (who) {
      const name = String(lastStatus.linkedinName ?? "").trim();
      const [a, b] = name.split(/\s+/);
      who.innerHTML = name ? `<span class="avatar">${esc(initials(a, b))}</span>${esc(name)}` : `<a href="/settings.html">LinkedIn verbinden</a>`;
    }
    const replied = lastStatus.unread ?? 0;
    for (const inbox of document.querySelectorAll('.ob-nav a[data-id="inbox"]')) {
      inbox.querySelector(".count")?.remove();
      if (replied) inbox.insertAdjacentHTML("beforeend", `<span class="count">${replied > 99 ? "99+" : replied}</span>`);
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

  // ---- Hülle aufbauen ----
  async function moduleExists(href) {
    const key = `ob-mod:${href}`;
    // nur Treffer merken, damit eine neu hinzugekommene Seite beim nächsten Laden erscheint
    try { if (sessionStorage.getItem(key) === "1") return true; } catch {}
    let ok = false;
    try { ok = (await fetch(href, { method: "HEAD" })).ok; } catch {}
    if (ok) try { sessionStorage.setItem(key, "1"); } catch {}
    return ok;
  }

  // ---- Installierbare App (PWA) ----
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
    addHead("meta", { name: "theme-color", content: "#f4f5f3" });
    addHead("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    addHead("meta", { name: "mobile-web-app-capable", content: "yes" });
    addHead("meta", { name: "apple-mobile-web-app-title", content: "Tria" });
    addHead("meta", { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" });
    // Bildschirmränder (Notch, Home-Balken) per CSS berücksichtigen
    const vp = document.head.querySelector('meta[name="viewport"]');
    if (vp && !vp.content.includes("viewport-fit")) vp.content += ", viewport-fit=cover";
    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service Worker:", e));
    }
  }
  setupPwa();

  // Am Handy startet die eigene Handy-Ansicht (public/m/). "Desktop-Ansicht" dort schaltet das ab.
  const MOBILE_TARGET = { dashboard: "/m/", inbox: "/m/#nachrichten", campaigns: "/m/#kampagnen", calendar: "/m/#termine" };
  function toMobile() {
    let desktop = false;
    try { desktop = localStorage.getItem("ob-desktop") === "1"; } catch {}
    const phone = matchMedia("(max-width: 640px) and (pointer: coarse)").matches;
    const target = MOBILE_TARGET[document.body?.dataset.page ?? ""];
    if (phone && !desktop && target) { location.replace(target); return true; }
    return false;
  }

  // Seiten, die Mitarbeiter und Leser sehen dürfen (der Rest ist für Verwalter und Inhaber)
  const TEAM_PAGES = ["contacts", "campaigns", "queue"];
  let teamInfo = null;
  const teamReady = (async () => {
    try {
      const res = await fetch("/api/team/me", { headers: { "X-Outreach": "1" } });
      if (res.ok) teamInfo = await res.json();
    } catch { /* nicht erreichbar: Oberfläche ohne Team-Teil */ }
    return teamInfo;
  })();

  /** Kontowechsel, Rolle und eingeschränkte Menüs. Ein einziges Konto und der Inhaber sehen weiterhin alles wie bisher. */
  async function setupTeam(app, page) {
    const me = await teamReady;
    if (!me) return;
    // Auswahl merken (veraltete Auswahl wird durch das vom Server gewählte Konto ersetzt)
    const known = me.accounts.some((a) => String(a.id) === savedAccount());
    try { if (!known) localStorage.removeItem(ACCOUNT_KEY); } catch {}
    const current = known ? savedAccount() : String(me.accountId);
    const bar = app.querySelector(".ob-bar");
    if (me.accounts.length > 1) {
      const sel = document.createElement("select");
      sel.className = "ob-account"; sel.setAttribute("aria-label", "LinkedIn-Konto");
      sel.innerHTML = me.accounts.map((a) => `<option value="${a.id}" ${String(a.id) === current ? "selected" : ""}>${esc(a.name)}${a.active ? "" : " (aus)"}</option>`).join("");
      sel.onchange = () => { try { localStorage.setItem(ACCOUNT_KEY, sel.value); } catch {} location.reload(); };
      bar.insertBefore(sel, bar.querySelector(".ob-who"));
    }
    if (me.role !== "owner") {
      const who = bar.querySelector(".ob-who");
      const label = { admin: "Verwalter", member: "Mitarbeiter", viewer: "Leser" }[me.role] ?? me.role;
      if (who) who.innerHTML = `<span class="badge">${esc(me.name)} · ${esc(label)}</span>`;
    }
    if (!me.canConfigure) {
      // Mitarbeiter und Leser: nur Kontakte und Kampagnen
      for (const a of app.querySelectorAll(".ob-nav a[data-id]")) if (!TEAM_PAGES.includes(a.dataset.id)) a.remove();
      for (const d of app.querySelectorAll(".ob-nav details")) if (!d.querySelector("a")) d.remove();
      for (const g of app.querySelectorAll(".ob-navgroup")) g.remove();
      for (const el of app.querySelectorAll(".ob-bar > a.btn")) if (me.role === "viewer") el.remove();
      if (!TEAM_PAGES.includes(page) && page !== "team") location.replace("/campaigns.html");
    }
    if (me.role === "viewer") document.body.classList.add("ob-readonly");
    if (me.canManage) {
      const set = app.querySelector('.ob-nav a[data-id="settings"]');
      if (set) set.insertAdjacentHTML("beforebegin", `<a href="/team.html" data-id="team" class="${page === "team" ? "on" : ""}" ${page === "team" ? 'aria-current="page"' : ""}>${icon("users")}<span>Team und Konten</span></a>`);
    } else if (page === "team") location.replace("/");
  }

  async function setupRemote(app) {
    let s = null;
    try { s = await (await fetch("/api/auth/status")).json(); } catch { return; }
    if (!s?.remote) return;
    const btn = document.createElement("button");
    btn.className = "ob-theme"; btn.type = "button"; btn.textContent = "Abmelden";
    btn.onclick = guard(async () => { await post("/api/auth/logout"); location.href = "/login.html"; });
    app.querySelector(".ob-side-foot").append(btn);
    setupPcPush(app);
  }

  /** Meldungen für Geräte, auf denen kein Windows-Programm läuft (PC im Browser über das Netz): Web Push, Dienst src/push.ts. */
  async function setupPcPush(app) {
    if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
    const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready.catch(() => null);
    if (!reg) return;
    const device = () => (/Edg\//.test(navigator.userAgent) ? "PC (Edge)" : /Firefox/.test(navigator.userAgent) ? "PC (Firefox)" : "PC (Chrome)");
    const save = (sub) => post("/api/push/subscribe", { subscription: sub.toJSON(), device: device() });
    const btn = document.createElement("button");
    btn.className = "ob-theme"; btn.type = "button";
    const BLOCKED = "Im Browser unter Website-Einstellungen (Schloss neben der Adresse) Benachrichtigungen erlauben.";
    const draw = async () => {
      const on = Notification.permission === "granted" && !!(await reg.pushManager.getSubscription());
      const denied = Notification.permission === "denied";
      const label = on ? "Meldungen an" : denied ? "Meldungen blockiert" : "Meldungen einschalten";
      btn.innerHTML = icon("bell") + `<span>${label}</span>`;
      if (on) btn.querySelector("svg").style.fill = "currentColor";
      btn.title = on ? "Meldungen an. Zum Ausschalten klicken" : denied ? BLOCKED : "Neue Nachrichten als Windows-Meldung auf diesem PC (im eigenen Programmfenster zeigt das Windows-Programm sie schon)";
      return on;
    };
    btn.onclick = guard(async () => {
      if (await draw()) { const s = await reg.pushManager.getSubscription(); await post("/api/push/unsubscribe", { endpoint: s.endpoint }); await s.unsubscribe(); toast("Meldungen aus."); }
      else {
        if ((await Notification.requestPermission()) !== "granted") { toast("Meldungen sind blockiert. " + BLOCKED, "err"); return draw(); }
        const { publicKey } = await api("/api/push/status");
        await save(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
        await post("/api/push/test");
        toast("Meldungen an. Eine Testmeldung ist unterwegs.");
      }
      draw();
    });
    app.querySelector(".ob-side-foot").append(btn);
    await draw();
    // Abo beim Öffnen auffrischen, falls der Server es verloren hat
    const cur = await reg.pushManager.getSubscription();
    if (cur && Notification.permission === "granted") save(cur).catch(() => {});
  }

  function applyTheme() {
    let t = null;
    try { t = localStorage.getItem("ob-theme"); } catch {}
    if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  }
  applyTheme();

  /** Statische Seiten schreiben <svg data-i="name"></svg>; hier kommen die Pfade hinein. */
  function fillIcons(root = document) {
    for (const svg of root.querySelectorAll("svg[data-i]")) {
      if (!svg.childElementCount && ICONS[svg.dataset.i]) svg.innerHTML = ICONS[svg.dataset.i];
    }
  }

  /** Barrierefreiheit: Beschriftungen mit ihrem Feld verbinden, auch bei nachgeladenen Formularen.
      Eine Beschriftung ohne "for" gehört zum nächsten Feld im selben Block; Felder ganz ohne Beschriftung
      bekommen ihren Platzhalter oder Titel als Namen. */
  let labelSeq = 0;
  function labelControls(root = document) {
    const CONTROL = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea";
    for (const l of root.querySelectorAll("label:not([for])")) {
      if (l.querySelector("input, select, textarea")) continue;
      const box = l.parentElement;
      const c = (l.nextElementSibling?.matches(CONTROL) ? l.nextElementSibling : null)
        ?? (l.nextElementSibling?.querySelector(CONTROL) ?? null) ?? box?.querySelector(CONTROL);
      if (!c || (c.labels && c.labels.length)) continue;
      if (!c.id) c.id = `ob-f${++labelSeq}`;
      l.htmlFor = c.id;
    }
    for (const c of root.querySelectorAll(CONTROL)) {
      if ((c.labels && c.labels.length) || c.hasAttribute("aria-label") || c.hasAttribute("aria-labelledby")) continue;
      const name = c.getAttribute("title") || c.getAttribute("placeholder");
      if (name) c.setAttribute("aria-label", name);
    }
  }
  function watchLabels() {
    labelControls();
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => labelControls(), 60); })
      .observe(document.body, { childList: true, subtree: true });
  }

  function build() {
    fillIcons();
    watchLabels();
    // data-shell="off": Seite baut ihre eigene Oberfläche (Handy-Ansicht) und nutzt nur die Hilfsfunktionen
    if (document.querySelector(".ob-app") || document.body.dataset.shell === "off" || toMobile()) return;
    const page = document.body.dataset.page ?? "";
    const app = document.createElement("div");
    app.className = "ob-app";
    // E-Mail gehört zur Inbox (ein gemeinsamer Menüpunkt, die Postfächer wählt man über die Reiter)
    const isOn = (id) => id === page || (id === "inbox" && page === "email");
    const link = (n, sub = false) => `<a href="${n.href}" data-id="${n.id}" title="${esc(n.label)}" class="${isOn(n.id) ? "on" : ""}" ${isOn(n.id) ? 'aria-current="page"' : ""}>${sub ? "" : icon(n.icon)}<span>${esc(n.label)}</span></a>`;
    const nav = NAV.map((n) => n.sub
      ? `<details class="${n.sub.some((x) => x.id === page) ? "on" : ""}" ${n.sub.some((x) => x.id === page) ? "open" : ""}><summary title="${esc(n.label)}">${icon(n.icon)}<span>${esc(n.label)}</span>${icon("down", "caret")}</summary>
          <div class="sub">${n.sub.map((x) => link(x, true)).join("")}</div></details>`
      : n.group !== undefined ? `<div class="ob-navgroup">${esc(n.group)}</div>` : link(n)).join("");
    if (MINI_PAGES.includes(page)) document.body.classList.add("ob-mini");
    app.innerHTML = `
      <aside class="ob-side" aria-label="Seitenleiste">
        <a class="ob-brand" href="/">
          <svg width="30" height="30" viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#005b8d"/><path d="M256 150L168 340M256 150L344 340M168 340H344" stroke="#ffffff" stroke-width="26" stroke-linejoin="round" fill="none"/><circle cx="256" cy="150" r="46" fill="#ffffff"/><circle cx="168" cy="340" r="46" fill="#ffffff"/><circle cx="344" cy="340" r="46" fill="#ffffff"/></svg>
          <span>Tria</span>
        </a>
        <nav class="ob-nav" aria-label="Hauptmenü">${nav}</nav>
        <div class="ob-side-foot">
          <button class="ob-theme" type="button"></button>
          <button class="ob-collapse" type="button" title="Leiste ein- oder ausklappen">${icon("left")}<span>Leiste einklappen</span></button>
          <div class="ob-ver" title="Installierte Version"></div>
        </div>
      </aside>
      <main class="ob-main" id="inhalt" tabindex="-1">
        <div class="ob-bar">
          <a class="btn sec" href="/campaigns.html#neu" aria-label="Kampagne starten">${icon("rocket")}<span class="lbl">Kampagne starten</span></a>
          <button class="btn sec ob-cmd" type="button" aria-keyshortcuts="Control+K Meta+K" aria-label="Befehle öffnen (Strg+K)">${icon("search")}<span class="lbl">Befehle</span><kbd>Strg K</kbd></button>
          <details class="ob-runner"><summary><span class="dot"></span>Lade Status …</summary></details>
          <span class="ob-who"></span>
        </div>
      </main>`;
    const main = app.querySelector(".ob-main");
    while (document.body.firstChild) main.append(document.body.firstChild);
    document.body.append(app);
    document.body.prepend(Object.assign(document.createElement("a"), { className: "ob-skip", href: "#inhalt", textContent: "Zum Inhalt springen" }));
    // Klick auf "Kampagnen" in der eingeklappten Leiste öffnet die Kampagnenliste
    app.querySelector(".ob-nav details summary").addEventListener("click", (e) => {
      if (document.body.classList.contains("ob-mini") && matchMedia("(min-width: 861px)").matches) { e.preventDefault(); location.href = "/campaigns.html"; }
    });
    app.querySelector(".ob-cmd").onclick = openPalette;
    app.querySelector(".ob-collapse").onclick = () => document.body.classList.toggle("ob-mini");
    document.addEventListener("click", (e) => {
      const r = app.querySelector(".ob-runner");
      if (r?.open && !r.contains(e.target)) r.open = false;
    });

    // Menüknopf für schmale Fenster in die obere Leiste
    const burger = document.createElement("button");
    burger.className = "btn sec icon ob-burger"; burger.type = "button";
    burger.setAttribute("aria-label", "Menü öffnen"); burger.innerHTML = icon("menu");
    burger.onclick = () => document.body.classList.toggle("ob-open");
    main.querySelector(".ob-bar").prepend(burger);
    document.addEventListener("click", (e) => {
      if (document.body.classList.contains("ob-open") && !e.target.closest(".ob-side, .ob-burger")) document.body.classList.remove("ob-open");
    });

    const themeBtn = app.querySelector(".ob-theme");
    const isDark = () => getComputedStyle(document.documentElement).colorScheme.includes("dark");
    const drawTheme = () => {
      themeBtn.innerHTML = isDark()
        ? icon("sun") + "<span>Helles Design</span>"
        : icon("moon") + "<span>Dunkles Design</span>";
      themeBtn.title = themeBtn.textContent;
    };
    themeBtn.onclick = () => {
      try { localStorage.setItem("ob-theme", isDark() ? "light" : "dark"); } catch {}
      applyTheme(); drawTheme();
    };
    drawTheme();

    for (const n of NAV_FLAT.filter((x) => x.module && x.id !== page)) {
      moduleExists(n.href).then((ok) => {
        if (ok) return;
        const a = app.querySelector(`.ob-nav a[data-id="${n.id}"]`);
        a.classList.add("off"); a.setAttribute("aria-disabled", "true"); a.title = "Wird gerade gebaut";
        a.insertAdjacentHTML("beforeend", '<span class="soon">bald</span>');
      });
    }

    setupRemote(app);
    setupTeam(app, page);
    drawCredit();
    refreshStatus();
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 30000);
  }

  /** Ladefehler statt endlosem Skelett: kurze Meldung mit "Nochmal versuchen". cols: Spaltenzahl, wenn el eine Tabelle ist. */
  function loadFail(el, retry, cols) {
    const box = `<div class="empty" role="alert"><b>Das hat nicht geklappt</b>Tria antwortet gerade nicht. Bitte versuche es gleich noch einmal.<br><button type="button" class="btn sec sm" style="margin-top:12px">Nochmal versuchen</button></div>`;
    el.innerHTML = cols ? `<tr><td colspan="${cols}">${box}</td></tr>` : el.tagName === "UL" ? `<li>${box}</li>` : box;
    const b = el.querySelector("button");
    b.onclick = async () => { b.disabled = true; b.textContent = "Versuche …"; try { await retry(); } catch { loadFail(el, retry, cols); } };
    b.focus({ preventScroll: true });
  }
  window.OB = { loadFail, avImg, api, post, esc, toast, scrollFade, confirm: confirmDlg, guard, fmtDate, rel, toDate, initials, person, icon, art, loadOwn, fillIcons, newCampaignMenu, seqSummary, drawInsights, ring, pct, stateBadge, STATES, ACTIONS, ACTION, days, dayList,
    isLinkedIn, parseSteps, num, refreshStatus, team: teamReady, ACCOUNT_KEY, get status() { return lastStatus; } };

  loadOwn();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
