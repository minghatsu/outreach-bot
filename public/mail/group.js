// Mails nach Jahr und Monat gruppieren, neueste zuerst. Ohne Abhängigkeiten, damit auch der Test sie lädt.
(function () {
  const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const time = (iso) => { const t = iso ? new Date(iso).getTime() : NaN; return Number.isFinite(t) ? t : null; };
  /** Neueste zuerst; Mails ohne Datum ans Ende, sonst bleibt die Reihenfolge stabil. */
  function sortNewestFirst(items) {
    return items.map((m, i) => ({ m, i, t: time(m.date) })).sort((a, b) =>
      (a.t === null) - (b.t === null) || (b.t ?? 0) - (a.t ?? 0) || a.i - b.i).map((x) => x.m);
  }
  const monthKey = (iso) => { const t = time(iso); if (t === null) return "none"; const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const monthLabel = (iso) => { const t = time(iso); if (t === null) return "Ohne Datum"; const d = new Date(t); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  /** [{ key, label, items }] von neu nach alt. */
  function groupByMonth(items) {
    const out = [];
    for (const m of sortNewestFirst(items)) {
      const key = monthKey(m.date);
      let g = out[out.length - 1];
      if (!g || g.key !== key) { g = { key, label: monthLabel(m.date), items: [] }; out.push(g); }
      g.items.push(m);
    }
    return out;
  }
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const yearOf = (key) => (key === "none" ? "none" : key.slice(0, 4));
  /** Jahr -> Monate -> Mails, neueste zuerst. */
  function groupByYear(items) {
    const years = [];
    for (const mg of groupByMonth(items)) {
      const y = yearOf(mg.key);
      let g = years[years.length - 1];
      if (!g || g.key !== y) { g = { key: y, label: y === "none" ? "Ohne Datum" : y, months: [], count: 0, unread: 0 }; years.push(g); }
      mg.count = mg.items.length; mg.unread = mg.items.filter((m) => !m.seen).length;
      g.months.push(mg); g.count += mg.count; g.unread += mg.unread;
    }
    return years;
  }
  /** Standard ohne gemerkten Zustand: nur der aktuelle Monat (und sein Jahr) ist offen. */
  function defaultOpen(kind, key, now = new Date()) {
    const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return kind === "y" ? key === String(now.getFullYear()) : key === cur;
  }
  const badge = (n) => (n ? `<span class="mb-gun" title="${n} ungelesen">${n}</span>` : "");
  const head = (kind, id, label, count, unread, open, body) =>
    `<section class="mb-g mb-g-${kind} ${open ? "open" : ""}"><button type="button" class="mb-gh" data-kind="${kind}" data-key="${esc(id)}" aria-expanded="${open}" aria-controls="mbg-${kind}-${esc(id)}">` +
    `<svg class="mb-gc" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg><span class="mb-gl">${esc(label)}</span>${badge(unread)}<span class="mb-gn">${count}</span></button>` +
    `<div class="mb-gb" id="mbg-${kind}-${esc(id)}"><div class="mb-gi">${body}</div></div></section>`;
  /** opts: renderMonth(items) -> HTML der Zeilen, isOpen(kind, key) -> bool */
  function render(items, opts) {
    return groupByYear(items).map((y) => head("y", y.key, y.label, y.count, y.unread, opts.isOpen("y", y.key),
      y.months.map((m) => head("m", m.key, m.label, m.count, m.unread, opts.isOpen("m", m.key), opts.renderMonth(m.items))).join(""))).join("");
  }
  /** Klicks auf die Überschriften: in place auf- und zuklappen (damit die Animation läuft). */
  function bind(root, onToggle) {
    root.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest(".mb-gh");
      if (!b || !root.contains(b)) return;
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      b.parentElement.classList.toggle("open", open);
      if (onToggle) onToggle(b.dataset.kind, b.dataset.key, open);
    });
  }
  globalThis.MBGroup = { sortNewestFirst, monthKey, monthLabel, groupByMonth, groupByYear, defaultOpen, render, bind };
})();
