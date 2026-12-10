// Posteingang im Mailprogramm, Reiter, Seitenleiste und Handy zeigen immer dieselbe Zahl (simuliertes Postfach, nichts wird gesendet).
process.env.DATA_DIR = ".test-data/postfach-zahlen-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import express from "express";

const { db, setSetting } = await import("./db.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const { mobileRouter } = await import("./mobile/routes.ts");
const { mailRouter } = await import("./mailclient/routes.ts");
const im = await import("./mailclient/imap.ts");
const { __setSyncImapFactory } = await import("./inbox/email-sync.ts");
const { FakeBox, fakeFactory } = await import("./mailclient/fake-imap.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);

const USER = "me@example.com";
let box = new FakeBox();
let verbindungen = 0;
const useBox = (b: InstanceType<typeof FakeBox>) => {
  box = b; verbindungen = 0;
  im.__setImapFactory(fakeFactory(b) as never);
  __setSyncImapFactory(((a: unknown) => { verbindungen++; return fakeFactory(b)(); }) as never);
};
const app = express();
app.use(express.json());
app.use((_req, res, next) => { res.locals.remote = false; next(); });
app.use("/api/inbox", inboxRouter);
app.use("/api/m", mobileRouter);
app.use(mailRouter);
const server = app.listen(0);
after(() => { server.close(); im.__setImapFactory(null); __setSyncImapFactory(null); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });
const get = async (p: string) => (await fetch(`http://localhost:${(server.address() as { port: number }).port}${p}`)).json() as Promise<any>;

beforeEach(() => {
  for (const t of ["inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  setSetting("mailAccounts", [{ user: USER, pass: "x", provider: "ionos", dailyLimit: 10, smtpHost: "s.test", imapHost: "i.test" }]);
  store.__clearImapUnseen();
  useBox(new FakeBox());
});

/** Unterhaltung zu einer Mail im Postfach (Message-ID wie im simulierten Postfach). */
const conv = (uid: number, opts: { bulk?: boolean } = {}) => {
  const c = store.createConversation({ channel: "email", threadKey: `m:${uid}`, contactId: null, account: USER, name: `m${uid}`, bulk: opts.bulk });
  store.addMessage(c.id, { externalId: `m:${uid}`, direction: "in", senderName: "x", body: "Hallo", messageId: `<m${uid}@x>`, at: new Date() });
  return c;
};
const mail = (seen = false) => box.add("INBOX", { from: "Anna <anna@firma.de>", subject: "Hallo", body: "Text", seen });
const posteingang = async () => (await get(`/api/mail/folders?account=${USER}`)).folders.find((f: any) => f.role === "inbox").unseen as number;
/** Alle Stellen, die eine Zahl zeigen. */
const zahlen = async () => ({
  posteingang: await posteingang(),
  reiter: (await get("/api/inbox/tabs")).find((t: any) => t.id === `mail:${USER}`).unread,
  seitenleiste: (await get("/api/inbox/status")).unread,
  handy: (await get("/api/m/notify?after=0")).unread,
});
const gleich = (z: Record<string, number>, n: number) => assert.deepEqual(z, { posteingang: n, reiter: n, seitenleiste: n, handy: n });

test("Alle ungelesenen Mails zählen, auch Newsletter, alte und mehrere im selben Verlauf (wie die Mailliste)", async () => {
  conv(mail());                                   // echte Unterhaltung, ungelesen
  conv(mail(), { bulk: true });                   // Newsletter ohne Kontakt
  mail();                                         // alte Mail, nie importiert
  const doppelt = conv(mail());                   // zweite ungelesene Mail im selben Verlauf
  store.addMessage(doppelt.id, { externalId: "m:z", direction: "in", senderName: "x", body: "noch eine", messageId: `<m${mail()}@x>`, at: new Date() });
  gleich(await zahlen(), 5);
  assert.equal((await get(`/api/mail/messages?account=${USER}&folder=INBOX&unread=1`)).items.length, 5);
});

test("Mail anderswo gelesen: nach dem Öffnen des Mailprogramms stimmen alle Zahlen wieder", async () => {
  const u = mail();
  conv(u);
  conv(mail());
  assert.equal(store.unreadCount("email", USER), 2);
  box.folders.get("INBOX")!.msgs.find((m) => m.uid === u)!.flags.add("\\Seen"); // z. B. am Handy im Mailprogramm gelesen
  gleich(await zahlen(), 1);
});

test("Mail im Mailprogramm öffnen senkt alle Zahlen gemeinsam, auch bei Newsletter", async () => {
  const a = mail(), b = mail();
  conv(a);
  conv(b, { bulk: true });
  gleich(await zahlen(), 2);
  await get(`/api/mail/message?account=${USER}&folder=INBOX&uid=${b}`); // Newsletter öffnen: zählt ebenfalls
  gleich(await zahlen(), 1);
  await get(`/api/mail/message?account=${USER}&folder=INBOX&uid=${a}`);
  gleich(await zahlen(), 0);
});

test("Viele schnelle Aufrufe der Ordnerliste öffnen nur eine Verbindung zum Postfach", async () => {
  conv(mail());
  await Promise.all(Array.from({ length: 8 }, () => posteingang()));
  await posteingang();
  assert.equal(verbindungen, 1);
});
