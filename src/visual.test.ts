// Bild-Vergleichstests (Schritt 49): Die Hauptseiten werden auf PC- und Handy-Größe, hell und dunkel fotografiert
// und mit den Referenzbildern in src/visual/ verglichen. Weicht ein Bild sichtbar ab, scheitert der Test und legt
// Vorher/Nachher/Unterschied unter <Temp>/outreach-bildvergleich ab, damit Design-Rückschritte sofort auffallen.
//
//   npm run test:bild                   Vergleichen
//   npm run bild-referenz               Referenzbilder bewusst neu erzeugen (nach gewollter Design-Änderung)
//
// Vergleich ohne Zusatzpaket: Chromium selbst legt beide PNG-Bilder übereinander (Canvas).
// Referenzbilder gelten nur für die Plattform, auf der sie erzeugt wurden (Schrift-Glättung); sonst wird übersprungen.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Browser, type Page } from "playwright";

const UPDATE = process.env.BILD_REFERENZ === "1";
const REF_DIR = path.join(import.meta.dirname, "visual");
const OUT_DIR = path.join(tmpdir(), "outreach-bildvergleich");
const PLATFORM = `${process.platform}`;
// Erlaubt: einzelne Bildpunkte, die sich um höchstens 24 (von 255) je Farbkanal unterscheiden, und 0,15 % abweichende Punkte.
const CHANNEL_TOLERANCE = 24;
const MAX_DIFF_RATIO = 0.0015;

const PORT = 3800 + Math.floor(Math.random() * 150);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), "outreach-visual-"));
let server: ChildProcess | undefined;
let br: Browser | undefined;
let reason = "";

const j = async (p: string, body?: unknown, method = "POST") =>
  (await fetch(BASE + p, { method, headers: { "content-type": "application/json", "x-outreach": "1" }, body: body === undefined ? undefined : JSON.stringify(body) })).json();

const FIXED_DB = "2026-01-15 10:00:00";
const FIXED_NOW = new Date("2026-01-15T12:00:00+01:00");

before(async () => {
  const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { reason = "Kein Browser installiert (z. B. in der Prüfung auf GitHub)"; return; }
  if (!UPDATE) {
    let info: { platform?: string; browser?: string } = {};
    try { info = JSON.parse(readFileSync(path.join(REF_DIR, "info.json"), "utf8")); } catch { /* noch keine Referenz */ }
    if (info.platform !== PLATFORM) { reason = `Referenzbilder sind für „${info.platform ?? "keine"}“ erzeugt, hier läuft „${PLATFORM}“`; await br.close(); br = undefined; return; }
    // Andere Browser-Hauptversion = andere Schrift-Glättung und Abstände: sauber überspringen statt rot werden
    const major = br.version().split(".")[0];
    if (info.browser && info.browser !== major) { reason = `Referenzbilder sind mit Chromium ${info.browser} erzeugt, hier läuft ${major}`; await br.close(); br = undefined; return; }
  }
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), MAIL_USER: "", MAIL_PASSWORD: "" }, stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/status")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  await j("/api/pause");
  await fetch(BASE + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-outreach": "1" },
    body: "first_name,last_name,company,position,linkedin_url,email\nAnna,Weber,Nordlicht,Chefin,https://www.linkedin.com/in/anna-weber,anna@nordlicht.de\nJonas,Keller,Keller GmbH,Inhaber,https://www.linkedin.com/in/jonas-keller,jonas@keller.de\nMara,Lindt,Lindt & Söhne,Leiterin Einkauf,https://www.linkedin.com/in/mara-lindt,mara@lindt.example\n" });
  const c = await j("/api/campaigns", { name: "Testkampagne", steps: [{ type: "visit" }, { type: "invite", note: "Hallo {{firstName}}" }, { type: "wait", days: 2 }, { type: "message", text: "Hi {{firstName}}" }] });
  await j(`/api/campaigns/${c.id}/enroll`, { contactIds: [1, 2] });
  const raw = new DatabaseSync(path.join(dir, "outreach.db"));
  raw.exec("PRAGMA busy_timeout = 5000");
  raw.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, thread_url, last_at, last_snippet, last_direction, unread) VALUES ('linkedin', 'li:v1', 1, 'Anna Weber', 'https://www.linkedin.com/messaging/thread/v1/', ?, 'Gern, erzähl mir mehr.', 'in', 1)").run(FIXED_DB);
  raw.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, body, at) VALUES (1, 'v-m1', 'in', 'Anna Weber', 'Gern, erzähl mir mehr.', ?)").run(FIXED_DB);
  // Alle Zeitstempel auf einen festen Wert, damit „vor 2 Stunden“ und Datumsangaben immer gleich aussehen
  const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  for (const { name } of tables) {
    const cols = (raw.prepare(`PRAGMA table_info("${name}")`).all() as { name: string; type: string }[])
      .filter((x) => /TEXT/i.test(x.type) && /(^|_)(at|date|time)$|^(created|updated|sent|due|last)_/i.test(x.name));
    for (const col of cols) { try { raw.exec(`UPDATE "${name}" SET "${col.name}" = '${FIXED_DB}' WHERE "${col.name}" IS NOT NULL AND "${col.name}" GLOB '[0-9][0-9][0-9][0-9]-*'`); } catch { /* Spalte mit Einschränkung: auslassen */ } }
  }
  raw.close();
});
after(() => {
  server?.kill();
  void br?.close();
  rmSync(dir, { recursive: true, force: true });
});

