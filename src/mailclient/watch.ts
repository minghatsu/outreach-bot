/**
 * Echtzeit: pro Postfach eine dauerhafte IMAP-Verbindung (IDLE) auf den Posteingang.
 * Kommt eine neue Mail, wird sofort der Inbox-Import angestoßen und die offene Mail-Seite aktualisiert.
 * Bricht die Verbindung ab, wird mit wachsendem Abstand neu verbunden.
 */
import { EventEmitter } from "node:events";
import type { ImapFlow } from "imapflow";
import { loadAccounts, type MailAccount } from "../email/accounts.ts";
import { imapClient } from "../email.ts";
import { runEmailSync } from "../inbox/sync.ts";
import { sleep } from "../util.ts";

export const mailEvents = new EventEmitter();
mailEvents.setMaxListeners(50);

interface Watcher { client: ImapFlow | null; stop: boolean; fails: number; sig: string }
const watchers = new Map<string, Watcher>();
let timer: NodeJS.Timeout | null = null;
let syncTimer: NodeJS.Timeout | null = null;

function trigger(a: MailAccount) {
  mailEvents.emit("mail", { account: a.user, at: Date.now() });
  if (syncTimer) return;
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    try { await runEmailSync(); } catch { /* läuft schon oder kein Postfach */ }
    // Die Zahlen kommen aus der Inbox: erst nach dem Import melden, sonst holt die Seite noch den alten Stand
    mailEvents.emit("mail", { account: a.user, at: Date.now(), imported: true });
  }, 2500);
}

async function watch(a: MailAccount, w: Watcher) {
  while (!w.stop) {
    const c = imapClient(a);
    w.client = c;
    try {
      c.on("error", () => {});
      await c.connect();
      await c.mailboxOpen("INBOX", { readOnly: true });
      w.fails = 0;
      c.on("exists", (d: { count: number; prevCount: number }) => { if (d.count > d.prevCount) trigger(a); });
      // Ruhig bleiben, bis die Verbindung endet (imapflow hält IDLE von selbst)
      await new Promise<void>((resolve) => { c.on("close", () => resolve()); });
    } catch (e) {
      w.fails++;
      if (w.fails === 1) console.error(`[Mail-Echtzeit] ${a.user}: ${(e as Error).message}`);
    } finally {
      try { c.close(); } catch { /* schon zu */ }
      w.client = null;
    }
    if (w.stop) return;
    await sleep(Math.min(300_000, 10_000 * 2 ** Math.min(w.fails, 5)));
  }
}

function refresh() {
  const accounts = loadAccounts();
  const want = new Map(accounts.map((a) => [a.user, a]));
  for (const [user, w] of watchers) {
    const a = want.get(user);
    if (!a || w.sig !== `${a.imapHost}|${a.login}|${a.pass}`) { w.stop = true; try { w.client?.close(); } catch { /* zu */ } watchers.delete(user); }
  }
  for (const a of accounts) {
    if (watchers.has(a.user)) continue;
    const w: Watcher = { client: null, stop: false, fails: 0, sig: `${a.imapHost}|${a.login}|${a.pass}` };
    watchers.set(a.user, w);
    void watch(a, w);
  }
}

export function startMailWatch(): void {
  if ((process.env.MAIL_IDLE ?? "true").toLowerCase() === "false" || timer) return;
  refresh();
  timer = setInterval(refresh, 60_000);
  timer.unref();
}
