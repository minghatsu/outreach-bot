import test from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import { existsSync } from "node:fs";
import path from "node:path";

// Die Erweiterung läuft gegen nachgebaute LinkedIn-Seiten: je Quelle ein Import, geprüft wird, was an den Bot geschickt würde.
const person = (slug: string, name: string, line: string) =>
  `<li style="height:90px;display:block"><a href="/in/${slug}/">${name}</a><div>${line}</div><div>Köln</div></li>`;
const lead = (id: string, name: string, line: string) =>
  `<li style="height:90px;display:block"><a href="/sales/lead/${id},NAME_SEARCH,abc">${name}</a><div>${line}</div></li>`;

const CASES: { name: string; url: string; body: string; source: string; urls: string[] }[] = [
  {
    name: "Reaktionen (Fenster über dem Beitrag)", url: "/feed/update/urn:li:activity:1/", source: "reactions",
    body: `<main><div style="height:900px">Beitrag</div></main><div role="dialog" style="position:fixed;top:0;left:0;width:400px;height:500px"><h2>Reaktionen</h2><ul>${person("anna-a", "Anna A", "Leiterin bei A GmbH")}${person("ben-b", "Ben B", "Gründer bei B AG")}</ul></div>`,
    urls: ["https://www.linkedin.com/in/anna-a/", "https://www.linkedin.com/in/ben-b/"],
  },
  {
    name: "Kommentare unter einem Beitrag", url: "/feed/update/urn:li:activity:2/", source: "comments",
    body: `<main><section>${["cara-c", "dirk-d"].map((s, i) => `<article class="comments-comment-entity" style="height:100px;display:block"><a href="/in/${s}/">${["Cara C", "Dirk D"][i]}</a><div>Einkauf bei C GmbH</div><p>Spannend!</p></article>`).join("")}</section></main>`,
    urls: ["https://www.linkedin.com/in/cara-c/", "https://www.linkedin.com/in/dirk-d/"],
  },
  {
    name: "Event-Teilnehmer", url: "/events/777/", source: "event",
    body: `<main><ul>${person("eva-e", "Eva E", "Marketing bei E GmbH")}${person("finn-f", "Finn F", "CEO bei F AG")}</ul></main>`,
    urls: ["https://www.linkedin.com/in/eva-e/", "https://www.linkedin.com/in/finn-f/"],
  },
  {
    name: "Gruppenmitglieder", url: "/groups/55/members/", source: "group",
    body: `<main><ul>${person("gina-g", "Gina G", "Beraterin")}${person("hans-h", "Hans H", "Vertrieb bei H GmbH")}</ul></main>`,
    urls: ["https://www.linkedin.com/in/gina-g/", "https://www.linkedin.com/in/hans-h/"],
  },
  {
    name: "Sales Navigator (Suche, Kennung aus der Adresse)", url: "/sales/search/people?query=x", source: "sales",
    body: `<div><ul>${lead("ACwAAAiJkLmNoPq", "Ida I", "Leiterin bei I GmbH")}${lead("ACwAAArStUvWxYz", "Jan J", "Gründer bei J AG")}</ul></div>`,
    urls: ["https://www.linkedin.com/in/ACwAAAiJkLmNoPq/", "https://www.linkedin.com/in/ACwAAArStUvWxYz/"],
  },
];

for (const auto of [false, true]) for (const c of auto ? [CASES[3]] : CASES) {
  test(`Import aus Quelle: ${c.name}${auto ? " (ohne Auswahl, mit Scrollen)" : ""}`, async (t) => {
    const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
    let br: Browser;
    try { br = await chromium.launch(exe ? { executablePath: exe } : {}); }
    catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return; }
    try {
      const p = await br.newPage({ viewport: { width: 1280, height: 900 } });
      const sent: any[] = [];
      await p.exposeFunction("__record", (m: any) => { sent.push(m); });
      await p.addInitScript(`
        window.__name = (f) => f; // tsx fügt diese Hilfsfunktion ein, das gebaute Programm nicht
        const o = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (i) { return o.call(this, { ...i, mode: "open" }); }; // nur im Test: Fenster der Erweiterung lesbar machen
        window.chrome = { runtime: { id: "x", sendMessage: (m, cb) => {
          window.__record(m);
          const data = m.type === "campaigns" ? { campaigns: [], lists: [] } : m.type === "lookup" ? { found: {}, byName: null }
            : m.type === "import" ? { created: m.body.profiles.length, updated: 0, duplicates: 0, enrolled: 0, skipped: 0, cards: [] } : { ok: true };
          cb({ ok: true, data });
        } } };
      `);
      await p.route("https://www.linkedin.com/**", (r) => r.fulfill({ contentType: "text/html", body: `<meta charset="utf-8"><title>LinkedIn</title><style>ul{list-style:none;margin:0;padding:0}</style>${c.body}` }));
      await p.goto(`https://www.linkedin.com${c.url}`);
      await p.addScriptTag({ path: path.resolve("extension/content.js") });
      await p.waitForSelector(".ob-check", { timeout: 8000 });
      // Einträge einzeln übernehmen: erst alle markieren, dann „übernehmen“ (oder ohne Auswahl: „importieren“)
      if (!auto) await p.evaluate(() => {
        const root = document.getElementById("outreach-bot-host")!.shadowRoot!;
        const all = [...root.querySelectorAll("button")].find((b) => /^Alle/.test(b.textContent || ""))!;
        all.click();
      });
      await p.evaluate(() => {
        const root = document.getElementById("outreach-bot-host")!.shadowRoot!;
        [...root.querySelectorAll("button")].find((b) => /übernehmen|importieren/.test(b.textContent || ""))!.click();
      });
      await p.waitForFunction(() => true);
      for (let i = 0; i < 40 && !sent.some((m) => m.type === "import"); i++) await new Promise((r) => setTimeout(r, 250));
      const imp = sent.find((m) => m.type === "import");
      assert.ok(imp, "Import wurde ausgelöst");
      assert.equal(imp.body.source, c.source);
      assert.deepEqual(imp.body.profiles.map((x: any) => x.url).sort(), c.urls.slice().sort());
      assert.ok(imp.body.profiles.every((x: any) => x.name && x.card), "Name und Kartentext sind dabei");
    } finally {
      await br.close();
    }
  });
}
