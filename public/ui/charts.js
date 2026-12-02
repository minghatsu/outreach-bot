/* Kleines Säulendiagramm (SVG) für die Berichte, Handy und PC. Farben kommen aus den CSS-Variablen (Hell und Dunkel). */
window.OBCharts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const dm = (k) => { const [, m, d] = k.split("-"); return `${+d}.${+m}.`; };
  const dmy = (k) => { const [y, m, d] = k.split("-"); return `${+d}.${+m}.${y}`; };
  const fmt = (n) => n.toLocaleString("de-DE");

  /** Obergrenze und Schritt der Achse (1, 2, 5 × 10^n), etwa 4 Teilstriche. */
  function nice(max) {
    if (max <= 0) return { top: 4, step: 1 };
    const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    return { top: step * Math.ceil(max / step), step };
  }

  /** rows: [{ day: "YYYY-MM-DD", value: number }]; zeichnet in das Element `el` und passt sich der Breite an. */
  function bars(el, rows, { height = 170, unit = ["Aktion", "Aktionen"], label = "Gesendete Aktionen pro Tag" } = {}) {
    const draw = () => {
      const W = Math.max(240, el.clientWidth), H = height, left = 34, bottom = 22, top = 8, right = 4;
      const cw = W - left - right, ch = H - bottom - top;
      const { top: yMax, step } = nice(Math.max(0, ...rows.map((r) => r.value)));
      const slot = cw / Math.max(1, rows.length), bw = Math.max(2, Math.min(22, slot - 2));
      const total = rows.reduce((s, r) => s + r.value, 0);
      const peak = rows.reduce((b, r) => (r.value > b.value ? r : b), rows[0] || { value: 0, day: "" });
      let g = "";
      for (let v = 0; v <= yMax; v += step) {
        const y = top + ch - (v / yMax) * ch;
        g += `<line x1="${left}" x2="${W - right}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-width="1"/>`
          + `<text x="${left - 6}" y="${y + 4}" text-anchor="end" font-size="12" fill="var(--muted)">${fmt(v)}</text>`;
      }
      const every = Math.ceil(rows.length / Math.max(2, Math.floor(cw / 56)));
      let lastX = -99;
      rows.forEach((r, i) => {
        const x = left + i * slot + (slot - bw) / 2, h = (r.value / yMax) * ch;
        if (r.value > 0) {
          // Kopf der Säule 4 px gerundet, unten bündig an der Grundlinie
          const rr = Math.min(4, bw / 2, h);
          g += `<path d="M${x},${top + ch} V${top + ch - h + rr} q0,${-rr} ${rr},${-rr} h${bw - 2 * rr} q${rr},0 ${rr},${rr} V${top + ch} Z" fill="var(--accent)"><title>${esc(dmy(r.day))}: ${fmt(r.value)} ${unit[r.value === 1 ? 0 : 1]}</title></path>`;
        }
        const cx = left + i * slot + slot / 2, last = i === rows.length - 1;
        // Beschriftung: regelmäßig und der letzte Tag, wenn er nicht an den vorigen stößt (am Rand rechtsbündig)
        if ((i % every === 0 || last) && cx - lastX >= 48 && (last || cx <= W - right - 24)) {
          const end = cx > W - right - 22;
          g += `<text x="${end ? W - right : cx}" y="${H - 6}" text-anchor="${end ? "end" : "middle"}" font-size="12" fill="var(--muted)">${dm(r.day)}</text>`;
          lastX = cx;
        }
      });
      g += `<line x1="${left}" x2="${W - right}" y1="${top + ch}" y2="${top + ch}" stroke="var(--muted)" stroke-width="1"/>`;
      const summary = total
        ? `${label}: ${fmt(total)} ${unit[total === 1 ? 0 : 1]} im Zeitraum, am meisten am ${dmy(peak.day)} mit ${fmt(peak.value)}.`
        : `${label}: keine im Zeitraum.`;
      el.innerHTML = `<svg xmlns="${NS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(summary)}">${g}</svg>`
        + (total ? "" : `<p class="hint" style="margin:6px 0 0">Noch nichts gesendet in diesem Zeitraum.</p>`);
    };
    draw();
    if (el._ro) el._ro.disconnect();
    if (window.ResizeObserver) { let w = el.clientWidth; el._ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }); el._ro.observe(el); }
  }
  return { bars };
})();
