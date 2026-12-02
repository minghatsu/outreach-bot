// Abnahmelauf (Schritt 45): frische Datenbank, echter Server, Browser, nur Attrappen (nichts geht nach außen).
// Aufruf: npx tsx scripts/abnahmelauf.ts [Bilderordner]
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Browser, type Page } from "playwright";

const OUT = path.resolve(process.argv[2] ?? "abnahmelauf-bilder");
mkdirSync(OUT, { recursive: true });
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), "abnahme-"));
const results: { punkt: string; ok: boolean; detail?: string }[] = [];
const check = (punkt: string, ok: boolean, detail = "") => { results.push({ punkt, ok, detail: ok ? undefined : detail }); console.log(`${ok ? "OK  " : "FEHLER"} ${punkt}${ok ? "" : " – " + detail}`); };
const H = { "content-type": "application/json", "x-outreach": "1" };
const api = async (p: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j };
};
let server: ChildProcess | undefined;
const start = async () => {
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), MAIL_USER: "", MAIL_PASSWORD: "" }, stdio: "ignore" });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + "/api/status")).ok) return; } catch { /* warten */ } await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("Server startet nicht");
};
const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));

const MODES = [["pc-hell", 1440, 900, "light"], ["pc-dunkel", 1440, 900, "dark"], ["handy-hell", 390, 844, "light"], ["handy-dunkel", 390, 844, "dark"]] as const;
const PAGES: [string, string][] = [["uebersicht", ""], ["start", "start.html"], ["hilfe", "help.html"], ["kontakte", "contacts.html"], ["kampagnen", "campaigns.html"], ["neue-kampagne", "campaigns.html#neu"], ["warteschlange", "queue.html"], ["inbox", "inbox.html"], ["mail", "mail.html"], ["berichte", "reports.html"], ["sperrliste", "blocklist.html"], ["termine", "calendar.html"], ["einstellungen", "settings.html"], ["team", "team.html"], ["handy-app", "m/"]];

