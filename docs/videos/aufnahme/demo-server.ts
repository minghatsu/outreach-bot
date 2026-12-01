// Startet den echten Bot mit erfundenen Beispieldaten (keine LinkedIn-Verbindung, Planer pausiert,
// Postfach ist eine Attrappe). Dient nur dazu, Bildschirmaufnahmen für die Erklärvideos zu machen.
// Aufruf: DEMO_DIR=/tmp/demo PORT=3555 node --import tsx docs/videos/aufnahme/demo-server.ts
import { mkdirSync } from "node:fs";
process.env.DATA_DIR ||= process.env.DEMO_DIR || "/tmp/outreach-demo";
mkdirSync(process.env.DATA_DIR, { recursive: true });
process.env.MAIL_USER = "";
process.env.MAIL_PASSWORD = "";

const { db } = await import("../../../src/db.ts");
const { saveStoredAccounts } = await import("../../../src/email/accounts.ts");
const im = await import("../../../src/mailclient/imap.ts");
const { FakeBox, fakeFactory } = await import("../../../src/mailclient/fake-imap.ts");
const { createConversation, addMessage, setReaction, messageIdByExternal } = await import("../../../src/inbox/store.ts");

// Postfach (Attrappe)
saveStoredAccounts([{ user: "demo@beispiel.de", pass: "x", provider: "custom", fromName: "Demo", dailyLimit: 40, smtpHost: "smtp.beispiel.de", smtpPort: 587, imapHost: "imap.beispiel.de", imapPort: 993 }]);
const box = new FakeBox();
const mails: [string, string, string, number][] = [
  ["Anna Weber <anna@nordlicht.de>", "Angebot für Mai", "Guten Tag, anbei unser Angebot. Passt Donnerstag um 15 Uhr für ein kurzes Gespräch?", 2],
  ["Jonas Keller <jonas@keller.de>", "Re: Kennenlernen", "Danke für die Nachricht, gern. Ich melde mich nächste Woche.", 9],
  ["Lena Brandt <lena@brandt.de>", "Rechnung 2026-041", "Die Rechnung liegt im Anhang.", 40],
  ["Mara Voss <mara@voss.de>", "Neue Idee zur Zusammenarbeit", "Ich hätte eine Idee, wie wir zusammen arbeiten könnten.", 75],
  ["Tim Sander <tim@sander.de>", "Frage zu Ihrem Produkt", "Gibt es eine Testversion?", 130],
  ["Eva Roth <eva@roth.de>", "Danke für gestern", "Es war ein tolles Gespräch.", 250],
  ["Paul Hahn <paul@hahn.de>", "Terminvorschlag", "Wie wäre es mit Dienstag?", 400],
  ["Nora Klein <nora@klein.de>", "Newsletter Januar", "Unsere Neuigkeiten im Überblick.", 700],
];
for (const [from, subject, body, daysAgo] of mails) box.add("INBOX", { from, subject, body, seen: daysAgo > 3, date: new Date(Date.now() - daysAgo * 864e5) });
im.__setImapFactory(fakeFactory(box));

// Kontakte, Kampagne
const people: [string, string, string, string][] = [["Anna", "Weber", "Nordlicht GmbH", "Geschäftsführerin"], ["Jonas", "Keller", "Keller & Söhne", "Inhaber"], ["Lena", "Brandt", "Brandt Consulting", "Beraterin"], ["Mara", "Voss", "Voss Design", "Gründerin"], ["Tim", "Sander", "Sander Software", "Vertriebsleiter"]];
const ins = db.prepare("INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, email) VALUES (?,?,?,?,?,?)");
const ids: number[] = [];
for (const [f, l, c, p] of people) ids.push(Number(ins.run(f, l, c, p, `https://www.linkedin.com/in/${f.toLowerCase()}-${l.toLowerCase()}`, `${f.toLowerCase()}@${c.split(" ")[0].toLowerCase()}.de`).lastInsertRowid));

// LinkedIn-Unterhaltungen mit Reaktionen
const convs: [number, string, [("in" | "out"), string][]][] = [
  [0, "Anna Weber", [["out", "Hallo Anna, ich bin auf Ihr Profil gestoßen. Darf ich Sie kurz anschreiben?"], ["in", "Gern! Worum geht es?"], ["out", "Um eine Idee für Ihr Vertriebsteam. Passt ein Anruf am Donnerstag?"], ["in", "Donnerstag um 15 Uhr passt gut."]]],
  [1, "Jonas Keller", [["out", "Hallo Jonas, schön, dass wir vernetzt sind."], ["in", "Danke, ebenso. Schicken Sie mir gern mehr Infos."]]],
  [3, "Mara Voss", [["out", "Hallo Mara, ich mag Ihre Arbeit sehr."], ["in", "Vielen Dank, das freut mich!"]]],
];
let t = Date.now() - 5 * 3600e3;
for (const [ci, name, msgs] of convs) {
  const c = createConversation({ channel: "linkedin", threadKey: `li:demo${ci}`, contactId: ids[ci], name, threadUrl: `https://www.linkedin.com/messaging/thread/demo${ci}/` });
  msgs.forEach(([dir, body], i) => { t += 600e3; addMessage(c.id, { externalId: `demo-${ci}-${i}`, direction: dir, senderName: dir === "out" ? "Du" : name, body, at: new Date(t), historic: true }); });
}
const last = messageIdByExternal("demo-0-3"); if (last) setReaction(last, "me", "👍", true);
const mid = messageIdByExternal("demo-0-1"); if (mid) setReaction(mid, "them", "❤️", true);
db.prepare("UPDATE inbox_conversations SET unread = 1 WHERE thread_key = 'li:demo1'").run();

// Kampagnen mit Sequenz
const camp = db.prepare("INSERT INTO campaigns (name, steps_json, active) VALUES (?,?,1)");
camp.run("Kaltakquise Frühjahr", JSON.stringify([{ type: "visit" }, { type: "invite", note: "Hallo {{firstName}}, ich würde mich gern vernetzen." }, { type: "wait", days: 2 }, { type: "message", text: "Danke fürs Vernetzen, {{firstName}}!" }]));
await import("../../../src/server.ts");
const base = `http://127.0.0.1:${process.env.PORT ?? 3000}`;
const post = (p: string, body?: unknown) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", "x-outreach": "1" }, body: body ? JSON.stringify(body) : undefined });
await new Promise((r) => setTimeout(r, 1500));
await post("/api/pause");
await post("/api/app/seen-version");
await post("/api/campaigns/1/enroll", { contactIds: ids.slice(0, 4) });
