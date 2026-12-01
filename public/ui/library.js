/*
 * Bibliothek eigener Nachrichtenvorlagen als Dialog: auswählen, neu anlegen, ändern (Name, Betreff, Text), löschen.
 * Nutzung: OB.library.open({ onPick(vorlage), draft: { subject, body }, startNew }). Ohne onPick ist es die reine Verwaltung; startNew öffnet gleich das Formular für eine neue Vorlage (mit draft vorbefüllt).
 * Platzhalter wie {{Vorname}} und {Hallo|Hi} gelten wie in Sequenzen. Daten: /api/templates (src/library.ts).
 */
(() => {
  const { api, esc, icon, toast, confirm: ask } = OB;
  const VARS = ["Vorname", "Nachname", "Firma", "Position"];
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

  async function open({ onPick, draft, startNew = false } = {}) {
    const me = await OB.team;
    const canEdit = me ? me.canEdit !== false : true;
    let list = [], q = "";
    const d = document.createElement("dialog");
    d.className = "ob-lib";
    d.setAttribute("aria-label", "Vorlagen");
    document.body.append(d);
    d.onclose = () => d.remove();
    // Klick auf den Hintergrund schließt nur die Liste (nicht das Formular mit ungespeichertem Text) und nur, wenn auch das Drücken dort begann
    let editing = false, downOnBackdrop = false;
    d.addEventListener("mousedown", (e) => { downOnBackdrop = e.target === d; });
    d.addEventListener("click", (e) => { if (e.target === d && downOnBackdrop && !editing) d.close(); });

    const reload = async () => { list = (await api("/api/templates")).templates; };

    function drawList() {
      editing = false;
      const needle = q.trim().toLowerCase();
      const shown = list.filter((t) => !needle || `${t.name} ${t.body}`.toLowerCase().includes(needle));
      d.innerHTML = `<div class="dlg-body ob-lib-body">
          <div class="ob-lib-head"><h2>Vorlagen</h2><button class="btn ghost icon" type="button" data-x aria-label="Schließen">${icon("x")}</button></div>
          ${list.length > 5 ? `<input type="search" id="libQ" placeholder="Vorlage suchen" aria-label="Vorlage suchen" value="${esc(q)}">` : ""}
          ${shown.length ? `<ul class="ob-lib-list">${shown.map((t) => `<li><button type="button" class="ob-lib-item" data-pick="${t.id}"${onPick ? "" : ` data-edit="${t.id}"`}>
              <b>${esc(t.name)}</b><span>${esc(flat(t.body).slice(0, 110))}</span></button>
              ${canEdit && onPick ? `<button type="button" class="btn ghost icon" data-edit="${t.id}" aria-label="${esc(t.name)} bearbeiten" title="Bearbeiten">${icon("pencil")}</button>` : ""}</li>`).join("")}</ul>`
            : `<p class="ob-lib-empty">${list.length ? "Keine Vorlage gefunden." : `Noch keine Vorlagen.${canEdit ? " Speichere Texte, die du öfter brauchst, und füge sie mit einem Klick ein." : ""}`}</p>`}
        </div>
        ${canEdit ? `<div class="dlg-foot">${draft && flat(draft.body) ? `<button class="btn sec" type="button" data-save-draft>Aktuellen Text speichern</button>` : ""}<button class="btn${draft && flat(draft.body) ? "" : " sec"}" type="button" data-new>${icon("plus")}Neue Vorlage</button></div>` : ""}`;
      d.querySelector("[data-x]").onclick = () => d.close();
      const qi = d.querySelector("#libQ");
      if (qi) qi.oninput = () => { q = qi.value; const pos = qi.selectionStart; drawList(); const n = d.querySelector("#libQ"); n.focus(); n.setSelectionRange(pos, pos); };
      d.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => {
        const t = list.find((x) => x.id === +b.dataset.pick);
        if (!t) return;
        if (onPick) { d.close(); onPick(t); } else edit(t);
      });
      d.querySelectorAll("button[data-edit]:not([data-pick])").forEach((b) => b.onclick = () => edit(list.find((x) => x.id === +b.dataset.edit)));
      d.querySelector("[data-new]")?.addEventListener("click", () => edit(null));
      d.querySelector("[data-save-draft]")?.addEventListener("click", () => edit(null, draft));
    }

    function edit(t, from) {
      editing = true;
      const v = t ?? { name: "", subject: from?.subject ?? "", body: from?.body ?? "" };
      d.innerHTML = `<form class="ob-lib-form" novalidate><div class="dlg-body ob-lib-body">
          <div class="ob-lib-head"><h2>${t ? "Vorlage bearbeiten" : "Neue Vorlage"}</h2><button class="btn ghost icon" type="button" data-x aria-label="Schließen">${icon("x")}</button></div>
          <label class="f" for="libName">Name</label><input id="libName" maxlength="80" value="${esc(v.name)}" placeholder="z. B. Erstkontakt freundlich" autocomplete="off">
          <label class="f" for="libSubj">Betreff (nur für E-Mails, optional)</label><input id="libSubj" maxlength="200" value="${esc(v.subject)}" autocomplete="off">
          <label class="f" for="libBody">Text</label><textarea id="libBody" maxlength="8000" rows="7">${esc(v.body)}</textarea>
          <div class="ob-lib-chips">${VARS.map((x) => `<button type="button" class="chip" data-var="{{${x}}}">{{${x}}}</button>`).join("")}<button type="button" class="chip" data-var="{Hallo|Hi|Guten Tag}">{Hallo|Hi|Guten Tag}</button></div>
          <p class="hint">Platzhalter werden beim Senden mit den Angaben der Person gefüllt. Mit {Hallo|Hi} wählt der Bot zufällig eine Fassung.</p>
          <p class="ob-lib-err" role="alert" hidden></p>
        </div>
        <div class="dlg-foot">${t ? `<button class="btn ghost danger-text" type="button" data-del>${icon("trash")}Löschen</button><span class="spacer"></span>` : ""}<button class="btn sec" type="button" data-back>Zurück</button><button class="btn" type="submit" data-save>Speichern</button></div></form>`;
      const f = d.querySelector("form"), err = d.querySelector(".ob-lib-err");
      const show = (m) => { err.textContent = m; err.hidden = !m; };
      d.querySelector("[data-x]").onclick = () => d.close();
      d.querySelector("[data-back]").onclick = () => drawList();
      d.querySelectorAll("[data-var]").forEach((b) => b.onmousedown = (e) => {
        e.preventDefault();
        const el = d.querySelector("#libBody"), a = el.selectionStart ?? el.value.length, z = el.selectionEnd ?? a;
        el.value = el.value.slice(0, a) + b.dataset.var + el.value.slice(z); el.focus(); el.selectionStart = el.selectionEnd = a + b.dataset.var.length;
      });
      let busy = false;
      const save = async () => {
        if (busy) return;
        const body = { name: d.querySelector("#libName").value, subject: d.querySelector("#libSubj").value, body: d.querySelector("#libBody").value };
        busy = true; show("");
        try {
          await api(t ? `/api/templates/${t.id}` : "/api/templates", { method: t ? "PATCH" : "POST", body: JSON.stringify(body) });
          await reload(); toast(t ? "Vorlage gespeichert" : "Vorlage angelegt"); drawList();
        } catch (e) { show(e.message); } finally { busy = false; }
      };
      f.onsubmit = (e) => { e.preventDefault(); save(); };
      d.querySelector("#libBody").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
      d.querySelector("[data-del]")?.addEventListener("click", async () => {
        if (!(await ask("Vorlage löschen?", `„${t.name}“ wird dauerhaft entfernt. Bereits gesendete Nachrichten und Kampagnen ändern sich nicht.`, { ok: "Löschen", danger: true }))) return;
        try { await api(`/api/templates/${t.id}`, { method: "DELETE" }); await reload(); toast("Vorlage gelöscht"); drawList(); } catch (e) { show(e.message); }
      });
      (t ? d.querySelector("#libBody") : d.querySelector("#libName")).focus();
    }

    try { await reload(); } catch (e) { d.remove(); toast(e.message, "err"); return; }
    if (canEdit && startNew) edit(null, draft); else drawList();
    d.showModal();
  }

  /** Text an der Cursorposition eines Feldes einfügen (Eingabe-Ereignis, damit Zähler und Vorschau mitziehen). */
  function insertAt(el, text) {
    const a = el.selectionStart ?? el.value.length, z = el.selectionEnd ?? a;
    el.value = el.value.slice(0, a) + text + el.value.slice(z);
    el.focus(); el.selectionStart = el.selectionEnd = a + text.length;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  OB.library = { open, insertAt };
})();
