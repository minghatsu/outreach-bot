// Ladezeit-Messung (Schritt 56): frische Datenbank mit großen Beständen, echter Server, Browser.
// Gemessen wird, wann eine Seite "bedienbar" ist (erste echte Zeile/Karte sichtbar, Platzhalter weg),
// auf PC (ohne Bremse) und Handy (390 px, 4-fach gebremster Prozessor, 4G-Netz über Tailscale).
//
//   npx tsx scripts/ladezeit.ts [Ausgabedatei.json]      Messen und Tabelle anzeigen
//   LADEZEIT_KONTAKTE=20000 LADEZEIT_UNTERHALTUNGEN=3000 (Größe der Testdaten)
//
// Wird auch von src/ladezeit.test.ts benutzt (Grenzwerte).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Browser } from "playwright";

export type Messung = { seite: string; profil: string; bedienbarMs: number; ladeMs: number; blockiertMs: number; kb: number; knoten: number; langsamsteAnfrage: string };
export type Ergebnis = { kontakte: number; unterhaltungen: number; messungen: Messung[]; api: { pfad: string; ms: number; kb: number }[] };

// Auf dem Handy leitet jede Seite auf die Handy-App um, deshalb gibt es dort nur diese eine Seite
const SEITEN: { name: string; url: string; bereit: string; profil: "PC" | "Handy" }[] = [
  { name: "Start", profil: "PC", url: "/", bereit: "!!document.querySelector('#kpis .kpi:not(:has(.skel))') && !document.querySelector('#campTable .skel')" },
  { name: "Kontakte", profil: "PC", url: "/contacts.html", bereit: "!!document.querySelector('#rows tr[data-open]')" },
  { name: "Kalender", profil: "PC", url: "/calendar.html", bereit: "!!document.querySelector('#view > *') && !!document.querySelector('#title')?.textContent" },
  { name: "Neue Kampagne", profil: "PC", url: "/campaigns.html#neu", bereit: "!!document.querySelector('#steps > *') && !!document.querySelector('#preview > *')" },
  { name: "Inbox", profil: "PC", url: "/inbox.html", bereit: "!!document.querySelector('#list button[data-id]')" },
  { name: "Handy-App", profil: "Handy", url: "/m/", bereit: "!!document.querySelector('#convs li')" },
];
const PROFILE = [
  { name: "PC", viewport: { width: 1440, height: 900 }, cpu: 1, down: 0, rtt: 0 },
  // Handy über Tailscale: etwa 4G (10 MB/s ≈ 10 Mbit/s hier als 1,25 MB/s), 60 ms Laufzeit, schwacher Prozessor
  { name: "Handy", viewport: { width: 390, height: 844 }, cpu: 4, down: 1_250_000, rtt: 60 },
] as const;

