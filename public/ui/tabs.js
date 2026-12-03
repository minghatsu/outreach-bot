/* Reiter für LinkedIn und Postfächer (Inbox und Mailprogramm): Zahl der Ungelesenen am oberen Rand,
   Reihenfolge per Drag and Drop selbst festlegen (wird im Programm gespeichert). */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let tabs = [], active = null, dragId = null, reloadTimer = 0;
  const safeDecode = (v) => { try { return decodeURIComponent(v); } catch { return ""; } };
  const page = () => document.body.dataset.page;
  const api = (p, o = {}) => fetch(p, { ...o, headers: { "Content-Type": "application/json", "X-Outreach": "1" } }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });

  function activeFromPage() {
    if (page() === "inbox") return "linkedin";
    const m = location.hash.match(/acc=([^&]+)/);
    return m ? "mail:" + safeDecode(m[1]) : active;
  }
  function draw() {
    const bar = document.getElementById("obTabs");
    if (!bar) return;
    // schlicht: Name und Zahl; nur bei zwei Postfächern desselben Anbieters steht die Adresse statt des Anbieters
    const dup = (l) => tabs.filter((x) => x.label === l).length > 1;
    bar.innerHTML = tabs.map((t) => `<button type="button" class="otab ${t.id === active ? "on" : ""}" draggable="true" data-id="${esc(t.id)}" aria-label="${esc(t.sub || t.label)}">
        <span class="ot-l">${esc(t.sub && dup(t.label) ? t.sub : t.label)}</span>${t.unread ? `<span class="ot-n" aria-label="${t.unread} ungelesen">${t.unread > 99 ? "99+" : t.unread}</span>` : ""}</button>`).join("");
    bar.querySelectorAll(".otab").forEach((b) => {
      b.onclick = () => go(b.dataset.id);
      b.ondragstart = (e) => { dragId = b.dataset.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragId); b.classList.add("drag"); };
      b.ondragend = () => { b.classList.remove("drag"); bar.querySelectorAll(".over").forEach((x) => x.classList.remove("over")); };
      b.ondragover = (e) => { if (dragId) { e.preventDefault(); b.classList.add("over"); } };
      b.ondragleave = () => b.classList.remove("over");
      b.ondrop = (e) => {
        e.preventDefault();
        const to = b.dataset.id;
        if (!dragId || dragId === to) return;
        const from = tabs.findIndex((t) => t.id === dragId), at = tabs.findIndex((t) => t.id === to);
        const [m] = tabs.splice(from, 1);
        tabs.splice(at, 0, m);
        dragId = null;
        draw();
        api("/api/inbox/tabs/order", { method: "POST", body: JSON.stringify({ order: tabs.map((t) => t.id) }) }).catch(() => {});
      };
    });
  }
  function go(id) {
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    if (t.kind === "linkedin") { if (page() !== "inbox") location.href = "/inbox.html"; return; }
    const acc = id.slice(5);
    if (page() === "email") { location.hash = "acc=" + encodeURIComponent(acc); active = id; draw(); }
    else location.href = "/mail.html#acc=" + encodeURIComponent(acc);
  }
  async function load() {
    try { tabs = await api("/api/inbox/tabs"); } catch { return; }
    if (!Array.isArray(tabs)) { tabs = []; return; }
    active = activeFromPage() ?? tabs.find((t) => t.kind === "mail")?.id ?? null;
    draw();
  }
  function mount() {
    const main = document.querySelector(".ob-main") ?? document.body;
    const bar = document.createElement("nav");
    bar.id = "obTabs"; bar.className = "otabs"; bar.setAttribute("aria-label", "Postfächer");
    const first = main.querySelector(".ob-top") ?? main.firstChild;
    main.insertBefore(bar, first);
    load();
    setInterval(() => { if (!document.hidden) load(); }, 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("hashchange", () => { active = activeFromPage() ?? active; draw(); });
  }
  // Zahlen nach Änderungen im Postfach auffrischen (höchstens alle 3 Sekunden)
  let reloadTimer2 = 0;
  const soon = () => { clearTimeout(reloadTimer); clearTimeout(reloadTimer2); reloadTimer = setTimeout(load, 3000); reloadTimer2 = setTimeout(load, 9000); }; // zweites Nachladen, falls der Abgleich im Postfach länger braucht
  window.OBTabs = { active(id) { active = id; draw(); }, reload: soon };
  const start = () => setTimeout(mount, 0);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