const SEITEN: [string, string][] = [
  ["uebersicht", ""], ["kontakte", "contacts.html"], ["kampagnen", "campaigns.html"], ["kampagne-detail", "campaigns.html#k1"],
  ["neue-kampagne", "campaigns.html#neu"], ["inbox", "inbox.html"], ["termine", "calendar.html"], ["berichte", "reports.html"],
  ["einstellungen", "settings.html"], ["hilfe", "help.html"],
];
const GROESSEN = [["pc", 1440, 900], ["handy", 390, 844]] as const;
const DESIGNS = ["hell", "dunkel"] as const;

/** Legt zwei PNG-Bilder im Browser übereinander; liefert Anteil abweichender Punkte und das Unterschiedsbild. */
async function vergleiche(helper: Page, a: Buffer, b: Buffer) {
  // Als Text übergeben: tsx fügt sonst Hilfsfunktionen ein, die im Browser fehlen
  const code = `(async ({ a64, b64, tol }) => {
    const load = (s) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = "data:image/png;base64," + s; });
    const [ia, ib] = await Promise.all([load(a64), load(b64)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { ratio: 1, size: ia.width + "×" + ia.height + " statt " + ib.width + "×" + ib.height, diff: "" };
    const w = ia.width, h = ia.height;
    const px = (img) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
    const da = px(ia), db = px(ib);
    const out = new ImageData(w, h);
    let bad = 0;
    for (let i = 0; i < da.data.length; i += 4) {
      const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
      if (d > tol) { bad++; out.data.set([255, 0, 80, 255], i); }
      else { const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 3 * 0.35 + 165; out.data.set([g, g, g, 255], i); }
    }
    const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").putImageData(out, 0, 0);
    return { ratio: bad / (w * h), size: "", diff: c.toDataURL("image/png").split(",")[1] };
  })`;
  return helper.evaluate(`${code}(${JSON.stringify({ a64: a.toString("base64"), b64: b.toString("base64"), tol: CHANNEL_TOLERANCE })})`) as Promise<{ ratio: number; size: string; diff: string }>;
}

