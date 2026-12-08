/*
 * Handy-Ansicht von Tria.
 * Startet in der Liste der Antworten (wie eine Mail-App). Wischen nach rechts: antworten in LinkedIn
 * oder per E-Mail. Wischen nach links: erledigt. Der Planer sitzt unten im Daumenbereich.
 * Daten: GET /api/m/overview (src/mobile/routes.ts).
 */
(() => {
  const { api, post, esc, rel, icon, initials, isLinkedIn, num } = OB;
  const $ = (s) => document.querySelector(s);
  const ACT = { visit: ["Profilbesuch", "Profilbesuche"], invite: ["Einladung", "Einladungen"], message: ["Nachricht", "Nachrichten"], email: ["E-Mail", "E-Mails"], follow: ["Folgen", "Folgen"], like: ["Like", "Likes"], endorse: ["Bestätigung", "Bestätigungen"], react: ["Reaktion", "Reaktionen"] };
  // sun, monitor, chevron, logout liegen mit den übrigen Lucide-Icons in shell.js
  const micon = (n, cls = "") => OB.icon(n, cls);
  // Neu seit dem letzten Öffnen: Punkt an der Zeile
  let lastSeen = 0;
  try { lastSeen = Number(localStorage.getItem("ob-m-seen") || 0); } catch {}
  const plural = (n, [one, many]) => `${num(n)} ${n === 1 ? one : many}`;

  // Wer die Handy-Ansicht öffnet, will sie: Desktop-Wunsch zurücksetzen
  try { localStorage.removeItem("ob-desktop"); } catch {}

  let data = null, view = "replies", remote = false, loading = false;
  // LinkedIn-Konto und Rolle (Team): Mitarbeiter und Leser sehen am Handy nur Kampagnen des zugewiesenen Kontos
  let me = null;
  const restricted = () => !!me && !me.canConfigure;
  const accountName = () => (me && me.accounts.length > 1 ? me.accounts.find((a) => a.id === me.accountId)?.name ?? "" : "");
  let convs = null, convLoading = false, convFilter = "", liSub = "all", convQuery = "", qTimer = 0;
  const VIEWS = ["overview", "messages", "campaigns", "contacts", "appts"];
  const TITLES = { overview: "Übersicht", messages: "Inbox", campaigns: "Kampagnen", contacts: "Kontakte", appts: "Termine" };
  const TABS = { overview: ["home", "Übersicht"], contacts: ["users", "Kontakte"], messages: ["inbox", "Inbox"], campaigns: ["flag", "Kampagnen"], appts: ["calendar", "Termine"] };
  const tabHtml = (v, n = 0) => `${icon(TABS[v][0], "m-tabico")}<span>${TABS[v][1]}</span>${n ? `<i class="n">${n > 99 ? "99+" : num(n)}</i>` : ""}`;

  // ---- Laden ----
  async function load({ quiet = false } = {}) {
    if (loading) return;
    loading = true;
    if (!data && !quiet) skeleton();
    try {
      if (!me) me = await OB.team; // Rolle zuerst klären, damit Mitarbeiter keine gesperrten Seiten anfragen
      data = await api("/api/m/overview");
      const ver = document.getElementById("mVer");
      if (ver && data.version) ver.textContent = `Version ${data.version}`;
      $("#banner").hidden = true;
      render();
      if (!restricted()) loadConvs();
    } catch (e) {
      const down = e instanceof TypeError || [502, 503, 504].includes(e.status);
      banner(down ? "Bot startet gerade neu …" : e.message);
      if (down) { clearTimeout(window.__retry); window.__retry = setTimeout(() => load(), 4000); }
      if (!data) $("#campaigns").innerHTML = "";
    } finally { loading = false; }
  }
  function banner(text) {
    const b = $("#banner");
    b.innerHTML = `<span>${esc(text)}</span><button type="button">Erneut versuchen</button>`;
    b.querySelector("button").onclick = () => load();
    b.hidden = false;
  }
  function skeleton() {
    const row = `<li class="m-skel" aria-hidden="true"><span class="skel"></span><div><span class="skel" style="width:55%"></span><span class="skel" style="width:80%"></span></div></li>`;
    $("#convs").innerHTML = row.repeat(5);
    $("#campaigns").innerHTML = row.repeat(3);
  }

  // ---- Darstellung ----
  function render() {
    renderCampaigns();
    renderDock();
    if (view === "overview") renderOverview();
    if (!$("#sheetPlanner").hidden) renderPlanner();
  }

  const open = () => data.replies.filter((r) => !r.handled_at);
  const done = () => data.replies.filter((r) => r.handled_at);

  function replyRow(r) {
    const sub = [r.position, r.company].filter(Boolean).join(" bei ") || r.email || "";
    const fresh = !r.handled_at && OB.toDate(r.at)?.getTime() > lastSeen;
    return `<li class="m-row ${fresh ? "m-new" : ""}" data-id="${r.id}">
      <div class="m-acts" aria-hidden="true"><span class="go">${icon("msg", "m-ico")}</span><span class="ok">${icon("check", "m-ico")}</span></div>
      <button class="m-main" type="button" aria-label="${esc(`${r.first_name} ${r.last_name}`)}, ${esc(r.campaign)}, ${esc(rel(r.at))}${fresh ? ", neu" : ""}">
        <span class="avatar">${esc(initials(r.first_name, r.last_name))}</span>
        <span class="m-txt">
          <span class="m-line1"><b>${esc(`${r.first_name} ${r.last_name}`.trim() || r.email || "Ohne Namen")}</b><span class="m-time">${esc(rel(r.at))}</span></span>
          ${sub ? `<span class="m-sub">${esc(sub)}</span>` : ""}
          <span class="m-meta">${esc(r.campaign)}</span>
        </span>
      </button></li>`;
  }

  /** Kurzstand eines A/B-Tests für die Kampagnenzeile. */
  function abNote(ab) {
    if (!ab) return "";
    const pc = (x) => (x.rate === null ? "–" : `${Math.round(100 * x.rate)} %`);
    if (ab.winner === "A" || ab.winner === "B") return `A/B: ${ab.winner} gewinnt (A ${pc(ab.a)}, B ${pc(ab.b)})`;
    if (ab.winner === "none") return "A/B: kein Unterschied";
    return `A/B läuft (A ${ab.a.reached}, B ${ab.b.reached} von ${ab.minSample})`;
  }
  function renderCampaigns() {
    const list = data.campaigns;
    $("#campaigns").innerHTML = list.length ? list.map((k) => {
      const total = k.enrolled || 0;
      const pct = (n) => (total ? (100 * (n || 0)) / total : 0);
      const parts = [
        k.active ? "" : "Gestoppt",
        k.running && k.active ? `${num(k.running)} laufen` : "",
        k.replied ? plural(k.replied, ["Antwort", "Antworten"]) : "",
        k.done ? `${num(k.done)} fertig` : "",
        k.conditions ? "mit Bedingung" : "",
        abNote(k.ab),
        k.failed ? `${num(k.failed)} Fehler` : "",
      ].filter(Boolean);
      return `<li class="m-camp ${k.active ? "" : "off"}">
        <button type="button" class="m-camp-open" data-open="${k.id}"><span class="m-txt">
          <b>${esc(k.name)}</b>
          <span class="m-meta">${total ? esc(parts.join(" · ") || `${num(total)} Kontakte`) : `${k.active ? "" : "Gestoppt · "}Noch keine Kontakte`}</span>
          ${total ? `<span class="m-bar" aria-hidden="true"><i class="b-prog" style="width:${pct((k.replied || 0) + (k.done || 0))}%"></i><i class="b-fail" style="width:${pct(k.failed)}%"></i></span>` : ""}
        </span><span class="sr">Verlauf ansehen</span></button>
        <button class="m-switch" type="button" role="switch" aria-checked="${k.active ? "true" : "false"}" aria-label="${esc(k.name)} ${k.active ? "läuft" : "gestoppt"}" data-camp="${k.id}"></button>
      </li>`;
    }).join("") : `<li class="m-empty">${icon("flag", "m-ico")}<b>Noch keine Kampagne</b>Kampagnen baust du in der PC-Ansicht. Danach startest und stoppst du sie hier und siehst den Verlauf.<a class="m-big" href="/campaigns.html#neu" data-desktop>${icon("monitor")}In der PC-Ansicht anlegen</a></li>`;
    document.querySelectorAll("[data-camp]").forEach((b) => b.onclick = () => toggleCampaign(+b.dataset.camp, b));
    document.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => openCampaign(+b.dataset.open));
    document.querySelectorAll("#campaigns [data-desktop]").forEach((a) => a.onclick = () => { try { localStorage.setItem("ob-desktop", "1"); } catch {} });
  }

  // ---- Bericht: Woche und Kampagnenvergleich ----
  const rpPct = (x) => `${num(100 * x, 1)} %`;
  const rpDay = (k) => { const [, m, d] = k.split("-"); return `${+d}.${+m}.`; };
  let rpWeek = "cur", rpMonday = null, rpAt = 0;
  function rpDelta(cur, prev, { rate = false, bad = false } = {}) {
    const d = cur - prev;
    if (Math.abs(d) < (rate ? 0.0005 : 0.5)) return `<small>wie Vorwoche</small>`;
    const txt = rate ? `${num(Math.abs(100 * d), 1)} Pkt.` : num(Math.abs(d));
    return `<small class="${d > 0 ? "up" : "down"} ${bad ? (d > 0 ? "bad" : "good") : ""}">${d > 0 ? "▲" : "▼"} ${txt} zur Vorwoche</small>`;
  }
  const dayAgo = (n) => {
    const t = new Date(); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() - n);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  const mondayOf = (offset) => {
    const t = new Date(); t.setHours(12, 0, 0, 0);
    t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 7 * offset);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  async function loadReport({ force = false } = {}) {
    if (!force && Date.now() - rpAt < 60_000 && rpMonday === mondayOf(rpWeek === "cur" ? 0 : -1)) return;
    const start = mondayOf(rpWeek === "cur" ? 0 : -1);
    try {
      const [r, cmp] = await Promise.all([api(`/api/reports/week?start=${start}`), api(`/api/reports/range?from=${dayAgo(29)}&to=${dayAgo(0)}`)]);
      rpAt = Date.now(); rpMonday = start;
      const c = r.current, p = r.previous;
      $("#rpRange").textContent = `${rpDay(r.from)} bis ${rpDay(r.to)}${r.partial ? " · läuft noch" : ""}`;
      const tile = (l, big, sub) => `<div class="m-rp-tile"><span>${l}</span><b>${big}</b>${sub}</div>`;
      $("#rpTiles").innerHTML =
        tile("Antworten", num(c.replied), rpDelta(c.replied, p.replied)) +
        tile("Annahmequote", c.invited ? rpPct(c.acceptRate) : "–", c.invited ? rpDelta(c.acceptRate, p.acceptRate, { rate: true }) : "<small>keine Einladungen</small>") +
        tile("Termine", num(c.appointments), rpDelta(c.appointments, p.appointments)) +
        tile("Fehler", num(c.errors), rpDelta(c.errors, p.errors, { bad: true }));
      const best = cmp.campaigns.filter((k) => k.messaged >= 5).sort((a, b) => b.replyRate - a.replyRate)[0];
      $("#rpCmp").innerHTML = cmp.campaigns.length ? cmp.campaigns.map((k) => `<li class="m-rp-row ${k.active ? "" : "off"}">
        <b>${esc(k.name)}</b>
        <span class="m-meta">${esc([
          plural(k.replied, ["Antwort", "Antworten"]),
          k.messaged ? `${rpPct(k.replyRate)} Antwortquote` : "",
          k.invited ? `${rpPct(k.acceptRate)} angenommen` : "",
          k.appointments ? plural(k.appointments, ["Termin", "Termine"]) : "",
          k.errors ? plural(k.errors, ["Fehler", "Fehler"]) : "",
          best && best.id === k.id ? "beste Quote" : "",
        ].filter(Boolean).join(" · "))}</span>
        <span class="m-bar" aria-hidden="true"><i class="b-prog" style="width:${100 * k.replyRate}%"></i></span></li>`).join("")
        : `<li class="m-empty">Noch keine Kampagne.</li>`;
      OBCharts.bars($("#rpChart"), cmp.daily.map((d) => ({ day: d.day, value: d.sent })), { height: 150 });
      const q = `from=${cmp.from}&to=${cmp.to}`;
      $("#rpDl").innerHTML = `<a href="/api/reports/export.pdf?${q}" download>PDF laden</a><a href="/api/reports/export.csv?${q}&art=kampagnen" download>CSV laden</a>`;
    } catch (e) { $("#rpTiles").innerHTML = `<p class="m-foot-hint">${esc(e.message)}</p>`; }
  }
  $("#rpTog").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    rpWeek = b.dataset.w;
    document.querySelectorAll("#rpTog button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    loadReport({ force: true });
  });

  function quotaLine() {
    const u = data.usage;
    const pick = ["invite", "visit", "message", "email"].filter((t) => u[t].quota > 0).slice(0, 1);
    return pick.map((t) => `${num(u[t].today)}/${num(u[t].quota)} ${ACT[t][1]}`).join(" · ");
  }
  /** Nächster Arbeitsbeginn als kurzer Text, z. B. "9 Uhr" oder "Mo 9 Uhr". */
  function nextStart() {
    const { start, days = [] } = data.workingHours;
    const now = new Date();
    for (let i = 0; i < 8; i++) {
      const d = new Date(now); d.setDate(now.getDate() + i); d.setHours(start, 0, 0, 0);
      if (days.includes(d.getDay()) && d > now) {
        return i === 0 ? `${start} Uhr` : i === 1 ? `morgen ${start} Uhr` : `${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][d.getDay()]} ${start} Uhr`;
      }
    }
    return "zur Arbeitszeit";
  }
  function plannerState() {
    if (data.pause.paused) return { cls: "paused", title: "Planer pausiert", sub: data.pause.reason || "Manuell pausiert" };
    if (data.guard && data.guard.level === "stop") return { cls: "paused", title: "Planer steht", sub: data.guard.reason };
    const note = data.guard && data.guard.notes[0] ? ` ${data.guard.notes[0]}` : "";
    if (!data.workingNow) return { cls: "", title: `Wartet bis ${nextStart()}`, sub: `Heute ${quotaLine()}${note}` };
    return { cls: "live", title: "Planer läuft", sub: `Heute ${quotaLine()}${note}` };
  }
  function renderDock() {
    const s = plannerState();
    $("#dockDot").className = `m-dot ${s.cls}`;
    $("#dockTitle").textContent = data.pause.paused ? "Pausiert" : data.guard && data.guard.level === "stop" ? "Steht" : data.workingNow ? "Läuft" : "Wartet";
    $("#dockSub").textContent = s.sub;
    const btn = $("#dockBtn");
    btn.hidden = false;
    btn.className = `m-big ${data.pause.paused ? "primary" : ""}`;
    btn.innerHTML = data.pause.paused ? `${icon("play")}Fortsetzen` : `${icon("pause")}Pausieren`;
  }

  function renderPlanner() {
    const s = plannerState();
    $("#plSub").textContent = data.pause.paused || s.cls === "paused" ? (data.pause.paused ? `Der Planer ist pausiert. ${data.pause.reason && data.pause.reason !== "Manuell pausiert" ? data.pause.reason : "Es wird nichts gesendet."}` : `${s.title}: ${s.sub}`) : `${s.title}. ${(data.guard?.notes ?? []).join(" ")}`.trim();
    $("#quota").innerHTML = Object.entries(ACT).map(([t, names]) => {
      const u = data.usage[t];
      const p = u.quota ? Math.min(100, (100 * u.today) / u.quota) : 0;
      return `<li class="${u.quota && u.today >= u.quota ? "full" : ""}"><span>${esc(names[1])}</span><span class="num">${num(u.today)} von ${num(u.quota)}</span>
        <span class="m-bar" role="progressbar" aria-label="${esc(names[1])} heute" aria-valuemin="0" aria-valuemax="${u.quota}" aria-valuenow="${u.today}"><i style="width:${p}%"></i></span></li>`;
    }).join("");
    $("#recent").innerHTML = data.recent.length ? data.recent.map((a) => `<li>
      <span class="${a.ok ? "" : "bad"}">${esc(ACT[a.type]?.[0] ?? a.type)}${a.ok ? "" : " fehlgeschlagen"}</span>
      <span class="m-meta">${esc(`${a.first_name ?? ""} ${a.last_name ?? ""}`.trim())}</span>
      <span class="m-time">${esc(rel(a.at))}</span></li>`).join("") : `<li class="m-meta">Heute ist noch nichts passiert.</li>`;
  }

  // ---- Nachrichten (gemeinsame Inbox) ----
  // Profilbild mit Initialen als Ersatz (LinkedIn-Adressen laufen ab: bei Fehler bleiben die Initialen)
  const avatar = (url, ini) => `<span class="avatar">${esc(ini)}${url ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ""}</span>`;
  // Vorschau als lesbarer Text: Adressen werden zur Domain, Zitat-Zeichen am Anfang entfallen
  const plain = (t) => String(t ?? "").replace(/https?:\/\/(?:www\.)?([^\s/?#]+)\S*/g, "$1").replace(/\s+htt\S*$/, "").replace(/\S+@\S+/g, "").replace(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?:\s+\1)+/gi, "$1").replace(/\s{2,}/g, " ").replace(/^[>\s]+/, "").trim();
  const convName = (c) => `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || (c.counterpart_name || c.counterpart_address || "").replace(/^[^@\s]*@/, "") || "Unbekannt";
  async function setSchedCount() {
    const n = await OB.scheduled.count(), b = $("#schedLink");
    b.hidden = !n; b.innerHTML = `${icon("clock")}${n} geplante Nachricht${n === 1 ? "" : "en"}`;
  }
  $("#schedLink").onclick = () => OB.scheduled.openList({ onChange: () => setSchedCount() });
  /** Die gewählte Liste fragt der Server selbst ab (Kanal, Postfach, Antworten/Gesendet), das Handy lädt nicht mehr nur die letzten 80 Unterhaltungen. */
  const PAGE = 40;
  let convMore = false, convView = "";
  const viewKey = () => `${convFilter}|${convFilter === "linkedin" ? liSub : ""}|${convQuery}`;
  function viewParams() {
    if (convFilter === "linkedin") return "&channel=linkedin" + (liSub === "sent" ? "&replied=none" : liSub === "replied" ? "&replied=yes" : "");
    if (convFilter.startsWith("box:")) return `&channel=email&account=${encodeURIComponent(convFilter.slice(4))}`;
    return "";
  }
  async function loadConvs(more = false) {
    if (convLoading) return;
    convLoading = true;
    try {
      const view = viewKey();
      const n = more ? PAGE : Math.min(200, Math.max(PAGE, view === convView && convs ? convs.length : 0));
      const last = more && convs?.length ? convs[convs.length - 1] : null;
      const before = last ? `&before=${encodeURIComponent(last.last_at)}&beforeId=${last.id}` : "";
      const [list, st] = await Promise.all([api(`/api/inbox/conversations?limit=${n}${viewParams()}${before}${convQuery ? `&q=${encodeURIComponent(convQuery)}` : ""}`), api("/api/inbox/status")]);
      // Ansicht wurde während des Ladens gewechselt: Ergebnis verwerfen, unten wird neu geladen
      if (view === viewKey()) {
        convs = more ? [...convs, ...list.filter((c) => !convs.some((x) => x.id === c.id))] : list;
        convMore = list.length >= n;
        convView = view;
      }
      window.OutreachApp?.badge?.(st.unread | 0);
      renderConvs(st);
      setSchedCount();
    } catch { /* Nachrichten sind optional, Fehler zeigt das Banner bereits */ }
    finally { convLoading = false; }
    // Ansicht wurde während des Ladens gewechselt (oder die Reiter standen noch nicht fest): neu laden
    if (viewKey() !== convView) loadConvs();
  }
  let lastConvStatus = null;
  /** Tippen wählt den Reiter, langes Drücken und Ziehen ordnet um. */
  function bindSourceDrag() {
    const box = $("#convSources");
    box.querySelectorAll("button").forEach((btn) => {
      let timer = 0, drag = false, sx = 0, grab = 0, moved = false;
      const end = () => {
        clearTimeout(timer);
        if (drag) {
          drag = false; btn.classList.remove("drag"); btn.style.transform = ""; box.classList.remove("dragging");
          try { localStorage.setItem("ob-m-order", JSON.stringify([...box.querySelectorAll("button")].map((x) => x.dataset.f))); } catch {}
          if (navigator.vibrate) navigator.vibrate(8);
        }
      };
      btn.addEventListener("pointerdown", (e) => {
        sx = e.clientX; moved = false;
        const r0 = btn.getBoundingClientRect(); grab = e.clientX - (r0.left + r0.width / 2);
        timer = setTimeout(() => {
          drag = true; btn.classList.add("drag"); box.classList.add("dragging");
          try { btn.setPointerCapture(e.pointerId); } catch {}
          if (navigator.vibrate) navigator.vibrate(15);
        }, 350);
      });
      btn.addEventListener("pointermove", (e) => {
        if (!drag) { if (Math.abs(e.clientX - sx) > 8) clearTimeout(timer); return; }
        moved = true;
        const kids = [...box.querySelectorAll("button")];
        for (const o of kids) {
          if (o === btn) continue;
          const r = o.getBoundingClientRect();
          if (e.clientX > r.left && e.clientX < r.right) { box.insertBefore(btn, kids.indexOf(o) > kids.indexOf(btn) ? o.nextSibling : o); break; }
        }
        btn.style.transform = "";
        const nat = btn.getBoundingClientRect();
        btn.style.transform = `translateX(${e.clientX - grab - (nat.left + nat.width / 2)}px) scale(1.05)`;
      });
      btn.addEventListener("pointerup", end);
      btn.addEventListener("pointercancel", end);
      btn.addEventListener("contextmenu", (e) => e.preventDefault());
      btn.addEventListener("click", () => { if (moved) { moved = false; return; } convFilter = btn.dataset.f; renderConvs(); loadConvs(); });
    });
  }
  $("#convQ").addEventListener("input", (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { convQuery = e.target.value.trim(); loadConvs(); }, 300);
  });
  function renderConvs(st = lastConvStatus) {
    lastConvStatus = st;
    const unread = convs.filter((c) => c.unread).length;
    const boxes = [...new Set(convs.filter((c) => c.channel === "email" && c.account).map((c) => c.account))];
    // Große Reiter: Alle, LinkedIn und je Postfach, jeweils mit Zahl der ungelesenen oben am Rand
    const boxList = st?.mailboxes?.length ? st.mailboxes : boxes.map((x) => ({ user: x, label: x }));
    // Zahlen vom Server (gleiche Regel wie Gesamtzahl); ohne Serverwerte aus der Liste
    const cnt = (f) => convs.filter((c) => c.unread && f(c)).length;
    let sources = [["linkedin", "LinkedIn", icon("msg"), st?.unreadLinkedin ?? cnt((c) => c.channel === "linkedin")],
      ...boxList.map((m) => [`box:${m.user}`, m.label, icon("mail"), m.unread ?? cnt((c) => c.account === m.user)])];
    // eigene Reihenfolge (lange drücken und ziehen), pro Gerät gespeichert
    let saved = []; try { saved = JSON.parse(localStorage.getItem("ob-m-order") || "[]"); } catch {}
    const rank = (k) => { const i = saved.indexOf(k); return i < 0 ? 999 : i; };
    sources = sources.map((x, i) => [x, i]).sort((a, b) => rank(a[0][0]) - rank(b[0][0]) || a[1] - b[1]).map((x) => x[0]);
    if (!sources.some((x) => x[0] === convFilter)) convFilter = sources[0][0];
    $("#convSources").innerHTML = sources.map(([k, l, ic, n]) => `<button type="button" role="tab" data-f="${esc(k)}" aria-selected="${convFilter === k}">${n ? `<i class="n">${n > 99 ? "99+" : num(n)}</i>` : ""}${ic}<span>${esc(l)}</span></button>`).join("");
    OB.scrollFade($("#convSources"));
    bindSourceDrag();
    // LinkedIn: nach Stand sortieren (wie am PC): Gesendet = noch keine Antwort, Antworten = jemand hat geantwortet
    const li = convFilter === "linkedin";
    const nLi = (f) => convs.filter((c) => c.channel === "linkedin" && f(c)).length;
    const lc = st?.linkedinCounts; // echte Zahlen vom Server
    $("#liSub").hidden = !li;
    $("#liSub").innerHTML = [["all", "Alle", lc?.all ?? nLi(() => true)], ["sent", "Gesendet", lc?.sent ?? nLi((c) => !c.replied)], ["replied", "Antworten", lc?.replied ?? nLi((c) => c.replied)]]
      .map(([k, l, n]) => `<button type="button" aria-pressed="${liSub === k}" data-s="${k}">${esc(l)} <small>${num(n)}</small></button>`).join("");
    document.querySelectorAll("#liSub [data-s]").forEach((b) => b.onclick = () => { liSub = b.dataset.s; renderConvs(); loadConvs(); });
    const shown = convs.filter((c) => (li ? c.channel === "linkedin" && (liSub === "all" || (liSub === "sent" ? !c.replied : !!c.replied)) : c.account === convFilter.slice(4)));
    $("#tabMessages").innerHTML = tabHtml("messages", st?.unread ?? unread);
    $("#convs").innerHTML = shown.length ? shown.map((c) => `<li class="m-crow ${c.unread ? "unread" : ""}" data-cid="${c.id}">
      <div class="m-acts" aria-hidden="true"><span class="del">${icon("trash", "m-ico")}</span></div>
      <button class="m-main" type="button" data-conv="${c.id}" aria-label="${esc(convName(c))}, ${c.channel === "linkedin" ? "LinkedIn" : "E-Mail"}, ${esc(rel(c.last_at))}${c.unread ? ", ungelesen" : ""}">
        ${avatar(c.avatar_url, initials(c.first_name || c.counterpart_name, c.last_name || ""))}
        <span class="m-txt">
          <span class="m-line1"><b>${esc(convName(c))}</b><span class="m-time">${esc(rel(c.last_at))}</span>${c.unread ? '<span class="m-unread"></span>' : ""}</span>
          <span class="m-sub">${c.last_direction === "out" ? "Du: " : ""}${esc(plain(c.last_snippet))}</span>
          <span class="m-meta m-ch">${icon(c.channel === "linkedin" ? "msg" : "mail")}<span>${c.channel === "linkedin" ? "LinkedIn" : esc(c.subject || "E-Mail")}${boxes.length > 1 && c.account ? ` · ${esc(c.account)}` : ""}</span></span>
        </span>
      </button></li>`).join("")
      : convs.length || convQuery ? `<li class="m-empty">${icon("inbox", "m-ico")}<b>Nichts gefunden</b>Anderen Filter oder Suchbegriff probieren.</li>` : `<li class="m-empty">${icon("inbox", "m-ico")}<b>Noch keine Nachrichten</b>Der PC holt E-Mails alle 10 Minuten und LinkedIn-Nachrichten etwa alle zwei Stunden.</li>`;
    const s = st?.sync;
    $("#convHint").textContent = s ? `E-Mail ${s.email.lastOk ? `zuletzt ${rel(s.email.lastOk)}` : "noch nicht abgerufen"} · LinkedIn ${s.linkedin.lastOk ? `zuletzt ${rel(s.linkedin.lastOk)}` : "noch nicht abgerufen"}` : "";
    if (convMore && convs.length) {
      $("#convs").insertAdjacentHTML("beforeend", '<li class="m-empty" id="convMore"><small>Mehr wird geladen …</small></li>');
      const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) { io.disconnect(); loadConvs(true); } });
      io.observe($("#convMore"));
    }
    document.querySelectorAll("[data-conv]").forEach((b) => b.onclick = () => openConv(+b.dataset.conv));
    document.querySelectorAll(".m-crow").forEach(bindConvSwipe);
  }
  async function openConv(id) {
    const c = convs?.find((x) => x.id === id);
    let d;
    try { d = await api(`/api/inbox/conversations/${id}`); } catch (e) { toast(e.message, { err: true }); return; }
    if (c && c.unread) { c.unread = 0; renderConvs(); }
    drawConv(d.conversation, d.messages, c, d.contact);
    showSheet("#sheetConv");
    const box = $("#cvMsgs"); box.scrollTop = box.scrollHeight;
  }
  // Notizen zum Kontakt; die Zahl am Menüpunkt wird nach dem Laden und bei Änderungen nachgeführt
  function notesBox(contactId) {
    const cnt = $("#cvNoteCount");
    const count = (n) => { cnt.textContent = n.length; cnt.hidden = !n.length; };
    OB.notes.mount($("#cvNotes"), contactId, { onChange: count }).then((m) => count(m.notes()));
  }
  // Menü (⋯) und Infofeld oben im Unterhaltungsblatt
  function cvMenu(open) {
    $("#cvMenu").hidden = !open; $("#cvMore").setAttribute("aria-expanded", String(open));
    if (open) $("#cvMenu").querySelector("button")?.focus();
  }
  function cvPanel(which) {
    const on = !!which;
    $("#cvInfo").hidden = !on; $("#cvContact").hidden = which !== "info"; $("#cvNotes").hidden = which !== "notes";
    if (on) $("#cvInfoT").textContent = which === "info" ? "Kontakt" : "Notizen";
  }
  $("#cvMore").innerHTML = icon("dots");
  $("#cvInfoX").innerHTML = icon("x");
  $("#cvMore").onclick = () => cvMenu($("#cvMenu").hidden);
  $("#cvInfoX").onclick = () => cvPanel(null);
  $("#sheetConv").addEventListener("click", (e) => { if (!$("#cvMenu").hidden && !e.target.closest("#cvMenu, #cvMore")) cvMenu(false); });
  $("#sheetConv").addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#cvMenu").hidden) { e.stopPropagation(); cvMenu(false); $("#cvMore").focus(); } });
  function drawConv(conv, messages, c, k) {
    $("#cvName").textContent = c ? convName(c) : conv.counterpart_name;
    $("#cvAv").innerHTML = avatar(c?.avatar_url, initials(c?.first_name || conv.counterpart_name, c?.last_name || ""));
    const host = lastConvStatus?.mailboxes?.find((m) => m.user === conv.account)?.label || conv.account || "";
    $("#cvSub").innerHTML = `${icon(conv.channel === "linkedin" ? "msg" : "mail")}<span>${conv.channel === "linkedin" ? "LinkedIn" : `E-Mail${host ? ` · ${esc(host)}` : ""}`}</span>`;
    cvMenu(false); cvPanel(null);
    // Kontaktdaten im Infofeld
    const row = (l, v) => `<dt>${l}</dt><dd>${v ? esc(v) : "–"}</dd>`;
    const li = k?.linkedin_url || (conv.channel === "linkedin" && isLinkedIn(conv.counterpart_address) ? conv.counterpart_address : "");
    $("#cvContact").innerHTML = `<dl>
      ${row("Unternehmen", k?.company)}${row("Position", k?.position)}${row("Headline", k?.headline)}${row("Region", k?.region)}${row("Telefon", k?.phone)}${row("Geburtstag", k?.birthday)}${row("E-Mail", k?.email || (conv.channel === "email" ? conv.counterpart_address : ""))}
      ${k?.campaigns?.length ? `<dt>Kampagnen</dt><dd>${k.campaigns.map((x) => esc(x.name)).join(", ")}</dd>` : ""}
    </dl>${isLinkedIn(li) ? `<a class="m-big" href="${esc(li)}" target="_blank" rel="noopener">Auf LinkedIn ansehen</a>` : ""}`;
    $("#cvNotes").innerHTML = "";
    $("#cvMenu").innerHTML = `<button type="button" role="menuitem" data-a="info">${icon("user", "m-ico")}Kontakt ansehen</button>
      ${k?.id ? `<button type="button" role="menuitem" data-a="notes">${icon("note", "m-ico")}Notizen<span class="m-count" id="cvNoteCount" hidden></span></button>` : ""}
      ${k?.id ? `<button type="button" role="menuitem" class="err" id="cvDnc">${icon("ban", "m-ico")}${k.do_not_contact ? "Gesperrt – wieder freigeben" : "Nicht mehr kontaktieren"}</button>` : ""}
      <button type="button" role="menuitem" class="err" id="cvRemove">${icon("trash", "m-ico")}${conv.channel === "email" ? "E-Mail löschen" : "Aus der Inbox entfernen"}</button>`;
    if (k?.id) notesBox(k.id);
    $("#cvMenu").querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { cvMenu(false); cvPanel(b.dataset.a); $("#cvInfoX").focus(); });
    // gleiche Aktion wie Nach-links-Wischen, für alle, die nicht wischen können oder wollen
    const dnc = $("#cvDnc");
    if (dnc) dnc.onclick = async () => {
      const on = !k.do_not_contact;
      cvMenu(false);
      try { await api(`/api/contacts/${k.id}`, { method: "PATCH", body: JSON.stringify({ do_not_contact: on }) }); k.do_not_contact = on ? 1 : 0; dnc.lastChild.textContent = on ? "Gesperrt – wieder freigeben" : "Nicht mehr kontaktieren"; toast(on ? "Gesperrt. Diese Person bekommt keine Nachricht mehr." : "Wieder freigegeben"); }
      catch (e) { toast(e.message, { err: true }); }
    };
    $("#cvRemove").onclick = () => { hideSheet(); archiveConv(conv.id, true); };
    const canReact = conv.channel === "linkedin" && !!conv.thread_url;
    // Mails: Leerzeilen zusammenfassen, lange Tracking-Links als antippbare Links mit Domain, lange Texte einklappen
    const mailBubble = (b) => {
      const all = String(b).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      // Alles nach der ersten Trennlinie (Fußtext) wird eingeklappt, die Linie selbst entfällt
      const cut = all.search(/\n[ \t]*[-=_*~]{5,}[ \t]*(\n|$)/);
      const t = cut > 40 ? all.slice(0, cut).trim() : all, rest = cut > 40 ? all.slice(cut).replace(/^\s*[-=_*~]{5,}\s*/, "").trim() : "";
      const link = (x) => x.split(/(https?:\/\/[^\s<>]+)/g).map((part, i) => {
        if (i % 2 === 0) return esc(part);
        let host = part; try { host = new URL(part).hostname.replace(/^www\./, ""); } catch { /* bleibt */ }
        return `<a class="m-lnk" href="${esc(part)}" target="_blank" rel="noopener noreferrer">${part.length >= 40 ? `${micon("link", "m-ico")}${esc(host)}` : esc(part)}</a>`;
      }).join("");
      const html = link(t), long = !!rest || t.length > 600 || t.split("\n").length > 14;
      return `<span class="${long && !rest ? "m-clamp" : ""}">${html}</span>${rest ? `<span class="m-rest" hidden>${link(rest)}</span>` : ""}${long ? `<button type="button" class="m-more" aria-expanded="false"><span>Mehr anzeigen</span>${micon("chevron", "m-ico")}</button>` : ""}`;
    };
    $("#cvMsgs").innerHTML = messages.length ? messages.map((m) => {
      const rx = m.reactions ?? { me: [], them: [] };
      const chips = [...rx.them.map((e) => [e, false]), ...rx.me.map((e) => [e, true])];
      return `<div class="m-bubble ${m.direction}${chips.length ? " has-react" : ""}" data-mid="${m.id}"><small>${esc(m.direction === "out" ? "Du" : m.sender_name || conv.counterpart_name)} · ${esc(rel(m.at))}</small>${conv.channel === "email" ? mailBubble(m.body) : `<span>${esc(m.body)}</span>`}${chips.length ? `<div class="m-chips">${chips.map(([e, me]) => `<span class="m-chip${me ? " me" : ""}" aria-label="${me ? "Deine" : "Reaktion"}: ${esc(e)}">${esc(e)}</span>`).join("")}</div>` : ""}</div>`;
    }).join("")
      : `<p class="m-foot-hint">Noch keine Nachrichten.</p>`;
    $("#cvMsgs").querySelectorAll(".m-more").forEach((b) => b.addEventListener("click", () => {
      const rest = b.previousElementSibling.classList.contains("m-rest") ? b.previousElementSibling : null;
      const open = rest ? rest.hidden : b.previousElementSibling.classList.toggle("m-clamp") === false;
      if (rest) rest.hidden = !open;
      b.firstElementChild.textContent = open ? "Weniger anzeigen" : "Mehr anzeigen"; b.setAttribute("aria-expanded", String(open));
    }));
    if (canReact) wireReactions(conv, messages, c, k); else if ($("#cvMsgs")._rx) $("#cvMsgs")._rx = null;
    const canReply = conv.channel === "email" ? !!conv.counterpart_address : !!conv.thread_url;
    const form = $("#cvForm");
    form.innerHTML = canReply
      ? `<div class="m-airow">${conv.channel === "linkedin" ? `<button class="m-ai" type="button" id="cvAi" aria-label="KI-Vorschlag">${icon("sparkles")}KI</button>` : ""}<button class="m-ai" type="button" id="cvTpl">${icon("file")}Vorlage</button><button class="m-ai" type="button" id="cvLater">${icon("clock")}Später</button></div>
         <textarea id="cvText" rows="1" placeholder="Nachricht" aria-label="Antwort"></textarea>
         <button class="m-send" type="submit" id="cvSend" aria-label="Senden">${icon("send")}</button>
         ${conv.channel === "linkedin" ? `<p class="m-foot-hint">Wird am PC gesendet${canReact ? " · Halten für Emoji" : ""}</p>` : ""}`
      : `<p class="m-foot-hint">Antworten geht, sobald der PC die Unterhaltung einmal von LinkedIn abgerufen hat.</p>`;
    const sched = OB.scheduled.mount($("#cvSched"), conv.id, { onChange: (l) => setSchedCount() });
    const later = $("#cvLater");
    if (later) later.onclick = async () => {
      try {
        const r = await OB.scheduled.pick({ text: $("#cvText")?.value ?? "", hint: conv.channel === "linkedin" ? "Geht im Rahmen deiner Arbeitszeiten und Limits raus. Ist das nicht möglich, wartet die Nachricht und zeigt den Grund." : "" });
        if (!r) return;
        await post(`/api/inbox/conversations/${conv.id}/schedule`, r);
        const x = $("#cvText"); if (x) { x.value = ""; grow(); }
        toast(`Geplant für ${new Date(r.at).toLocaleString("de-DE", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}`);
        sched.reload();
      } catch (err) { toast(err.message, { err: true }); }
    };
    const tpl = $("#cvTpl");
    if (tpl) tpl.onclick = () => OB.library.open({
      draft: { body: $("#cvText")?.value ?? "" },
      onPick: async (t) => {
        try {
          const r = await post(`/api/inbox/conversations/${conv.id}/template`, { templateId: t.id });
          const x = $("#cvText"); if (!x) return;
          x.value = x.value ? `${x.value}\n${r.text}` : r.text; x.focus();
          x.style.height = "auto"; x.style.height = Math.min(120, x.scrollHeight) + "px";
        } catch (err) { toast(err.message, { err: true }); }
      },
    });
    const ai = $("#cvAi");
    if (ai) ai.onclick = async () => {
      ai.disabled = true; ai.lastChild.textContent = "KI schreibt …";
      try {
        const r = await post(`/api/inbox/conversations/${conv.id}/ai-reply`, {});
        const t = $("#cvText"); t.value = r.text; t.focus();
        t.dispatchEvent(new Event("input"));
      } catch (err) { toast(err.message, { err: true }); }
      finally { ai.disabled = false; ai.lastChild.textContent = "KI"; }
    };
    const ta = $("#cvText");
    const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, Math.round(innerHeight * 0.4)) + "px"; };
    ta?.addEventListener("input", grow);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const text = $("#cvText")?.value.trim();
      if (!text) return;
      // Sofort anzeigen, LinkedIn bestätigt danach; bei einem Fehler kommt der Text zurück ins Feld
      const mine = document.createElement("div");
      mine.className = "m-bubble out pending";
      mine.innerHTML = `<small>Du · wird gesendet …</small><span>${esc(text)}</span>`;
      const list = $("#cvMsgs"); list.appendChild(mine); list.scrollTop = list.scrollHeight;
      ta.value = ""; grow();
      try {
        const r = await post(`/api/inbox/conversations/${conv.id}/reply`, { text });
        toast("Gesendet");
        drawConv(conv, r.messages, c, k);
        const box = $("#cvMsgs"); box.scrollTop = box.scrollHeight;
        loadConvs();
      } catch (err) {
        toast(err.message, { err: true }); mine.remove();
        if (!ta.value) { ta.value = text; grow(); }
      }
    };
  }

  // Emoji-Reaktion: Nachricht gedrückt halten (ca. 0,5 s) öffnet eine Leiste; ein Tipp auf das eigene Emoji nimmt zurück
  const REACTIONS = ["👍", "❤️", "😂", "👏", "😮", "😢"];
  function wireReactions(conv, messages, c, k) {
    const box = $("#cvMsgs");
    // drawConv ruft das nach jeder Reaktion erneut auf: der Stand wird ersetzt, die Handler hängen nur einmal am Kasten
    box._rx = { conv, messages, c, k };
    if (box._rxWired) return;
    box._rxWired = true;
    let timer = 0, sx = 0, sy = 0;
    const closeBar = () => document.querySelector(".m-reactbar")?.remove();
    const send = async (mid, emoji, on) => {
      const { conv, c, k } = box._rx;
      closeBar();
      toast(on ? "Reaktion wird bei LinkedIn gesetzt …" : "Reaktion wird zurückgenommen …");
      try {
        const r = await post(`/api/inbox/conversations/${conv.id}/messages/${mid}/react`, { emoji, on });
        const top = box.scrollTop;
        drawConv(conv, r.messages, c, k);
        $("#cvMsgs").scrollTop = top;
      } catch (err) { toast(err.message, { err: true }); }
    };
    const open = (bub) => {
      closeBar();
      const m = box._rx.messages.find((x) => String(x.id) === bub.dataset.mid);
      if (!m) return;
      const mine = new Set(m.reactions?.me ?? []);
      navigator.vibrate?.(12);
      const bar = document.createElement("div");
      bar.className = "m-reactbar"; bar.setAttribute("role", "group"); bar.setAttribute("aria-label", "Reaktion wählen");
      bar.innerHTML = REACTIONS.map((e) => `<button type="button" class="${mine.has(e) ? "on" : ""}" data-e="${e}" aria-label="${e}" aria-pressed="${mine.has(e)}">${e}</button>`).join("");
      const sheet = $("#sheetConv");
      sheet.append(bar);
      const r = bub.getBoundingClientRect(), sr = sheet.getBoundingClientRect();
      const top = Math.max(sr.top + 8, r.top - bar.offsetHeight - 6);
      bar.style.top = `${top - sr.top}px`;
      const left = bub.classList.contains("out") ? r.right - bar.offsetWidth : r.left;
      bar.style.left = `${Math.max(8, Math.min(left - sr.left, sr.width - bar.offsetWidth - 8))}px`;
      bar.onclick = (ev) => { const b = ev.target.closest("[data-e]"); if (b) send(m.id, b.dataset.e, !mine.has(b.dataset.e)); };
      setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!bar.contains(ev.target)) { bar.remove(); document.removeEventListener("pointerdown", off); } }), 0);
    };
    box.addEventListener("pointerdown", (e) => {
      const bub = e.target.closest(".m-bubble[data-mid]");
      if (!bub || !box._rx || e.target.closest(".m-chip")) return;
      sx = e.clientX; sy = e.clientY;
      clearTimeout(timer);
      timer = setTimeout(() => open(bub), 500);
    });
    const cancel = () => clearTimeout(timer);
    box.addEventListener("pointermove", (e) => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) cancel(); });
    box.addEventListener("pointerup", cancel); box.addEventListener("pointercancel", cancel); box.addEventListener("scroll", cancel, { passive: true });
    box.addEventListener("contextmenu", (e) => { if (e.target.closest(".m-bubble[data-mid]")) e.preventDefault(); });
    // eigene Reaktion antippen = zurücknehmen
    box.addEventListener("click", (e) => {
      const chip = e.target.closest(".m-chip.me");
      const bub = chip?.closest(".m-bubble");
      if (chip && bub && box._rx) send(bub.dataset.mid, chip.textContent, false);
    });
  }

  // ---- Gemeinsame Wisch-Helfer (Finger 1:1, Loslassen mit Tempo, mitten in der Bewegung fangbar) ----
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
  const rubber = (d) => (d > THRESHOLD ? THRESHOLD + (d - THRESHOLD) * 0.35 : d);
  const currentX = (el) => { const m = getComputedStyle(el).transform; return m && m !== "none" ? new DOMMatrix(m).m41 : 0; };
  // Entscheidet beim Loslassen: weit genug gezogen ODER schnell genug geflickt
  const committed = (dx, vx) => Math.abs(dx) >= THRESHOLD || (Math.abs(dx) >= 28 && Math.abs(vx) > 0.55);
  // Zeile fliegt in Wischrichtung raus und klappt zusammen, danach wird die Aktion ausgeführt
  function flyOut(li, main, dir, done) {
    if (REDUCED.matches) { done(); return; }
    main.style.transition = "transform .2s cubic-bezier(.32,.72,0,1)";
    main.style.transform = `translateX(${dir * li.offsetWidth}px)`;
    setTimeout(() => {
      li.style.height = `${li.offsetHeight}px`;
      li.getBoundingClientRect();
      li.style.transition = "height .2s cubic-bezier(.32,.72,0,1)"; li.style.height = "0px";
      setTimeout(done, 200);
    }, 170);
  }

  // Nach links wischen entfernt die Unterhaltung aus der Inbox (archiviert, mit Rückgängig; neue Nachricht holt sie zurück)
  // E-Mails: nach dem Rückgängig-Fenster wird endgültig gelöscht (Papierkorb des Postfachs). LinkedIn bleibt beim Archivieren.
  const THRESHOLD = 96;
  const pendingTrash = new Map();
  async function archiveConv(id, archived) {
    const c = convs.find((x) => x.id === id);
    try {
      if (!archived) { clearTimeout(pendingTrash.get(id)); pendingTrash.delete(id); }
      await post(`/api/inbox/conversations/${id}/archive`, { archived });
      if (archived) {
        convs = convs.filter((x) => x.id !== id); renderConvs();
        const mail = c?.channel === "email";
        toast(`${c ? convName(c) : "Unterhaltung"} ${mail ? "gelöscht" : "entfernt"}`, { action: "Rückgängig", onAction: () => archiveConv(id, false) });
        if (mail) pendingTrash.set(id, setTimeout(async () => {
          pendingTrash.delete(id);
          try { await post(`/api/inbox/conversations/${id}/trash`); }
          catch (e) { toast(`Im Postfach wurde nichts gelöscht. ${e.message}`, { err: true }); }
        }, 6500));
      } else loadConvs();
    } catch (e) { toast(e.message, { err: true }); renderConvs(); }
  }
  function bindConvSwipe(li) {
    const main = li.querySelector(".m-main");
    let x0 = 0, y0 = 0, dx = 0, base = 0, mode = null, armed = false, swiped = false, lastX = 0, lastT = 0, vx = 0;
    main.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // Fängt eine noch zurückfedernde Zeile: Finger übernimmt an der aktuellen Stelle
      base = Math.min(0, currentX(main));
      if (base) { main.style.transition = "none"; main.style.transform = `translateX(${base}px)`; }
      x0 = e.clientX - base; y0 = e.clientY; dx = base; mode = "wait"; armed = false; swiped = false; lastX = e.clientX; lastT = e.timeStamp; vx = 0;
    });
    main.addEventListener("pointermove", (e) => {
      if (!mode) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (mode === "wait") {
        if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx - base)) { mode = null; main.style.transition = ""; if (!base) main.style.transform = ""; return; }
        if (Math.abs(mx - base) < 10 && !base) return;
        mode = "drag"; li.classList.add("dragging"); main.setPointerCapture(e.pointerId);
      }
      const dt = e.timeStamp - lastT;
      if (dt > 0) vx = vx * 0.6 + ((e.clientX - lastX) / dt) * 0.4;
      lastX = e.clientX; lastT = e.timeStamp;
      dx = Math.min(0, mx);
      main.style.transform = `translateX(${-rubber(-dx)}px)`;
      const now = committed(dx, vx);
      if (now !== armed) { armed = now; li.classList.toggle("armed", armed); if (armed) navigator.vibrate?.(8); }
    });
    const end = (e) => {
      if (mode !== "drag") { mode = null; main.style.transition = ""; if (!base) main.style.transform = ""; return; }
      mode = null; swiped = true; li.classList.remove("dragging", "armed");
      main.style.transition = "";
      if (e.type === "pointerup" && committed(dx, vx)) flyOut(li, main, -1, () => archiveConv(+li.dataset.cid, true));
      else main.style.transform = "";
    };
    main.addEventListener("pointerup", end);
    main.addEventListener("pointercancel", end);
    main.addEventListener("click", (e) => { if (swiped) { e.preventDefault(); e.stopImmediatePropagation(); swiped = false; } }, true);
  }

  // ---- Aktionen ----
  function answerUrl(r) {
    if (isLinkedIn(r.linkedin_url)) return r.linkedin_url;
    if (r.email) return `mailto:${encodeURIComponent(r.email)}`;
    return null;
  }
  function answer(r) {
    const url = answerUrl(r);
    if (!url) { toast("Für diesen Kontakt ist kein LinkedIn-Profil und keine E-Mail hinterlegt.", { err: true }); return; }
    // LinkedIn-Profillinks öffnen am Handy direkt die LinkedIn-App
    if (url.startsWith("mailto:")) location.href = url; else window.open(url, "_blank", "noopener");
    if (!r.handled_at) toast(`${r.first_name || "Kontakt"} als erledigt markieren?`, { action: "Erledigt", onAction: () => markDone(r, true) });
  }
  async function markDone(r, done = true) {
    const prev = r.handled_at;
    r.handled_at = done ? new Date().toISOString() : null;
    renderReplies();
    try {
      await post(`/api/m/replies/${r.id}/handled`, { done });
      if (done) toast(`${r.first_name || "Antwort"} erledigt`, { action: "Rückgängig", onAction: () => markDone(r, false) });
    } catch (e) {
      r.handled_at = prev; toast(e.message, { err: true });
    }
  }
  async function toggleCampaign(id, btn) {
    const k = data.campaigns.find((c) => c.id === id);
    const next = !k.active;
    k.active = next ? 1 : 0; btn.disabled = true; renderCampaigns();
    try {
      await post(`/api/campaigns/${id}/active`, { active: next });
      toast(next ? `„${k.name}“ läuft wieder` : `„${k.name}“ gestoppt`, { action: "Rückgängig", onAction: () => toggleCampaign(id, btn) });
    } catch (e) {
      k.active = next ? 0 : 1; renderCampaigns(); toast(e.message, { err: true });
    }
  }
  $("#dockBtn").onclick = async () => {
    const paused = data.pause.paused;
    $("#dockBtn").disabled = true;
    try {
      await post(paused ? "/api/resume" : "/api/pause");
      toast(paused ? "Planer läuft wieder" : "Planer pausiert. Es wird nichts mehr gesendet.");
      await load({ quiet: true });
    } catch (e) { toast(e.message, { err: true }); }
    finally { $("#dockBtn").disabled = false; }
  };

  // ---- Wischen pro Zeile ----
  function bindRow(li) {
    const main = li.querySelector(".m-main");
    const r = data.replies.find((x) => x.id === +li.dataset.id);
    let x0 = 0, y0 = 0, dx = 0, base = 0, mode = null, armed = false, swiped = false, lastX = 0, lastT = 0, vx = 0;
    main.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      base = currentX(main);
      if (base) { main.style.transition = "none"; main.style.transform = `translateX(${base}px)`; }
      x0 = e.clientX - base; y0 = e.clientY; dx = base; mode = "wait"; armed = false; swiped = false; lastX = e.clientX; lastT = e.timeStamp; vx = 0;
    });
    main.addEventListener("pointermove", (e) => {
      if (!mode) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (mode === "wait") {
        if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx - base)) { mode = null; main.style.transition = ""; if (!base) main.style.transform = ""; return; }
        if (Math.abs(mx - base) < 10 && !base) return;
        mode = "drag"; li.classList.add("dragging"); main.setPointerCapture(e.pointerId);
      }
      const dt = e.timeStamp - lastT;
      if (dt > 0) vx = vx * 0.6 + ((e.clientX - lastX) / dt) * 0.4;
      lastX = e.clientX; lastT = e.timeStamp;
      // erledigte Zeilen lassen sich nur zum Antworten wischen
      dx = r.handled_at ? Math.max(0, mx) : mx;
      main.style.transform = `translateX(${Math.sign(dx) * rubber(Math.abs(dx))}px)`;
      li.classList.toggle("dir-r", dx > 0); li.classList.toggle("dir-l", dx < 0);
      const now = committed(dx, vx);
      if (now !== armed) { armed = now; li.classList.toggle("armed", armed); if (armed) navigator.vibrate?.(8); }
    });
    const end = (e) => {
      if (mode !== "drag") { mode = null; main.style.transition = ""; if (!base) main.style.transform = ""; return; }
      mode = null; swiped = true; li.classList.remove("dragging", "armed");
      main.style.transition = "";
      // abgebrochene Gesten (z. B. Anruf, System-Wischgeste) lösen nichts aus
      if (e.type === "pointerup" && committed(dx, vx)) {
        if (dx > 0) { main.style.transform = ""; answer(r); }
        else flyOut(li, main, -1, () => markDone(r, true));
      } else main.style.transform = "";
    };
    main.addEventListener("pointerup", end);
    main.addEventListener("pointercancel", end);
    main.addEventListener("click", (e) => { if (swiped) { e.preventDefault(); swiped = false; return; } openReply(r); });
  }

  // ---- Blätter ----
  let openSheet = null, lastFocus = null;
  function showSheet(id) {
    const sh = $(id);
    if (openSheet && openSheet !== sh) hideSheet(true);
    lastFocus = document.activeElement;
    $("#scrim").hidden = false; sh.hidden = false;
    requestAnimationFrame(() => { $("#scrim").classList.add("on"); sh.classList.add("on"); });
    openSheet = sh;
    // Hintergrund sperren: Tab und Vorlese-Fokus bleiben im Blatt (aria-modal allein genügt Tastaturen nicht)
    for (const el of document.body.children) if (el !== sh && el.id !== "scrim" && el.id !== "toast" && el.tagName !== "SCRIPT") el.inert = true;
    sh.querySelector("[data-close]")?.focus({ preventScroll: true });
    document.body.style.overflow = "hidden";
  }
  function hideSheet(instant = false) {
    const sh = openSheet;
    if (!sh) return;
    openSheet = null;
    for (const el of document.body.children) el.inert = false;
    sh.classList.remove("on", "dragging"); sh.style.transform = ""; $("#scrim").style.opacity = ""; $("#scrim").classList.remove("on");
    document.body.style.overflow = "";
    const fin = () => { sh.hidden = true; sh.style.transform = ""; if (!openSheet) $("#scrim").hidden = true; };
    if (instant || matchMedia("(prefers-reduced-motion: reduce)").matches) fin(); else setTimeout(fin, 320);
    lastFocus?.focus?.({ preventScroll: true });
  }
  $("#scrim").onclick = () => hideSheet();
  document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => hideSheet());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideSheet(); });
  // Blatt nach unten ziehen zum Schließen: folgt dem Finger 1:1, Abdunkelung hängt am Zug,
  // Schließen per Strecke (40 %) oder Schwung, sonst federt es schnell zurück
  document.querySelectorAll(".m-sheet").forEach((sh) => {
    let y0 = null, dy = 0, lastY = 0, lastT = 0, vy = 0;
    const scrollerOf = (el) => { for (; el && el !== sh; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el; return sh; };
    // Gespräch: nur am Griff oder an der Kopfzeile ziehen; im Verlauf darunter bleibt Scrollen Scrollen
    sh.addEventListener("touchstart", (e) => {
      const inThread = !!e.target.closest(".m-thread, textarea, input, [contenteditable]");
      const onHandle = !!e.target.closest(".m-grab, .m-sheet-head");
      y0 = !inThread && (onHandle || scrollerOf(e.target).scrollTop <= 0) ? e.touches[0].clientY : null;
      dy = 0; vy = 0; lastY = e.touches[0].clientY; lastT = e.timeStamp;
      // Fängt ein gerade zurückfederndes Blatt
      if (y0 !== null) { const m = getComputedStyle(sh).transform; const cur = m && m !== "none" ? new DOMMatrix(m).m42 : 0; if (cur > 0 && sh.classList.contains("on")) { sh.classList.add("dragging"); sh.style.transform = `translateY(${cur}px)`; y0 -= cur; } }
    }, { passive: true });
    sh.addEventListener("touchmove", (e) => {
      if (y0 === null) return;
      const t = e.touches[0];
      dy = Math.max(0, t.clientY - y0);
      const dt = e.timeStamp - lastT;
      if (dt > 0) vy = vy * 0.6 + ((t.clientY - lastY) / dt) * 0.4;
      lastY = t.clientY; lastT = e.timeStamp;
      if (dy > 0) {
        sh.classList.add("dragging"); sh.style.transform = `translateY(${dy}px)`;
        $("#scrim").style.opacity = String(Math.max(0, 1 - dy / sh.offsetHeight));
      }
    }, { passive: true });
    const release = () => {
      if (y0 === null) return;
      y0 = null;
      sh.classList.remove("dragging");
      if (dy > sh.offsetHeight * 0.4 || (dy > 24 && vy > 0.6)) hideSheet();
      else { sh.style.transform = ""; $("#scrim").style.opacity = ""; }
    };
    sh.addEventListener("touchend", release);
    sh.addEventListener("touchcancel", release);
  });

  $("#dockInfo").onclick = () => { if (!data) return; renderPlanner(); showSheet("#sheetPlanner"); };

  function openReply(r) {
    const name = `${r.first_name} ${r.last_name}`.trim() || r.email || "Ohne Namen";
    const li = isLinkedIn(r.linkedin_url);
    $("#rpBody").innerHTML = `
      <div class="m-person"><span class="avatar">${esc(initials(r.first_name, r.last_name))}</span>
        <div><h2 id="rpName">${esc(name)}</h2><div class="m-sheet-sub">${esc([r.position, r.company].filter(Boolean).join(" bei "))}</div></div></div>
      <dl class="m-facts">
        <dt>Kampagne</dt><dd>${esc(r.campaign)}</dd>
        <dt>Geantwortet</dt><dd>${esc(rel(r.at))}</dd>
        ${r.email ? `<dt>E-Mail</dt><dd>${esc(r.email)}</dd>` : ""}
      </dl>
      <div class="m-actions">
        ${li ? `<a class="m-big primary" href="${esc(r.linkedin_url)}" target="_blank" rel="noopener" data-act="li">${icon("msg")}In LinkedIn antworten</a>` : ""}
        ${r.email ? `<a class="m-big ${li ? "" : "primary"}" href="mailto:${esc(encodeURIComponent(r.email))}" data-act="mail">${icon("mail")}E-Mail schreiben</a>` : ""}
        <button class="m-big" type="button" data-act="done">${icon(r.handled_at ? "up" : "check")}${r.handled_at ? "Wieder als offen markieren" : "Als erledigt markieren"}</button>
      </div>
      ${li ? `<p class="m-foot-hint">Der Link öffnet das Profil in der LinkedIn-App. Die Unterhaltung findest du dort unter „Nachricht“.</p>` : ""}
      <div id="rpNotes"></div>`;
    notesBox($("#rpNotes"), r.contact_id);
    $("#rpBody").querySelector('[data-act="done"]').onclick = () => { hideSheet(); markDone(r, !r.handled_at); };
    showSheet("#sheetReply");
  }

  // ---- Benachrichtigungen (Web Push, src/push.ts) ----
  const pushOK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const deviceName = () => (isIOS ? "iPhone" : /android/i.test(navigator.userAgent) ? "Android-Handy" : "Handy");
  const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  async function currentSub() {
    if (!pushOK) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }
  const nativeApp = !!window.OutreachApp;
  // Alte App-Hülle (WebView ohne Brücke): erkennbar am "; wv)" im User-Agent
  const oldShell = !nativeApp && /Android/.test(navigator.userAgent) && (/; wv\)|Version\/4\.0/.test(navigator.userAgent) || !pushOK);
  const APK_URL = "https://github.com/minghatsu/outreach-bot/releases/download/android-app/Outreach-Bot.apk";
  async function pushState() {
    if (oldShell) return "App aktualisieren";
    if (nativeApp) return window.OutreachApp.notifState() === "on" ? "An" : "Aus";
    try {
      if (!pushOK || (isIOS && !standalone)) return "Nicht möglich";
      if (Notification.permission === "denied") return "Blockiert";
      return (await currentSub()) ? "An" : "Aus";
    } catch { return ""; }
  }
  async function togglePush() {
    if (oldShell) {
      toast("Die App ist veraltet. Die neue Version wird geladen: danach „Öffnen“ und „Installieren“ antippen.");
      setTimeout(() => { location.href = APK_URL; }, 1200);
      return;
    }
    if (nativeApp) {
      // Android-App: eigene Benachrichtigungen; beim Zurückkehren Status neu lesen
      window.OutreachApp.notifToggle();
      const upd = () => { const el = $("#pushNow"); if (el) pushState().then((t) => { el.textContent = t; }); };
      setTimeout(upd, 1500);
      document.addEventListener("visibilitychange", upd, { once: true });
      return;
    }
    try {
      if (!pushOK || (isIOS && !standalone)) {
        toast(isIOS && !standalone ? "Zuerst über Teilen zum Home-Bildschirm hinzufügen und von dort öffnen." : "Dieses Handy unterstützt keine Benachrichtigungen.", { err: true });
        return;
      }
      const sub = await currentSub();
      if (sub) {
        await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
        await sub.unsubscribe();
        toast("Benachrichtigungen ausgeschaltet");
      } else {
        if ((await Notification.requestPermission()) !== "granted") {
          toast("Benachrichtigungen sind blockiert. Erlaube sie in den Handy-Einstellungen für diese App.", { err: true });
          return;
        }
        const { publicKey } = await api("/api/push/status");
        const reg = await navigator.serviceWorker.ready;
        const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
        await post("/api/push/subscribe", { subscription: s.toJSON(), device: deviceName() });
        await post("/api/push/test");
        toast("Eingeschaltet. Eine Testnachricht ist unterwegs.");
      }
      const el = $("#pushNow"); if (el) el.textContent = await pushState();
    } catch (e) { toast(e.message || "Das hat nicht geklappt. Bitte versuche es noch einmal.", { err: true }); }
  }
  // Abo beim Öffnen auffrischen, falls der PC es verloren hat oder der Push-Dienst die Adresse gewechselt hat
  (async () => {
    try {
      if (!pushOK || Notification.permission !== "granted") return;
      const s = await currentSub();
      if (s) await post("/api/push/subscribe", { subscription: s.toJSON(), device: deviceName() });
    } catch {}
  })();

  function renderMenu() {
    const items = [
      me && me.accounts.length > 1 ? `<label class="m-acc">${micon("users")}<span>LinkedIn-Konto</span><select id="accSel" aria-label="LinkedIn-Konto">${me.accounts.map((a) => `<option value="${a.id}" ${a.id === me.accountId ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>` : "",
      me?.canManage ? `<a href="/team.html">${icon("users")}Team und Konten</a>` : "",
      restricted() ? "" : `<button type="button" data-act="appts">${icon("calendar")}Termine</button>`,
      `<a href="/contacts.html" data-desktop>${icon("users")}Kontakte<small>PC-Ansicht</small></a>`,
      restricted() ? "" : `<a href="/blocklist.html" data-desktop>${icon("x")}Sperrliste<small>PC-Ansicht</small></a>`,
      `<div class="m-importinfo" id="importInfo" hidden></div>`,
      canWrite() ? `<button type="button" data-act="tpl">${micon("file")}Vorlagen verwalten</button>` : "",
      restricted() ? "" : `<a href="/settings.html" data-desktop>${icon("gear")}Einstellungen<small>PC-Ansicht</small></a>`,
      `<a href="/help.html" data-desktop>${micon("help")}Hilfe<small>PC-Ansicht</small></a>`,
      `<a href="/" data-desktop>${micon("monitor")}Zur PC-Ansicht wechseln</a>`,
      oldShell ? `<a href="${APK_URL}" class="m-update">${micon("bell")}App aktualisieren<small>Neue Version laden</small></a>` : "",
      `<button type="button" data-act="push">${micon("bell")}Benachrichtigungen<small id="pushNow"></small></button>`,
      restricted() ? "" : `<button type="button" data-act="preview">${micon("eye")}Name und Text in Meldungen<small id="previewNow"></small></button>`,
      `<button type="button" data-act="theme">${micon("sun")}Hell oder dunkel<small id="themeNow"></small></button>`,
      remote ? `<button type="button" data-act="logout">${micon("logout")}Abmelden</button>` : "",
      `<p class="m-foot-hint" id="mVer">${data?.version ? `Version ${esc(data.version)}` : ""}</p>`,
    ];
    $("#menu").innerHTML = items.join("");
    $("#accSel")?.addEventListener("change", (e) => { try { localStorage.setItem(OB.ACCOUNT_KEY, e.target.value); } catch {} location.reload(); });
    $("#menu").querySelectorAll("[data-desktop]").forEach((a) => a.onclick = () => { try { localStorage.setItem("ob-desktop", "1"); } catch {} });
    const themeNow = () => { let t = null; try { t = localStorage.getItem("ob-theme"); } catch {} return t === "dark" ? "Dunkel" : t === "light" ? "Hell" : "Wie das Handy"; };
    $("#themeNow").textContent = themeNow();
    $("#menu").querySelector('[data-act="theme"]').onclick = () => {
      let t = null; try { t = localStorage.getItem("ob-theme"); } catch {}
      const next = t === null ? "dark" : t === "dark" ? "light" : null;
      try { next ? localStorage.setItem("ob-theme", next) : localStorage.removeItem("ob-theme"); } catch {}
      if (next) document.documentElement.dataset.theme = next; else delete document.documentElement.dataset.theme;
      $("#themeNow").textContent = themeNow();
    };
    // Woher die Kontakte stammen (Reaktionen, Gruppen, Events, Sales Navigator …), gefüllt über die Chrome-Erweiterung am PC
    api("/api/import/sources").then((r) => {
      const rows = r.sources.filter((x) => x.contacts);
      const el = $("#importInfo");
      if (!el || !rows.length) return;
      el.hidden = false;
      el.innerHTML = `<b>Importiert aus</b>` + rows.map((x) => `<span>${esc(x.label)} <em>${x.contacts}</em></span>`).join("");
    }).catch(() => {});
    pushState().then((st) => { const el = $("#pushNow"); if (el) el.textContent = st; });
    $("#menu").querySelector('[data-act="push"]').onclick = togglePush;
    const pv = $("#menu").querySelector('[data-act="preview"]');
    if (pv) {
      const show = (on) => { $("#previewNow").textContent = on ? "Sichtbar" : "Versteckt"; };
      api("/api/notify/settings").then((n) => show(n.showPreview)).catch(() => {});
      pv.onclick = async () => {
        try {
          // aktuellen Stand vom Server holen: unbekannt gilt nie als „aus“
          const cur = await api("/api/notify/settings");
          const n = await post("/api/notify/settings", { showPreview: !cur.showPreview });
          show(n.showPreview);
          toast(n.showPreview ? "Meldungen zeigen Name und Text" : "Meldungen zeigen nur „Neue Nachricht“");
        } catch (e) { toast(e.message, { err: true }); }
      };
    }
    $("#menu").querySelector('[data-act="appts"]')?.addEventListener("click", () => { hideSheet(); setView("appts"); });
    $("#menu").querySelector('[data-act="tpl"]')?.addEventListener("click", tplList);
    $("#menu").querySelector('[data-act="logout"]')?.addEventListener("click", async () => {
      try { await post("/api/auth/logout"); } catch {}
      location.href = "/login.html?next=%2Fm%2F";
    });
  }
  $("#tabMore").innerHTML = icon("dots", "m-tabico") + "<span>Mehr</span>";
  $("#tabMore").onclick = () => { renderMenu(); showSheet("#sheetMore"); };

  // ---- Rückmeldung ----
  let toastTimer = 0;
  function toast(text, { action, onAction, err = false } = {}) {
    const t = $("#toast");
    clearTimeout(toastTimer);
    t.className = `m-toast ${err ? "err" : ""}`;
    t.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action)}</button>` : ""}`;
    if (action) t.querySelector("button").onclick = () => { t.hidden = true; onAction?.(); };
    t.hidden = false;
    toastTimer = setTimeout(() => { t.hidden = true; }, action ? 6000 : err ? 7000 : 3500);
  }

  // ---- Termine: ansehen, eintragen, ändern, löschen ----
  const canWrite = () => !restricted() && me?.canEdit !== false;
  const apptTime = (a) => new Date(a.starts_at.replace(" ", "T") + "Z");
  const toSql = (d) => d.toISOString().slice(0, 19).replace("T", " ");
  let appts = [];
  /** Übersicht: Planer, Kennzahlen, was heute zu tun ist, laufende Kampagnen. */
  function renderOverview() {
    if (!data) { $("#overview").innerHTML = ""; return; }
    const s = plannerState(), paused = data.pause.paused;
    const todo = open();
    const running = data.campaigns.filter((k) => k.active);
    $("#overview").innerHTML = `<div class="m-ov">
      <div class="m-card m-state"><span class="m-dot ${s.cls}"></span><div><b>${esc(s.title)}</b><span class="sub">${esc(s.sub || "")}</span></div>
        <button type="button" class="m-big ${paused ? "primary" : ""}" id="ovPlanner">${paused ? icon("play") + "Fortsetzen" : icon("pause") + "Pausieren"}</button></div>
      <div class="m-kpis"><div class="m-card"><span>Offene Antworten</span><b>${num(todo.length)}</b></div><div class="m-card"><span>Laufende Kampagnen</span><b>${num(running.length)}</b></div></div>
      <div class="m-card"><h2>Heute zu tun</h2>${todo.length ? todo.slice(0, 3).map((r) => `<button type="button" class="m-todo" data-go="messages"><span class="avatar">${esc(initials(r.first_name, r.last_name))}</span><span><b>${esc(`${r.first_name} ${r.last_name}`.trim() || r.email || "Ohne Namen")}</b><small>${esc(r.campaign)} · ${esc(rel(r.at))}</small></span>${icon("chevron", "m-ico")}</button>`).join("") : `<p class="m-sub">Alles beantwortet.</p>`}</div>
      <div class="m-card"><h2>Kampagnen</h2>${running.length ? running.slice(0, 4).map((k) => { const pc = k.enrolled ? Math.round(100 * ((k.done || 0) + (k.replied || 0)) / k.enrolled) : 0; return `<div class="m-ovcamp"><div class="m-ovrow"><b>${esc(k.name)}</b><span class="m-pillst ok">Läuft</span></div><div class="m-meter" role="progressbar" aria-valuenow="${pc}" aria-valuemin="0" aria-valuemax="100" aria-label="Fortschritt ${esc(k.name)}"><i style="width:${pc}%"></i></div><span class="m-sub">${plural(k.enrolled || 0, ["Kontakt", "Kontakte"])} · ${pc} % fertig</span></div>`; }).join("") : `<p class="m-sub">Gerade läuft keine Kampagne.</p>`}</div></div>`;
    $("#ovPlanner").onclick = () => $("#dockBtn").click();
    document.querySelectorAll("#overview [data-go]").forEach((b) => b.onclick = () => setView(b.dataset.go));
  }

  /** Kontakte: einfache Liste mit Suche (bis 300 neueste). */
  let contactsData = null;
  async function loadContacts() {
    if (!contactsData) {
      $("#contacts").innerHTML = `<li class="m-empty">Lade …</li>`;
      try { contactsData = await api("/api/contacts?limit=300"); }
      catch (e) { $("#contacts").innerHTML = `<li class="m-empty">${esc(e.message)}</li>`; return; }
    }
    drawContacts();
  }
  function drawContacts() {
    const q = $("#contQ").value.trim().toLowerCase();
    const rows = (contactsData || []).filter((c) => !q || [c.first_name, c.last_name, c.company, c.position, c.email].join(" ").toLowerCase().includes(q));
    $("#contacts").innerHTML = rows.length ? rows.slice(0, 100).map((c) => {
      const name = `${c.first_name} ${c.last_name}`.trim() || c.email || "Ohne Namen";
      const sub = [c.position, c.company].filter(Boolean).join(" · ") || c.email || "";
      return `<li class="m-controw m-crow"><div class="m-main">${avatar(c.avatar_url, initials(c.first_name, c.last_name))}<span class="m-txt"><span class="m-line1"><b>${esc(name)}</b>${c.blocked ? `<span class="m-pillst bad">Gesperrt</span>` : ""}</span>${sub ? `<span class="m-sub">${esc(sub)}</span>` : ""}</span></div></li>`;
    }).join("") : `<li class="m-empty">${icon("users", "m-ico")}<b>${q ? "Keine Treffer" : "Noch keine Kontakte"}</b>${q ? "" : "Importiere Kontakte am PC oder lege hier einen an."}</li>`;
  }
  $("#contQ").oninput = () => drawContacts();

  async function loadAppts() {
    try {
      const r = await api("/api/calendar/upcoming");
      appts = r.items;
      const fmt = (a) => apptTime(a).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const open = (a, inner) => canWrite() ? `<button type="button" class="m-appt-open" data-appt="${a.id}" aria-label="${esc(a.title)} bearbeiten">${inner}</button>` : inner;
      $("#appts").innerHTML = (r.requests ? `<li class="m-empty"><b>${r.requests} Terminanfrage${r.requests > 1 ? "n" : ""}</b>warten auf eine Zeit.<a class="m-big" href="/calendar.html" data-desktop>${icon("monitor")}In der PC-Ansicht beantworten</a></li>` : "")
        + (r.items.length ? r.items.map((a) => `<li class="m-appt">${open(a, `<b>${esc(a.title)}</b><span>${esc(fmt(a))} Uhr${a.contact_name ? " · " + esc(a.contact_name) : ""}</span>`)}${a.link && /^https:\/\//.test(a.link) ? `<span><a href="${esc(a.link)}" target="_blank" rel="noopener">Videolink öffnen</a></span>` : ""}</li>`).join("")
        : `<li class="m-empty">${icon("calendar", "m-ico")}<b>Keine anstehenden Termine</b>Zusagen aus Nachrichten erscheinen hier von selbst. Du kannst auch selbst einen Termin eintragen.</li>`);
      document.querySelectorAll("#appts [data-appt]").forEach((b) => b.onclick = () => apptForm(appts.find((x) => x.id === +b.dataset.appt)));
      document.querySelectorAll("#appts [data-desktop]").forEach((a) => a.onclick = () => { try { localStorage.setItem("ob-desktop", "1"); } catch {} });
    } catch (e) { $("#appts").innerHTML = `<li class="m-empty">${esc(e.message)}</li>`; }
  }

  /** Allgemeines Formular im Blatt. fields: [{k, label, type, required, value, rows, options, half}], onSubmit(werte) wirft bei Fehlern. */
  function openForm({ title, fields, submit, onSubmit, remove }) {
    $("#fmTitle").textContent = title;
    const f = $("#fmForm");
    const inp = (x) => x.type === "textarea" ? `<textarea name="${x.k}" rows="3" maxlength="${x.max ?? 500}">${esc(x.value ?? "")}</textarea>`
      : x.type === "select" ? `<select name="${x.k}">${x.options.map(([v, l]) => `<option value="${esc(v)}" ${String(x.value) === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`
      : `<input name="${x.k}" type="${x.type ?? "text"}" value="${esc(x.value ?? "")}" ${x.required ? "required" : ""} ${x.inputmode ? `inputmode="${x.inputmode}"` : ""} ${x.auto ? `autocomplete="${x.auto}"` : 'autocomplete="off"'} maxlength="${x.max ?? 300}" ${x.placeholder ? `placeholder="${esc(x.placeholder)}"` : ""}>`;
    let html = "", row = [];
    const flush = () => { if (row.length) html += `<div class="m-field-row">${row.join("")}</div>`; row = []; };
    for (const x of fields) {
      const h = `<label class="m-field"><span>${esc(x.label)}${x.required ? "" : " (optional)"}</span>${inp(x)}</label>`;
      if (x.half) { row.push(h); if (row.length === 2) flush(); } else { flush(); html += h; }
    }
    flush();
    f.innerHTML = `${html}<p class="m-form-err" role="alert" hidden></p><div class="m-form-foot"><button type="submit" class="m-big primary">${esc(submit)}</button>${remove ? `<button type="button" class="m-big danger" id="fmRemove">${icon("trash")}${esc(remove.label)}</button>` : ""}</div>`;
    const err = f.querySelector(".m-form-err"), btn = f.querySelector('[type="submit"]');
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    f.onsubmit = async (e) => {
      e.preventDefault(); err.hidden = true;
      const vals = Object.fromEntries(new FormData(f).entries());
      for (const x of fields) if (x.required && !String(vals[x.k] ?? "").trim()) { fail(`Bitte „${x.label}“ ausfüllen.`); f.querySelector(`[name="${x.k}"]`)?.focus(); return; }
      btn.disabled = true;
      try { await onSubmit(vals); hideSheet(); } catch (x) { fail(x.message); } finally { btn.disabled = false; }
    };
    if (remove) f.querySelector("#fmRemove").onclick = async (e) => {
      const b = e.currentTarget;
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.lastChild.textContent = "Wirklich? Nochmal tippen"; return; }
      b.disabled = true;
      try { await remove.fn(); hideSheet(); } catch (x) { fail(x.message); b.disabled = false; }
    };
    showSheet("#sheetForm");
    f.querySelector("input, textarea, select")?.focus({ preventScroll: true });
  }

  function apptForm(a) {
    const d = a ? apptTime(a) : new Date(Date.now() + 86400000);
    const pad = (n) => String(n).padStart(2, "0");
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time = a ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : "10:00";
    const durs = [...new Set([15, 30, 45, 60, 90, 120, a?.duration_min ?? 30])].sort((x, y) => x - y).map((n) => [n, n >= 120 && n % 60 === 0 ? `${n / 60} Std.` : `${n} Min.`]);
    openForm({
      title: a ? "Termin ändern" : "Termin eintragen", submit: a ? "Speichern" : "Termin eintragen",
      fields: [
        { k: "title", label: "Titel", required: true, value: a?.title ?? "", max: 120 },
        { k: "date", label: "Datum", type: "date", required: true, value: date, half: true },
        { k: "time", label: "Uhrzeit", type: "time", required: true, value: time, half: true },
        { k: "dur", label: "Dauer", type: "select", required: true, options: durs, value: a?.duration_min ?? 30 },
        { k: "contact_name", label: "Mit wem", value: a?.contact_name ?? "", max: 120 },
        { k: "note", label: "Notiz", type: "textarea", value: a?.note ?? "", max: 1000 },
      ],
      onSubmit: async (v) => {
        const start = new Date(`${v.date}T${v.time}`);
        if (isNaN(start)) throw new Error("Datum oder Uhrzeit passen nicht. Bitte wähle sie noch einmal aus.");
        const body = { title: v.title.trim(), starts_at: toSql(start), duration_min: Number(v.dur), contact_name: v.contact_name.trim(), note: v.note.trim() };
        if (a) await api(`/api/calendar/${a.id}`, { method: "PUT", body: JSON.stringify(body) });
        else await post("/api/calendar", body);
        toast(a ? "Termin gespeichert" : "Termin eingetragen");
        loadAppts();
      },
      remove: a ? { label: "Termin löschen", fn: async () => { await api(`/api/calendar/${a.id}`, { method: "DELETE" }); toast("Termin gelöscht"); loadAppts(); } } : null,
    });
  }

  // ---- Nachrichtenvorlagen verwalten ----
  async function tplList() {
    $("#tplNew").innerHTML = `${icon("plus")}Neue Vorlage`;
    $("#tplNew").onclick = () => tplForm(null);
    const ul = $("#tplList");
    ul.innerHTML = `<li class="m-empty">Lade …</li>`;
    showSheet("#sheetTpl");
    try {
      const { templates } = await api("/api/templates");
      ul.innerHTML = templates.length
        ? templates.map((t) => `<li class="m-appt"><button type="button" class="m-appt-open" data-tpl="${t.id}" aria-label="${esc(t.name)} bearbeiten"><b>${esc(t.name)}</b><span>${esc(String(t.body).replace(/\s+/g, " ").trim().slice(0, 90))}</span></button></li>`).join("")
        : `<li class="m-empty">${icon("file", "m-ico")}<b>Noch keine Vorlagen</b>Leg eine an und füge sie in Antworten mit einem Tipp ein.</li>`;
      ul.querySelectorAll("[data-tpl]").forEach((b) => b.onclick = () => tplForm(templates.find((x) => x.id === +b.dataset.tpl)));
    } catch (e) { ul.innerHTML = `<li class="m-empty">${esc(e.message)}</li>`; }
  }
  function tplForm(t) {
    openForm({
      title: t ? "Vorlage ändern" : "Neue Vorlage", submit: "Speichern",
      fields: [
        { k: "name", label: "Name", required: true, value: t?.name ?? "", max: 80, placeholder: "z. B. Erstkontakt freundlich" },
        { k: "subject", label: "Betreff (nur für E-Mails)", value: t?.subject ?? "", max: 200 },
        { k: "body", label: "Text", type: "textarea", required: true, value: t?.body ?? "", max: 8000 },
      ],
      onSubmit: async (v) => {
        const body = JSON.stringify({ name: v.name, subject: v.subject, body: v.body });
        await api(t ? `/api/templates/${t.id}` : "/api/templates", { method: t ? "PATCH" : "POST", body });
        toast(t ? "Vorlage gespeichert" : "Vorlage angelegt");
        setTimeout(tplList, 0);
      },
      remove: t ? { label: "Vorlage löschen", fn: async () => { await api(`/api/templates/${t.id}`, { method: "DELETE" }); toast("Vorlage gelöscht"); setTimeout(tplList, 0); } } : null,
    });
  }

  // ---- Kontakt hinzufügen ----
  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
  function contactForm() {
    openForm({
      title: "Kontakt hinzufügen", submit: "Kontakt speichern",
      fields: [
        { k: "first_name", label: "Vorname", value: "", half: true, auto: "off" },
        { k: "last_name", label: "Nachname", value: "", half: true },
        { k: "company", label: "Firma", value: "" },
        { k: "position", label: "Position", value: "" },
        { k: "linkedin_url", label: "LinkedIn-Adresse", type: "url", inputmode: "url", value: "", placeholder: "https://www.linkedin.com/in/…", max: 300 },
        { k: "email", label: "E-Mail", type: "email", inputmode: "email", value: "", max: 200 },
      ],
      onSubmit: async (v) => {
        if (!v.linkedin_url.trim() && !v.email.trim()) throw new Error("Trag mindestens eine LinkedIn-Adresse oder eine E-Mail ein.");
        if (v.linkedin_url.trim() && !/^https:\/\/([a-z]+\.)?linkedin\.com\/in\/[^/?#\s]+/i.test(v.linkedin_url.trim())) throw new Error("Die LinkedIn-Adresse muss ein Profil sein, zum Beispiel https://www.linkedin.com/in/name");
        if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) throw new Error("Die E-Mail-Adresse sieht nicht richtig aus.");
        const cols = ["first_name", "last_name", "company", "position", "linkedin_url", "email"];
        const csv = `${cols.join(",")}\n${cols.map((c) => csvCell(String(v[c] ?? "").trim())).join(",")}\n`;
        const r = await api("/api/contacts/import", { method: "POST", headers: { "Content-Type": "text/csv" }, body: csv });
        if (r.otherAccount && !r.imported) throw new Error("Diese Person gehört schon zu einem anderen LinkedIn-Konto.");
        if (!r.imported) throw new Error("Der Kontakt wurde nicht gespeichert. Prüfe LinkedIn-Adresse und E-Mail.");
        toast("Kontakt gespeichert. In der Kampagne kannst du ihn jetzt starten.");
        load({ quiet: true });
      },
    });
  }

  // ---- Kampagne ansehen: Ablauf mit Zahlen und Verlauf ----
  const STEP_LABEL = { visit: "Profil besuchen", invite: "Einladung senden", wait_accept: "Warten bis angenommen", message: "LinkedIn-Nachricht", email: "E-Mail", wait: "Warten", follow: "Profil folgen", like: "Beitrag liken", endorse: "Fähigkeit bestätigen", if: "Wenn … dann", end: "Sequenz beendet" };
  let kaSeq = 0;
  async function openCampaign(id) {
    const k = data?.campaigns.find((c) => c.id === id); if (!k) return;
    const mine = ++kaSeq;
    let steps = []; try { steps = JSON.parse(k.steps_json); } catch {}
    $("#kaName").textContent = k.name;
    $("#kaBody").innerHTML = `<p class="m-sheet-sub">${k.active ? "Läuft" : "Gestoppt"} · ${esc(OB.seqSummary(steps))}</p><p class="m-sheet-sub" id="kaLoad">Lade Verlauf …</p>`;
    showSheet("#sheetCamp");
    let en = [];
    try { en = await api(`/api/campaigns/${id}/enrollments`); } catch (e) { $("#kaLoad").textContent = e.message; return; }
    if (openSheet?.id !== "sheetCamp" || mine !== kaSeq) return;
    const at = (i) => en.filter((e) => e.state === "active" && e.step_index === i).length;
    const stateTxt = (e) => e.state === "active" ? (e.step_index >= steps.length ? "Sequenz zu Ende" : `Schritt ${e.step_index + 1}: ${STEP_LABEL[steps[e.step_index]?.type] ?? ""}`) : (OB.STATES[e.state]?.label ?? e.state);
    const count = (st) => en.filter((e) => e.state === st).length;
    const order = { replied: 0, failed: 1, active: 2, done: 3 };
    const ppl = [...en].sort((a, b) => (order[a.state] ?? 4) - (order[b.state] ?? 4) || b.id - a.id).slice(0, 30);
    $("#kaBody").innerHTML = `<p class="m-sheet-sub">${k.active ? "Läuft" : "Gestoppt"} · ${esc(OB.seqSummary(steps))}</p>
      <div class="m-tiles"><div><b>${num(en.length)}</b><span>Kontakte</span></div><div><b>${num(count("replied"))}</b><span>Antworten</span></div><div><b>${num(count("active"))}</b><span>laufen</span></div></div>
      <h3>Ablauf</h3>
      <ol class="m-steps">${steps.map((s, i) => `<li><span class="t">${i + 1}</span>${esc(STEP_LABEL[s.type] ?? s.type)}${s.type === "wait" ? ` · ${esc(OB.days(s.days))}` : ""}<span class="n ${at(i) ? "" : "zero"}" title="Kontakte gerade in diesem Schritt">${at(i)}</span></li>`).join("")}</ol>
      <h3>Verlauf</h3>
      ${ppl.length ? `<ul class="m-ppl">${ppl.map((e) => `<li><b>${esc(`${e.first_name ?? ""} ${e.last_name ?? ""}`.trim() || "Ohne Namen")}</b><small>${esc(stateTxt(e))}</small></li>`).join("")}</ul>` : `<p class="m-sheet-sub">Noch niemand in dieser Kampagne.</p>`}
      <div class="m-actions">
        ${me?.canEdit !== false ? `<button type="button" class="m-big primary" id="kaAdd">${icon("userplus")}Neue Kontakte hinzufügen</button>
        <button type="button" class="m-big" id="kaTog">${k.active ? "Kampagne stoppen" : "Kampagne starten"}</button>` : ""}
      </div>`;
    const add = $("#kaAdd");
    if (add) add.onclick = async () => {
      if (!(await OB.confirm("Alle neuen Kontakte hinzufügen?", "Alle Kontakte, die noch nicht in dieser Kampagne sind, starten gestreut in den nächsten zwei Stunden.", { ok: "Hinzufügen" }))) return;
      add.disabled = true;
      try { const r = await post(`/api/campaigns/${id}/enroll`, { contactIds: "all" }); toast(r.enrolled ? `${r.enrolled} ${r.enrolled === 1 ? "Kontakt" : "Kontakte"} hinzugefügt. Sie starten gestreut in den nächsten zwei Stunden.${r.blocked ? ` ${r.blocked} gesperrte wurden nicht aufgenommen.` : ""}` : r.blocked ? `${r.blocked} gesperrte Kontakte wurden nicht aufgenommen.` : "Keine neuen Kontakte vorhanden."); hideSheet(); load({ quiet: true }); }
      catch (e) { toast(e.message, { err: true }); add.disabled = false; }
    };
    const tog = $("#kaTog");
    if (tog) tog.onclick = () => { hideSheet(); toggleCampaign(id, document.querySelector(`[data-camp="${id}"]`) ?? tog); };
  }

  // Hauptaktion je Reiter, im Daumenbereich
  function updateFab() {
    const fab = $("#fab");
    const act = (view === "campaigns" || view === "contacts") && me?.canEdit !== false ? ["userplus", "Kontakt", contactForm] : view === "appts" && canWrite() ? ["plus", "Termin", () => apptForm(null)] : null;
    fab.hidden = !act;
    $(".m-body").classList.toggle("has-fab", !!act);
    if (act) { fab.innerHTML = `${icon(act[0])}${act[1]}`; fab.setAttribute("aria-label", act[1] === "Kontakt" ? "Kontakt hinzufügen" : "Termin eintragen"); fab.onclick = act[2]; }
  }

  // ---- Ansicht wechseln ----
  function setView(v, { push = true } = {}) {
    view = v;
    for (const k of VIEWS) {
      $("#" + { overview: "tabOverview", messages: "tabMessages", campaigns: "tabCampaigns", contacts: "tabContacts", appts: "tabAppts" }[k]).setAttribute("aria-selected", String(k === v));
      $("#" + { overview: "pOverview", messages: "pMessages", campaigns: "pCampaigns", contacts: "pContacts", appts: "pAppts" }[k]).hidden = k !== v;
    }
    if (v === "appts") loadAppts();
    if (v === "overview") renderOverview();
    if (v === "contacts") loadContacts();
    $("#tabMore").setAttribute("aria-pressed", String(v === "appts"));
    updateFab();
    if (v === "messages") OB.scrollFade($("#convSources"));
    if (v === "campaigns" && !restricted()) loadReport();
    // Inbox und Termine gehören zum Hauptkonto, nur die Kampagnen folgen dem gewählten Konto
    $("#title").textContent = TITLES[v] + (v === "campaigns" && accountName() ? ` · ${accountName()}` : "");
    if (v === "messages" && !convs && !restricted()) loadConvs();
    if (push) history.replaceState(null, "", v === "campaigns" ? "#kampagnen" : v === "appts" ? "#termine" : v === "overview" ? "#uebersicht" : v === "contacts" ? "#kontakte" : location.pathname);
    window.scrollTo({ top: 0 });
  }
  $("#tabCampaigns").innerHTML = tabHtml("campaigns");
  $("#tabAppts").innerHTML = tabHtml("appts");
  $("#tabMessages").innerHTML = tabHtml("messages");
  $("#tabOverview").innerHTML = tabHtml("overview");
  $("#tabContacts").innerHTML = tabHtml("contacts");
  document.querySelectorAll(".m-tabs button[data-view]").forEach((b) => b.onclick = () => setView(b.dataset.view));
  $(".m-tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = VIEWS.indexOf(view) + (e.key === "ArrowRight" ? 1 : -1);
    const v = VIEWS[(i + VIEWS.length) % VIEWS.length];
    setView(v); $({ messages: "#tabMessages", campaigns: "#tabCampaigns", appts: "#tabAppts" }[v]).focus();
  });

  // ---- Ziehen zum Aktualisieren ----
  (() => {
    let y0 = null, x0 = 0, dy = 0, busy = false;
    const pull = $("#pull"), spin = pull.querySelector("span");
    const PULL_AT = 70; // gezogene Strecke (nach Widerstand), ab der es auslöst
    // Widerstand wird mit der Strecke stärker, nie ein harter Anschlag
    const resist = (d) => 90 * (1 - Math.exp(-d / 160));
    const show = (h) => { pull.style.height = `${h}px`; spin.style.opacity = String(Math.min(1, h / 36)); spin.style.transform = `rotate(${h * 5}deg)`; };
    window.addEventListener("touchstart", (e) => {
      y0 = !busy && window.scrollY <= 0 && !openSheet && !e.target.closest(".m-tabs, .m-sources") ? e.touches[0].clientY : null;
      x0 = e.touches[0].clientX; dy = 0;
    }, { passive: true });
    window.addEventListener("touchmove", (e) => {
      if (y0 === null) return;
      const t = e.touches[0];
      if (dy === 0 && Math.abs(t.clientX - x0) > Math.abs(t.clientY - y0)) { y0 = null; return; } // seitliches Wischen ist keine Zug-Geste
      dy = Math.max(0, t.clientY - y0);
      if (dy > 0) pull.classList.add("pulling");
      const h = resist(dy);
      show(h);
      const now = h >= PULL_AT;
      if (now !== pull.classList.contains("armed")) { pull.classList.toggle("armed", now); if (now) navigator.vibrate?.(8); }
    }, { passive: true });
    const end = async (e) => {
      if (y0 === null) return;
      y0 = null;
      pull.classList.remove("pulling");
      if (e.type === "touchend" && resist(dy) >= PULL_AT) {
        busy = true; pull.classList.add("loading"); spin.style.transform = ""; pull.style.height = "44px";
        try { await load({ quiet: true }); } finally {
          busy = false; pull.classList.remove("loading", "armed"); pull.style.height = "0"; spin.style.opacity = "";
        }
      } else { pull.classList.remove("armed"); pull.style.height = "0"; spin.style.opacity = ""; spin.style.transform = ""; }
    };
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
  })();

  window.addEventListener("scroll", () => $(".m-head").classList.toggle("scrolled", window.scrollY > 4), { passive: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load({ quiet: true }); });
  setInterval(() => { if (!document.hidden && !openSheet) load({ quiet: true }); }, 60000);
  // Zahl am App-Symbol (Android-Hülle): sofort beim Öffnen, beim Verlassen und nach jeder Änderung
  async function syncBadge() {
    if (!window.OutreachApp?.badge) return;
    try { window.OutreachApp.badge((await api("/api/inbox/status")).unread | 0); } catch { /* nächstes Mal */ }
  }
  syncBadge();
  setInterval(syncBadge, 30000);
  document.addEventListener("visibilitychange", syncBadge);

  fetch("/api/auth/status").then((r) => r.json()).then((s) => { remote = !!s.remote; }).catch(() => {});
  OB.team.then((t) => {
    me = t;
    if (!me) { setView(location.hash === "#termine" ? "appts" : location.hash === "#uebersicht" ? "overview" : location.hash === "#kontakte" ? "contacts" : location.hash === "#kampagnen" || location.hash === "#bericht" ? "campaigns" : "messages", { push: false }); return; }
    // veraltete Kontowahl verwerfen, sonst lehnt der Server alles ab
    try { if (localStorage.getItem(OB.ACCOUNT_KEY) && !me.accounts.some((a) => String(a.id) === localStorage.getItem(OB.ACCOUNT_KEY))) { localStorage.removeItem(OB.ACCOUNT_KEY); location.reload(); return; } } catch {}
    if (restricted()) {
      for (const id of ["#tabOverview", "#tabContacts", "#pOverview", "#pContacts", "#tabMessages", "#tabAppts", "#pMessages", "#pAppts", "#report"]) $(id)?.remove();
      VIEWS.splice(0, VIEWS.length, "campaigns");
      const tabs = $(".m-tabs"); if (tabs) tabs.hidden = true;
      $(".m-foot-hint")?.remove();
    }
    setView(restricted() ? "campaigns" : location.hash === "#termine" ? "appts" : location.hash === "#uebersicht" ? "overview" : location.hash === "#kontakte" ? "contacts" : location.hash === "#kampagnen" || location.hash === "#bericht" ? "campaigns" : "messages", { push: false });
  });
  // Beim Verlassen merken, bis wann alles gesehen ist
  const markSeen = () => { try { localStorage.setItem("ob-m-seen", String(Date.now())); } catch {} };
  document.addEventListener("visibilitychange", () => { if (document.hidden) markSeen(); });
  window.addEventListener("pagehide", markSeen);
  load();
})();