(async () => {
  const br: Browser = await chromium.launch(exe ? { executablePath: exe } : {});
  await start();
  // 1 Erststart
  const st = await api("/api/status");
  check("Erststart: Server antwortet, Datenbank leer", st.status === 200 && (st.j.contacts ?? 0) === 0, JSON.stringify(st.j).slice(0, 200));
  await api("/api/pause", {});

  // 2 Import (CSV mit Umlauten, Dubletten, kaputter Zeile)
  const csv = "first_name,last_name,company,position,linkedin_url,email\n" +
    "Anna,Weber,Nordlicht,Chefin,https://www.linkedin.com/in/anna-weber,anna@nordlicht.de\n" +
    "Jonas,Keller,Keller GmbH,Inhaber,https://www.linkedin.com/in/jonas-keller,jonas@keller.de\n" +
    "Mühe,Öztürk,Müller & Söhne,Leiter Vertrieb,https://www.linkedin.com/in/oeztuerk,oeztuerk@mueller.de\n" +
    "Anna,Weber,Nordlicht,Chefin,https://www.linkedin.com/in/anna-weber,anna@nordlicht.de\n" +
    "Lena,Roth,Roth AG,CEO,,lena@roth.de\n,,,,,\n" +
    "Tim,Braun,Braun KG,Head of Sales,https://www.linkedin.com/in/tim-braun,\n";
  const imp = await fetch(BASE + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-outreach": "1" }, body: csv });
  const impj: any = await imp.json().catch(() => ({}));
  const ct = (await api("/api/contacts")).j;
  const list = Array.isArray(ct) ? ct : ct.contacts ?? ct.items ?? [];
  check("Import: 5 Kontakte, Dublette erkannt, leere Zeile ignoriert", list.length === 5, `Importantwort ${JSON.stringify(impj).slice(0, 200)}; Liste ${list.length}`);
  const ids: number[] = list.map((c: any) => c.id);

  // 3 Kampagne
  const c = await api("/api/campaigns", { name: "Abnahme-Kampagne", steps: [{ type: "visit" }, { type: "invite", note: "Hallo {{firstName}}" }, { type: "wait", days: 2 }, { type: "message", text: "Hi {{firstName}}" }] });
  check("Kampagne anlegen", c.status === 200 && !!c.j.id, JSON.stringify(c.j));
  const en = await api(`/api/campaigns/${c.j.id}/enroll`, { contactIds: ids.slice(0, 3) });
  check("Kontakte in Kampagne eintragen", en.status === 200, JSON.stringify(en.j));
  const ca = await api("/api/campaigns");
  check("Kampagnenliste zeigt Kampagne", JSON.stringify(ca.j).includes("Abnahme-Kampagne"), JSON.stringify(ca.j).slice(0, 200));

  // 4 Inbox (Attrappe): LinkedIn- und Mail-Unterhaltung direkt in die Datenbank
  const raw = new DatabaseSync(path.join(dir, "outreach.db")); raw.exec("PRAGMA busy_timeout = 5000");
  raw.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, thread_url, last_at, last_snippet, last_direction, unread) VALUES ('linkedin','li:a1',?,'Anna Weber','https://www.linkedin.com/messaging/thread/a1/',datetime('now','-1 hour'),'Gern, erzähl mir mehr.','in',1)").run(ids[0]);
  raw.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, body, at) VALUES (1,'m1','in','Anna Weber','Gern, erzähl mir mehr.',datetime('now','-1 hour'))").run();
  raw.close();
  const cv = await api("/api/inbox/conversations");
  check("Inbox: Unterhaltung erscheint", JSON.stringify(cv.j).includes("Anna Weber"), JSON.stringify(cv.j).slice(0, 200));
  const one = await api("/api/inbox/conversations/1");
  check("Inbox: Verlauf öffnet", one.status === 200 && JSON.stringify(one.j).includes("erzähl mir mehr"), JSON.stringify(one.j).slice(0, 200));
  const rd = await api("/api/inbox/conversations/1/read", {});
  check("Inbox: als gelesen markieren", rd.status === 200, JSON.stringify(rd.j));
  const sc = await api("/api/inbox/conversations/1/schedule", { text: "Danke, Termin?", at: new Date(Date.now() + 36e5).toISOString() });
  check("Inbox: Antwort zeitversetzt planen", sc.status === 200, JSON.stringify(sc.j));
  const sl = await api("/api/inbox/scheduled");
  check("Inbox: geplante Antwort sichtbar", JSON.stringify(sl.j).includes("Termin"), JSON.stringify(sl.j).slice(0, 200));

  // 5 Notizen
  const nn = await api(`/api/contacts/${ids[0]}/notes`, { body: "Interessiert an Paket B, Rückruf Dienstag" });
  check("Notiz anlegen", nn.status === 200, JSON.stringify(nn.j));
  const ns = await api("/api/notes/search?q=Rückruf");
  check("Notiz-Suche findet Umlaut-Wort", JSON.stringify(ns.j).includes("Paket B"), JSON.stringify(ns.j).slice(0, 200));

  // 6 Vorlagen
  const tp = await api("/api/templates", { name: "Erstkontakt", subject: "Kurze Frage", body: "Hallo {{firstName}},\nkurze Frage." });
  check("Vorlage anlegen", tp.status === 200, JSON.stringify(tp.j));
  const tp2 = await api("/api/templates", { name: "Erstkontakt", subject: "x", body: "y" });
  check("Doppelter Vorlagenname wird abgelehnt", tp2.status === 400, JSON.stringify(tp2.j));

  // 7 Sperrliste
  const bl = await api("/api/blocklist", { kind: "company", values: "Müller & Söhne" });
  check("Sperrliste: Firma sperren", bl.status === 200, JSON.stringify(bl.j));
  const bl2 = await api("/api/blocklist");
  check("Sperrliste: sperrt „Mühe Öztürk“ (Müller & Söhne)", (bl2.j.contactsBlocked ?? 0) >= 1, JSON.stringify(bl2.j).slice(0, 300));

  // 8 Berichte
  const today = new Date().toISOString().slice(0, 10);
  const wk = await api("/api/reports/weeks");
  check("Berichte: Wochenliste", wk.status === 200, JSON.stringify(wk.j).slice(0, 200));
  const pdf = await fetch(BASE + `/api/reports/export.pdf?from=${today}&to=${today}`, { headers: H });
  const pb = Buffer.from(await pdf.arrayBuffer());
  check("Bericht als PDF", pdf.status === 200 && pb.subarray(0, 4).toString() === "%PDF", `Status ${pdf.status}`);
  const csvr = await fetch(BASE + `/api/reports/export.csv?from=${today}&to=${today}`, { headers: H });
  check("Bericht als CSV", csvr.status === 200, `Status ${csvr.status}`);

  // 9 Team und zweites Konto
  const acc = await api("/api/team/accounts", { name: "Zweitkonto" });
  check("Zweites LinkedIn-Konto anlegen", acc.status === 200, JSON.stringify(acc.j));
  const usr = await api("/api/team/users", { name: "Mia", role: "member", password: "Abnahme-Passwort-123", accounts: [acc.j.id] });
  check("Mitarbeiter anlegen", usr.status === 200, JSON.stringify(usr.j));
  const own = await fetch(`${BASE}/api/contacts`, { headers: { ...H, "x-account": String(acc.j.id) } }).then((r) => r.json()) as any;
  check("Zweites Konto startet leer (Trennung)", (Array.isArray(own) ? own : own.contacts ?? own.items ?? []).length === 0, JSON.stringify(own).slice(0, 200));

  // 10 Backup
  const bk = await api("/api/backup/run", {});
  check("Sicherung erstellen", bk.status === 200, JSON.stringify(bk.j).slice(0, 300));
  const bs = await api("/api/backup/status");
  check("Sicherungsliste zeigt Sicherung", bs.status === 200 && JSON.stringify(bs.j).length > 50, JSON.stringify(bs.j).slice(0, 300));
  writeFileSync(path.join(OUT, "backup-status.json"), JSON.stringify(bs.j, null, 2));

  // 11 Screenshots + Konsolenfehler, PC/Handy, hell/dunkel
  for (const [name, w, h, scheme] of MODES) {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, colorScheme: scheme, deviceScaleFactor: 1 });
    if (w >= 500) await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p: Page = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    for (const [label, url] of PAGES) {
      if (name.startsWith("pc") && url.startsWith("m/")) continue;
      errs.length = 0;
      await p.goto(`${BASE}/${url}`, { waitUntil: "networkidle" }).catch((e) => errs.push(String(e)));
      await p.waitForTimeout(300);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await p.screenshot({ path: path.join(OUT, `${name}-${label}.png`) });
      check(`Seite ${label} (${name}): keine Fehler, kein seitliches Scrollen`, errs.length === 0 && over <= 1, `${errs.join(" | ").slice(0, 200)} Überlauf ${over}px`);
    }
    await ctx.close();
  }

  // 12 Wiederherstellung: Kontakt löschen, Sicherung zurückspielen, Server neu starten, Daten wieder da
  const bname = (bs.j.backups ?? [])[0]?.name as string;
  await api(`/api/contacts/${ids[4]}`, undefined, "DELETE");
  const after = (await api("/api/contacts")).j; const nAfter = (Array.isArray(after) ? after : after.contacts ?? after.items ?? []).length;
  check("Vor Wiederherstellung: ein Kontakt gelöscht", nAfter === 4, `Anzahl ${nAfter}`);
  const rs = await api("/api/backup/restore", { target: "lokal", name: bname });
  check("Wiederherstellung angenommen", rs.status === 200, JSON.stringify(rs.j));
  await new Promise((r) => setTimeout(r, 2500));
  server?.kill(); await new Promise((r) => setTimeout(r, 500));
  await start();
  const back = (await api("/api/contacts")).j; const nBack = (Array.isArray(back) ? back : back.contacts ?? back.items ?? []).length;
  check("Nach Wiederherstellung: alle 5 Kontakte zurück", nBack === 5, `Anzahl ${nBack}`);
  const nt = await api(`/api/contacts/${ids[0]}/notes`);
  check("Nach Wiederherstellung: Notiz noch da", JSON.stringify(nt.j).includes("Paket B"), JSON.stringify(nt.j).slice(0, 200));
  const ac2 = await api("/api/team/accounts");
  check("Nach Wiederherstellung: Zweitkonto noch da", JSON.stringify(ac2.j).includes("Zweitkonto"), JSON.stringify(ac2.j).slice(0, 200));
  writeFileSync(path.join(OUT, "ergebnis.json"), JSON.stringify(results, null, 2));
  const fail = results.filter((r) => !r.ok);
  console.log(`\n${results.length - fail.length} von ${results.length} Punkten ok, ${fail.length} Abweichungen`);
  await br.close(); server?.kill(); rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); server?.kill(); process.exit(1); });
