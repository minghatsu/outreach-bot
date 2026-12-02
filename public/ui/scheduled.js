/*
 * Nachrichten zeitversetzt senden, gleich auf PC (Inbox) und Handy.
 * OB.scheduled.pick({ text, at, title, ok, hint }) fragt Text und Zeit ab (Dialog), liefert { text, at } oder null.
 * OB.scheduled.mount(element, unterhaltungsNr, { onChange }) zeigt die geplanten Nachrichten einer Unterhaltung mit Ändern und Abbrechen.
 * OB.scheduled.openList() zeigt alle geplanten Nachrichten. Daten: /api/inbox/scheduled (src/inbox/scheduled.ts).
 */
(() => {
  const { api, post, esc, icon, toast, confirm: ask } = OB;
  const when = (iso) => new Date(iso).toLocaleString("de-DE", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const local = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const stamp = (j) => `${j.send_at.replace(" ", "T")}Z`;

  /** Vorschläge: in einer Stunde, morgen früh, Montag früh. */
  function quick() {
    const now = new Date();
    const at = (days, h) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
    const out = [["In 1 Stunde", new Date(Math.ceil((now.getTime() + 3600e3) / 900e3) * 900e3)], ["Morgen 9 Uhr", at(1, 9)]];
    const toMon = (8 - now.getDay()) % 7 || 7;
    if (toMon > 1) out.push(["Montag 9 Uhr", at(toMon, 9)]);
    return out;
  }

  function pick({ text = "", at = null, title = "Später senden", ok = "Planen", hint = "" } = {}) {
    return new Promise((resolve) => {
      const d = document.createElement("dialog");
      d.className = "ob-sched-dlg";
      d.setAttribute("aria-label", title);
      const first = at ? new Date(at) : quick()[1][1];
      const initial = at ? local(first) : null; // unveränderte Zeit einer bestehenden Nachricht wird nicht auf „Vergangenheit“ geprüft
      d.innerHTML = `<form class="dlg-body" method="dialog">
          <h2>${esc(title)}</h2>
          <label class="ob-sched-l">Nachricht<textarea rows="4" maxlength="8000" required></textarea></label>
          <div class="ob-sched-q" role="group" aria-label="Schnellauswahl">${quick().map(([l, t]) => `<button class="btn sec sm" type="button" data-t="${local(t)}">${esc(l)}</button>`).join("")}</div>
          <label class="ob-sched-l">Senden am<input type="datetime-local" required ${at ? "" : `min="${local(new Date())}"`} value="${local(first)}"></label>
          ${hint ? `<p class="muted ob-sched-hint">${esc(hint)}</p>` : ""}
        </form>
        <div class="dlg-foot"><button class="btn sec" type="button" data-no>Abbrechen</button><button class="btn" type="button" data-ok>${esc(ok)}</button></div>`;
      document.body.append(d);
      const ta = d.querySelector("textarea"), dt = d.querySelector("input");
      ta.value = text;
      d.querySelectorAll("[data-t]").forEach((b) => { b.onclick = () => { dt.value = b.dataset.t; }; });
      let result = null;
      const done = () => {
        if (!ta.value.trim()) { ta.focus(); return; }
        const t = new Date(dt.value);
        if (!dt.value || Number.isNaN(t.getTime())) { dt.focus(); return; }
        if (dt.value !== initial && t.getTime() < Date.now() - 60000) { toast("Die gewählte Zeit liegt in der Vergangenheit", { err: true }); return; }
        result = { text: ta.value.trim(), at: t.toISOString(), changed: dt.value !== initial };
        d.close();
      };
      d.querySelector("[data-ok]").onclick = done;
      d.querySelector("[data-no]").onclick = () => d.close();
      d.onclose = () => { resolve(result); d.remove(); };
      d.showModal();
      ta.focus();
    });
  }

  /** Zeilen mit Ändern und Abbrechen; `showName`: Name der Person davor (globale Liste). */
  function rows(items, showName) {
    return items.map((j) => {
      const note = j.status === "failed" ? `<span class="ob-sched-err">${esc(j.reason ?? "Nicht gesendet")}</span>`
        : j.status === "sending" ? `<span class="muted">Wird gerade gesendet …</span>`
        : j.reason ? `<span class="muted">${esc(j.reason)}</span>` : "";
      const busy = j.status === "sending";
      return `<li class="ob-sched-row${j.status === "failed" ? " failed" : ""}" data-id="${j.id}">
        <div class="ob-sched-main"><b>${icon("clock")}${esc(when(stamp(j)))}${showName ? ` · ${esc(j.counterpart_name || "Unbekannt")}` : ""}</b>
          <span class="ob-sched-text">${esc(flat(j.body).slice(0, 140))}</span>${note}</div>
        ${busy ? "" : `<div class="ob-sched-acts"><button class="btn ghost sm" type="button" data-edit="${j.id}">${j.status === "failed" ? "Neu planen" : "Ändern"}</button><button class="btn ghost sm danger-text" type="button" data-cancel="${j.id}">${j.status === "failed" ? "Verwerfen" : "Abbrechen"}</button></div>`}</li>`;
    }).join("");
  }

  function wire(el, getItems, reload) {
    el.onclick = async (e) => {
      const edit = e.target.closest("[data-edit]"), cx = e.target.closest("[data-cancel]");
      if (!edit && !cx) return;
      const id = Number((edit ?? cx).dataset.edit ?? (edit ?? cx).dataset.cancel);
      const j = getItems().find((x) => x.id === id);
      if (!j) return;
      try {
        if (cx) {
          if (j.status === "pending" && !(await ask("Geplante Nachricht abbrechen?", "Sie wird nicht gesendet.", { ok: "Abbrechen", danger: true }))) return;
          await post(`/api/inbox/scheduled/${id}/cancel`);
          toast(j.status === "failed" ? "Verworfen" : "Geplante Nachricht abgebrochen");
        } else {
          const r = await pick({ title: j.status === "failed" ? "Neu planen" : "Geplante Nachricht ändern", ok: "Speichern", text: j.body, at: j.status === "failed" ? null : stamp(j) });
          if (!r) return;
          await post(`/api/inbox/scheduled/${id}`, { text: r.text, ...(r.changed ? { at: r.at } : {}) });
          toast("Gespeichert");
        }
      } catch (err) { toast(err.message, { err: true }); }
      reload();
    };
  }

  /** Banner mit den geplanten Nachrichten einer Unterhaltung. Aktualisiert sich selbst, solange er auf der Seite ist. */
  function mount(el, convId, { onChange } = {}) {
    let items = [];
    // Der Banner-Platz wird beim Wechsel der Unterhaltung wiederverwendet: alten Takt beenden, damit er nichts Fremdes zeichnet
    clearInterval(el._schedTimer);
    const mine = Symbol();
    el._schedMine = mine;
    const draw = () => {
      el.hidden = !items.length;
      el.className = "ob-sched";
      el.innerHTML = items.length ? `<ul class="ob-sched-list" aria-label="Geplante Nachrichten">${rows(items, false)}</ul>` : "";
    };
    const reload = async () => {
      if (!el.isConnected || el._schedMine !== mine) { clearInterval(el._schedTimer); return; }
      let got; try { got = await api(`/api/inbox/scheduled?conversation=${convId}`); } catch { return; }
      if (el._schedMine !== mine) return; // inzwischen eine andere Unterhaltung
      items = got;
      draw();
      try { onChange?.(items); } catch { /* nur Hinweis an die Seite */ }
    };
    wire(el, () => items, reload);
    el._schedTimer = setInterval(reload, 30000);
    reload();
    return { reload };
  }

  const count = async () => { try { return (await api("/api/inbox/scheduled")).length; } catch { return 0; } };

  /** Alle geplanten Nachrichten als Dialog. */
  async function openList({ onChange } = {}) {
    const d = document.createElement("dialog");
    d.className = "ob-sched-dlg";
    d.setAttribute("aria-label", "Geplante Nachrichten");
    document.body.append(d);
    let items = [];
    const draw = () => {
      d.innerHTML = `<div class="dlg-body"><div class="ob-lib-head"><h2>Geplante Nachrichten</h2><button class="btn ghost icon" type="button" data-x aria-label="Schließen">${icon("x")}</button></div>
        ${items.length ? `<ul class="ob-sched-list">${rows(items, true)}</ul>` : `<p class="ob-lib-empty">Keine Nachricht geplant. In jeder Unterhaltung gibt es neben dem Senden-Knopf „Später senden“.</p>`}</div>`;
      d.querySelector("[data-x]").onclick = () => d.close();
    };
    const reload = async () => { try { items = await api("/api/inbox/scheduled"); } catch (e) { toast(e.message, { err: true }); } draw(); try { onChange?.(items); } catch { /* nur Hinweis */ } };
    wire(d, () => items, reload);
    d.onclose = () => d.remove();
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    await reload();
    d.showModal();
  }

  window.OB.scheduled = { pick, mount, openList, count };
})();