async function foto(name: string, w: number, h: number, design: string, url: string, handyApp: boolean): Promise<Buffer> {
  const ctx = await br!.newContext({ viewport: { width: w, height: h }, isMobile: name === "handy", hasTouch: name === "handy", locale: "de-DE", timezoneId: "Europe/Berlin",
    reducedMotion: "reduce", colorScheme: design === "dunkel" ? "dark" : "light", deviceScaleFactor: 1 });
  await ctx.addInitScript(`try{localStorage.setItem('ob-theme','${design === "dunkel" ? "dark" : "light"}');${handyApp ? "" : "localStorage.setItem('ob-desktop','1');"}localStorage.setItem('ob-tour-done','1')}catch(e){}`);
  const p = await ctx.newPage();
  // Der Server nennt den nächsten Abruf mit echter Uhrzeit: im Bild auf einen festen Wert setzen
  await p.route("**/api/inbox/status", async (route) => {
    const res = await route.fetch();
    const body = await res.json() as { sync?: Record<string, { nextRun?: string | null }> };
    for (const k of Object.values(body.sync ?? {})) if (k && k.nextRun) k.nextRun = "2026-01-15T11:00:00.000Z";
    await route.fulfill({ response: res, json: body });
  });
  await p.clock.install({ time: FIXED_NOW });
  await p.clock.setFixedTime(FIXED_NOW);
  await p.goto(`${BASE}/${url}`, { waitUntil: "networkidle" });
  await p.evaluate("document.fonts.ready.then(() => 1)");
  await p.waitForTimeout(500);
  // Blinkende Schreibmarke und Animationen stilllegen
  await p.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
  await p.waitForTimeout(100);
  const png = await p.screenshot({ type: "png", animations: "disabled", caret: "hide" });
  await ctx.close();
  return png;
}

if (UPDATE) {
  test("Referenzbilder neu erzeugen", async (t) => {
    if (!br) return t.skip(reason);
    rmSync(REF_DIR, { recursive: true, force: true });
    mkdirSync(REF_DIR, { recursive: true });
    writeFileSync(path.join(REF_DIR, "info.json"), JSON.stringify({ platform: PLATFORM, browser: br!.version().split(".")[0], hinweis: "Mit npm run bild-referenz erzeugt; nur nach gewollter Design-Änderung neu erzeugen." }, null, 1) + "\n");
    for (const [gname, w, h] of GROESSEN) for (const design of DESIGNS) for (const [seite, url] of SEITEN)
      writeFileSync(path.join(REF_DIR, `${gname}-${design}-${seite}.png`), await foto(gname, w, h, design, url, false));
    for (const design of DESIGNS) writeFileSync(path.join(REF_DIR, `handy-app-${design}.png`), await foto("handy", 390, 844, design, "m/", true));
  });
} else {
  for (const [gname, w, h] of GROESSEN) for (const design of DESIGNS) {
    test(`Bildvergleich: ${gname} ${design}`, async (t) => {
      if (!br) return t.skip(reason);
      const helper = await (await br.newContext()).newPage();
      const faelle: [string, string, boolean][] = SEITEN.map(([s, u]) => [`${gname}-${design}-${s}`, u, false]);
      if (gname === "handy") faelle.push([`handy-app-${design}`, "m/", true]);
      const fehler: string[] = [];
      for (const [datei, url, app] of faelle) {
        const ref = path.join(REF_DIR, `${datei}.png`);
        if (!existsSync(ref)) { fehler.push(`${datei}: Referenzbild fehlt (npm run bild-referenz)`); continue; }
        const neu = await foto(gname, w, h, design, url, app);
        const r = await vergleiche(helper, readFileSync(ref), neu);
        if (r.ratio > MAX_DIFF_RATIO) {
          mkdirSync(OUT_DIR, { recursive: true });
          writeFileSync(path.join(OUT_DIR, `${datei}-nachher.png`), neu);
          writeFileSync(path.join(OUT_DIR, `${datei}-vorher.png`), readFileSync(ref));
          if (r.diff) writeFileSync(path.join(OUT_DIR, `${datei}-unterschied.png`), Buffer.from(r.diff, "base64"));
          fehler.push(`${datei}: ${r.size ? "Bildgröße " + r.size : (r.ratio * 100).toFixed(2) + " % der Bildpunkte weichen ab"}`);
        }
      }
      await helper.context().close();
      assert.deepEqual(fehler, [], `Design weicht von den Referenzbildern ab. Bilder zum Ansehen: ${OUT_DIR}`);
    });
  }
  test("Referenzbilder sind vollständig", (t) => {
    if (!existsSync(path.join(REF_DIR, "info.json"))) return t.skip("noch keine Referenzbilder");
    const erwartet = GROESSEN.length * DESIGNS.length * SEITEN.length + DESIGNS.length;
    assert.equal(readdirSync(REF_DIR).filter((f) => f.endsWith(".png")).length, erwartet);
  });
}