export async function messen(opts: { kontakte?: number; unterhaltungen?: number; wiederholungen?: number } = {}): Promise<Ergebnis> {
  const kontakte = opts.kontakte ?? Number(process.env.LADEZEIT_KONTAKTE ?? 20000);
  const unterhaltungen = opts.unterhaltungen ?? Number(process.env.LADEZEIT_UNTERHALTUNGEN ?? 3000);
  const wiederholungen = opts.wiederholungen ?? Number(process.env.LADEZEIT_WIEDERHOLUNGEN ?? 3);
  const PORT = 4100 + Math.floor(Math.random() * 300);
  const BASE = `http://127.0.0.1:${PORT}`;
  const dir = mkdtempSync(path.join(tmpdir(), "ladezeit-"));
  let server: ChildProcess | undefined;
  let br: Browser | undefined;
  try {
    server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), MAIL_USER: "", MAIL_PASSWORD: "" }, stdio: "ignore" });
    for (let i = 0; i < 150; i++) { try { if ((await fetch(BASE + "/api/status")).ok) break; } catch { /* warten */ } await new Promise((r) => setTimeout(r, 200)); }
    await fetch(BASE + "/api/pause", { method: "POST", headers: { "content-type": "application/json", "x-outreach": "1" }, body: "{}" });

    // Testdaten direkt in die Datenbank (Server hat die Tabellen angelegt)
    const raw = new DatabaseSync(path.join(dir, "outreach.db"));
    raw.exec("PRAGMA busy_timeout = 10000");
    const firmen = ["Nordlicht", "Keller GmbH", "Lindt & Söhne", "Roth AG", "Braun KG", "Müller & Söhne", "Weber Consulting", "Bergmann Logistik"];
    const jobs = ["Geschäftsführerin", "Inhaber", "Leiterin Einkauf", "Head of Sales", "CEO", "Marketingleiter", "Teamleiterin Vertrieb"];
    raw.exec("BEGIN");
    const ik = raw.prepare("INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, email, created_at) VALUES (?,?,?,?,?,?, datetime('now', ?))");
    for (let i = 0; i < kontakte; i++) ik.run(`Vorname${i}`, `Nachname${i}`, firmen[i % firmen.length], jobs[i % jobs.length], `https://www.linkedin.com/in/person-${i}`, `person${i}@firma${i % 500}.example`, `-${i % 900} minutes`);
    const ic = raw.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, thread_url, subject, last_at, last_snippet, last_direction, unread) VALUES (?,?,?,?,?,?,datetime('now', ?),?,?,?)");
    const im = raw.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, body, at) VALUES (?,?,?,?,?,datetime('now', ?))");
    for (let i = 0; i < unterhaltungen; i++) {
      const kanal = i % 3 === 0 ? "email" : "linkedin";
      ic.run(kanal, `${kanal}:t${i}`, (i % kontakte) + 1, `Vorname${i} Nachname${i}`, kanal === "linkedin" ? `https://www.linkedin.com/messaging/thread/t${i}/` : null, kanal === "email" ? `Betreff ${i}` : "", `-${i * 7} minutes`, `Danke für die Nachricht, gerne melde ich mich nächste Woche zu Punkt ${i}.`, i % 2 ? "in" : "out", i % 5 === 0 ? 1 : 0);
      for (let k = 0; k < 3; k++) im.run(i + 1, `m${i}-${k}`, k % 2 ? "out" : "in", `Vorname${i} Nachname${i}`, `Nachricht ${k} der Unterhaltung ${i}. Lorem ipsum dolor sit amet, consetetur sadipscing elitr.`, `-${i * 7 + k} minutes`);
    }
    raw.exec("COMMIT");
    raw.close();

    const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
    br = await chromium.launch(exe ? { executablePath: exe } : {});
    const messungen: Messung[] = [];
    for (const profil of PROFILE) {
      for (const seite of SEITEN.filter((x) => x.profil === profil.name)) {
        const runs: Messung[] = [];
        for (let w = 0; w < wiederholungen + 1; w++) { // erster Durchlauf = Aufwärmen (Server, Platte), zählt nicht
          const ctx = await br.newContext({ viewport: profil.viewport, isMobile: profil.name === "Handy", hasTouch: profil.name === "Handy", serviceWorkers: "block" });
          const page = await ctx.newPage();
          await page.addInitScript(() => {
            (window as any).__tbt = 0;
            try { new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true }); } catch { /* ältere Browser */ }
          });
          const cdp = await ctx.newCDPSession(page);
          if (profil.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profil.cpu });
          if (profil.down) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: profil.rtt, downloadThroughput: profil.down, uploadThroughput: profil.down / 4 });
          let bytes = 0; const offen: Promise<void>[] = []; const anfragen: { u: string; ms: number }[] = [];
          const start = new Map<string, number>();
          page.on("request", (r) => start.set(r.url(), Date.now()));
          page.on("response", (r) => { offen.push((async () => { const t = Date.now() - (start.get(r.url()) ?? Date.now()); anfragen.push({ u: new URL(r.url()).pathname + new URL(r.url()).search.slice(0, 30), ms: t }); try { const h = r.headers(); bytes += Number(h["content-length"] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length; } catch { /* egal */ } })()); });
          const t0 = Date.now();
          await page.goto(BASE + seite.url, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(seite.bereit, undefined, { timeout: 30000, polling: 20 }).catch(async (e) => { throw new Error(`${seite.name}/${profil.name} nicht bedienbar: ${page.url()} ${(await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => ""))}`); });
          const bedienbar = Date.now() - t0;
          await page.waitForLoadState("load").catch(() => {});
          const lade = Date.now() - t0;
          await page.waitForTimeout(300);
          await Promise.all(offen);
          const [tbt, knoten] = await page.evaluate(() => [Math.round((window as any).__tbt ?? 0), document.getElementsByTagName("*").length]);
          const langsam = anfragen.sort((a, b) => b.ms - a.ms)[0];
          runs.push({ seite: seite.name, profil: profil.name, bedienbarMs: bedienbar, ladeMs: lade, blockiertMs: tbt, kb: Math.round(bytes / 1024), knoten, langsamsteAnfrage: langsam ? `${langsam.u} ${langsam.ms} ms` : "" });
          await ctx.close();
        }
        runs.shift();
        runs.sort((a, b) => a.bedienbarMs - b.bedienbarMs);
        messungen.push(runs[Math.floor(runs.length / 2)]); // Mittelwert (Median)
      }
    }

    // Schnittstellen einzeln, ohne Browser
    const H = { "x-outreach": "1", "accept-encoding": "gzip" };
    const api: Ergebnis["api"] = [];
    for (const p of ["/api/contacts", "/api/inbox/conversations?limit=200", "/api/inbox/conversations?limit=80", "/api/status", "/api/campaigns", "/api/m/overview", "/api/inbox/tabs", "/api/inbox/status"]) {
      const zeiten: number[] = []; let kb = 0;
      for (let i = 0; i < 3; i++) { const t = performance.now(); const r = await fetch(BASE + p, { headers: H }); const b = await r.arrayBuffer(); zeiten.push(performance.now() - t); kb = Math.round(b.byteLength / 1024); }
      zeiten.sort((a, b) => a - b);
      api.push({ pfad: p, ms: Math.round(zeiten[1]), kb });
    }
    return { kontakte, unterhaltungen, messungen, api };
  } finally {
    server?.kill();
    await br?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith("ladezeit.ts")) {
  const e = await messen();
  console.log(`\nTestdaten: ${e.kontakte} Kontakte, ${e.unterhaltungen} Unterhaltungen\n`);
  console.log("Seite        Profil  bedienbar  geladen  blockiert  KB     Elemente  langsamste Anfrage");
  for (const m of e.messungen) console.log(`${m.seite.padEnd(12)} ${m.profil.padEnd(7)} ${String(m.bedienbarMs).padStart(7)} ms ${String(m.ladeMs).padStart(6)} ms ${String(m.blockiertMs).padStart(6)} ms ${String(m.kb).padStart(6)} ${String(m.knoten).padStart(8)}  ${m.langsamsteAnfrage}`);
  console.log("\nSchnittstelle                              Zeit     Größe (entpackt)");
  for (const a of e.api) console.log(`${a.pfad.padEnd(40)} ${String(a.ms).padStart(5)} ms ${String(a.kb).padStart(6)} KB`);
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(e, null, 2));
}
