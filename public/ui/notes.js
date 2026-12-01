/*
 * Notizen eines Kontakts: schlichte Liste mit Eingabefeld, gleich auf PC (Seitenpanel, Inbox) und Handy.
 * Nutzung: OB.notes.mount(element, kontaktNr, { onChange }). Daten: /api/contacts/:id/notes (src/notes.ts).
 * Leser sehen die Notizen, aber ohne Eingabe und Knöpfe.
 */
(() => {
  const { api, esc, rel, fmtDate, icon, toast, confirm: ask } = OB;

  async function mount(el, contactId, { onChange } = {}) {
    const me = await OB.team;
    const canEdit = me ? me.canEdit !== false : true;
    let notes = [], editing = null, busy = false, draft = ""; // draft: halbfertige neue Notiz, bleibt beim Neuzeichnen erhalten
    const base = `/api/contacts/${contactId}/notes`;
    const changed = () => { try { onChange?.(notes); } catch { /* nur Hinweis an die Seite */ } };

    function stamp(n) {
      const edited = !!n.edited;
      return `<span title="${esc(fmtDate(n.created_at))}">${esc(rel(n.created_at))}</span>${edited ? ` · <span title="${esc(fmtDate(n.updated_at))}">bearbeitet</span>` : ""}${n.author && n.author !== "Inhaber" ? ` · ${esc(n.author)}` : ""}`;
    }
    function draw() {
      if (!el.isConnected) return;
      const open = editing !== null;
      el.classList.add("ob-notes");
      el.innerHTML = `${canEdit ? `<form class="ob-note-new" aria-label="Neue Notiz"><textarea rows="2" maxlength="5000" placeholder="Notiz hinzufügen …" aria-label="Neue Notiz">${esc(draft)}</textarea>
          <div class="ob-note-bar"><span class="hint">Strg+Enter speichert</span><button class="btn sm" type="submit">Speichern</button></div></form>` : ""}
        <ul class="ob-note-list">${notes.map((n) => n.id === editing
          ? `<li class="ob-note editing" data-id="${n.id}"><form class="ob-note-edit"><textarea rows="3" maxlength="5000" aria-label="Notiz bearbeiten">${esc(n.body)}</textarea>
              <div class="ob-note-bar"><button class="btn ghost sm" type="button" data-cancel>Abbrechen</button><button class="btn sm" type="submit">Speichern</button></div></form></li>`
          : `<li class="ob-note" data-id="${n.id}"><div class="ob-note-text">${esc(n.body)}</div>
              <div class="ob-note-meta"><span>${stamp(n)}</span>${canEdit && !open ? `<span class="ob-note-acts"><button class="btn ghost icon" type="button" data-edit="${n.id}" aria-label="Notiz bearbeiten" title="Bearbeiten">${icon("pencil")}</button><button class="btn ghost icon" type="button" data-del="${n.id}" aria-label="Notiz löschen" title="Löschen">${icon("trash")}</button></span>` : ""}</div></li>`).join("")}</ul>
        ${notes.length ? "" : `<p class="ob-note-empty">Noch keine Notizen.${canEdit ? " Halte hier fest, was du über die Person weißt." : ""}</p>`}`;
      const area = (sel) => el.querySelector(sel);
      const nf = area(".ob-note-new");
      if (nf) {
        const ta = nf.querySelector("textarea");
        ta.oninput = () => { draft = ta.value; };
        nf.onsubmit = (e) => { e.preventDefault(); add(ta); };
        ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); nf.requestSubmit(); } };
      }
      const ef = area(".ob-note-edit");
      if (ef) {
        const ta = ef.querySelector("textarea");
        ef.onsubmit = (e) => { e.preventDefault(); save(ta.value); };
        ta.onkeydown = (e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ef.requestSubmit(); }
          if (e.key === "Escape") { e.stopPropagation(); editing = null; draw(); }
        };
        ef.querySelector("[data-cancel]").onclick = () => { editing = null; draw(); };
        ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
      }
      el.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { editing = +b.dataset.edit; draw(); });
      el.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => remove(+b.dataset.del));
    }
    async function run(fn) {
      if (busy) return;
      busy = true;
      try { await fn(); } catch (e) { toast(e.message, "err"); } finally { busy = false; }
    }
    const add = (ta) => run(async () => {
      const body = ta.value.trim();
      if (!body) { ta.focus(); return; }
      const r = await api(base, { method: "POST", body: JSON.stringify({ body }) });
      notes = [r.note, ...notes]; draft = ""; draw(); changed();
      el.querySelector(".ob-note-new textarea")?.focus();
    });
    const save = (value) => run(async () => {
      const body = value.trim();
      if (!body) throw new Error("Bitte eine Notiz eingeben");
      const r = await api(`${base}/${editing}`, { method: "PATCH", body: JSON.stringify({ body }) });
      notes = notes.map((n) => (n.id === r.note.id ? r.note : n)); editing = null; draw(); changed();
    });
    const remove = async (id) => {
      if (!(await ask("Notiz löschen?", "Die Notiz wird dauerhaft entfernt.", { ok: "Löschen", danger: true }))) return;
      run(async () => {
        await api(`${base}/${id}`, { method: "DELETE" });
        notes = notes.filter((n) => n.id !== id); draw(); changed(); toast("Notiz gelöscht");
      });
    };

    el.classList.add("ob-notes");
    el.innerHTML = `<p class="ob-note-empty" aria-busy="true">Lade Notizen …</p>`;
    try { notes = (await api(base)).notes; }
    catch (e) { if (el.isConnected) el.innerHTML = `<p class="ob-note-empty">${esc(e.message)}</p>`; return { notes: () => notes }; }
    draw();
    return { notes: () => notes };
  }

  OB.notes = { mount };
})();
