// Macht die Handbuch-Bilder (docs/bilder) aus der Beispiel-App (siehe README). Aufruf: node docs/videos/aufnahme/bilder.mjs docs/bilder
import { chromium } from "playwright";
import { existsSync, writeFileSync } from "node:fs";
const out = process.argv[2] || "docs/bilder";
const B = process.env.BASE || "http://127.0.0.1:3555";
const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find(existsSync);
const br = await chromium.launch(exe ? { executablePath: exe } : {});
const post = (p, body) => fetch(B + p, { method: "POST", headers: { "content-type": "application/json", "x-outreach": "1" }, body: JSON.stringify(body) });
await post("/api/blocklist", { kind: "company", values: "Beispiel Holding" });
await post("/api/blocklist", { kind: "domain", values: "konkurrenz.de" });
await post("/api/blocklist", { kind: "keyword", values: "Praktikant" });
writeFileSync("/tmp/handbuch-import.csv", "Vorname;Nachname;Firma;Position;LinkedIn;E-Mail\nPetra;Lang;Lang GmbH;Leiterin Einkauf;https://www.linkedin.com/in/petra-lang;petra@lang.de\nOtto;Stein;Stein AG;Inhaber;;otto@stein.de\nKai;Ohne;Leer AG;Praktikant;;\n");
const pc = await br.newContext({ viewport: { width: 1280, height: 800 } });
await pc.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
const p = await pc.newPage();
const go = async (u, ms = 700) => { await p.goto(B + u, { waitUntil: "networkidle" }); await p.waitForTimeout(ms); };
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
await go("/"); await shot("uebersicht");
await go("/campaigns.html"); await shot("kampagnen");
await p.click("summary.btn"); await p.waitForTimeout(400); await shot("kampagnen-neu-menue");
await p.getByText("Alle Vorlagen oder eigene Sequenz").click(); await p.waitForTimeout(1200); await shot("kampagnen-vorlagen");
await go("/inbox.html"); await p.getByText("Anna Weber").first().click(); await p.waitForTimeout(900); await shot("inbox");
await p.click("#schedBtn"); await p.waitForTimeout(500);
await p.locator("textarea").first().fill("Hallo Anna, ich melde mich wie besprochen am Donnerstag. Passt 15 Uhr noch?");
await p.getByRole("button", { name: "Morgen 9 Uhr" }).click(); await p.waitForTimeout(400); await shot("spaeter-senden");
await go("/mail.html"); await shot("mail-jahr-monat");
await go("/contacts.html"); await p.getByRole("button", { name: "Importieren" }).click(); await p.setInputFiles("input[type=file]", "/tmp/handbuch-import.csv"); await p.waitForTimeout(900); await shot("import-zuordnen");
await go("/blocklist.html"); await p.getByRole("tab", { name: /Firmen/ }).click().catch(() => p.getByText(/^Firmen/).first().click()); await p.waitForTimeout(500); await shot("sperrliste");
await go("/reports.html"); await shot("berichte");
await go("/settings.html"); await shot("einstellungen");
for (const [id, n] of [["Kontaktpflege", "kontaktpflege"], ["Probleme", "probleme"], ["Sicherung", "datensicherung"]]) {
  await go("/settings.html"); await p.locator(`a:text-is("${id}"), button:text-is("${id}")`).first().click().catch(() => {}); await p.waitForTimeout(900); await shot(n);
}
await go("/help.html"); await shot("hilfe");
const ph = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const m = await ph.newPage(); await m.goto(B + "/m/", { waitUntil: "networkidle" }); await m.waitForTimeout(1500); await m.screenshot({ path: `${out}/handy-inbox.png` });
await br.close();
