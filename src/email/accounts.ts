/**
 * Absender-Postfächer: beliebig viele, die in den Einstellungen eingetragen werden (mit Anbieter-Voreinstellung),
 * dazu wie bisher MAIL_USER/MAIL_PASSWORD und MAIL_USER_2 … MAIL_USER_9 aus der .env (IONOS).
 */
import { getSetting, setSetting } from "../db.ts";
import { providerById } from "./providers.ts";

export interface MailAccount {
  /** 1 = Hauptpostfach, 2 … 9 = weitere */
  index: number;
  user: string;
  /** Anmeldename in der Schreibweise, wie er eingegeben wurde (manche Anbieter unterscheiden Groß-/Kleinschreibung) */
  login?: string;
  pass: string;
  fromName: string;
  dailyLimit: number;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
}

const num = (v: string | undefined, def: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? n : def;
};

/** In den Einstellungen gespeicherte Postfächer (Passwort liegt wie in der .env lokal auf diesem PC). */
export interface StoredAccount {
  user: string;
  login?: string;
  pass: string;
  provider: string;
  fromName: string;
  dailyLimit: number;
  smtpHost?: string;
  smtpPort?: number;
  imapHost?: string;
  imapPort?: number;
}
export const storedAccounts = () => getSetting<StoredAccount[]>("mailAccounts", []);
export const saveStoredAccounts = (list: StoredAccount[]) => setSetting("mailAccounts", list);

function fromStored(st: StoredAccount, index: number, defaultLimit: number): MailAccount | null {
  const pr = providerById(st.provider);
  const smtpHost = st.smtpHost || pr?.smtpHost;
  const imapHost = st.imapHost || pr?.imapHost;
  if (!st.user || !st.pass || !smtpHost || !imapHost) return null;
  return {
    index,
    user: st.user.trim().toLowerCase(),
    login: (st.login || st.user).trim(),
    pass: st.pass,
    fromName: st.fromName ?? "",
    dailyLimit: st.dailyLimit > 0 ? st.dailyLimit : defaultLimit,
    smtpHost,
    smtpPort: st.smtpPort || pr?.smtpPort || 587,
    imapHost,
    imapPort: st.imapPort || pr?.imapPort || 993,
  };
}

export function loadAccounts(env: NodeJS.ProcessEnv = process.env, stored: StoredAccount[] = env === process.env ? storedAccounts() : []): MailAccount[] {
  const shared = {
    smtpHost: env.SMTP_HOST || "smtp.ionos.de",
    smtpPort: num(env.SMTP_PORT, 587),
    imapHost: env.IMAP_HOST || "imap.ionos.de",
    imapPort: num(env.IMAP_PORT, 993),
  };
  const defaultLimit = num(env.EMAIL_DAILY_LIMIT_PER_ACCOUNT, 40);
  const out: MailAccount[] = [];
  for (let i = 1; i <= 9; i++) {
    const sfx = i === 1 ? "" : `_${i}`;
    const user = env[`MAIL_USER${sfx}`]?.trim();
    const pass = env[`MAIL_PASSWORD${sfx}`];
    if (!user || !pass) continue;
    out.push({
      index: i,
      user: user.toLowerCase(),
      login: user,
      pass,
      fromName: env[`MAIL_FROM_NAME${sfx}`] ?? env.MAIL_FROM_NAME ?? "",
      dailyLimit: num(env[`MAIL_DAILY_LIMIT${sfx}`], defaultLimit),
      ...shared,
    });
  }
  // gespeicherte Postfächer dazu (eine Adresse zählt nur einmal; die .env hat Vorrang)
  for (const st of stored) {
    const a = fromStored(st, 10 + out.length, defaultLimit);
    if (a && !out.some((o) => o.user === a.user)) out.push(a);
  }
  // ohne eigenen Absendernamen gilt der Name aus den Einstellungen (Dein Name auf LinkedIn)
  if (env === process.env) {
    const fallback = String(getSetting("linkedinName", "") ?? "").trim();
    if (fallback) for (const a of out) if (!a.fromName) a.fromName = fallback;
  }
  return out;
}

export function requireAccounts(env: NodeJS.ProcessEnv = process.env): MailAccount[] {
  const a = loadAccounts(env);
  if (a.length === 0) throw new Error("Es ist noch kein E-Mail-Postfach eingerichtet. Bitte lege eines unter Einstellungen → E-Mail-Postfächer an.");
  return a;
}

/**
 * Wählt das Absender-Postfach:
 * 1. Gab es schon eine Mail an diese Person, bleibt es beim selben Postfach (damit Folge-Mails im selben Verlauf landen).
 * 2. Sonst das Postfach mit den wenigsten Mails heute, das sein Tageslimit noch nicht erreicht hat.
 * Gibt null zurück, wenn alle in Frage kommenden Postfächer ihr Limit erreicht haben.
 */
export function pickAccount(
  accounts: MailAccount[],
  sentToday: (user: string) => number,
  stickyUser?: string | null,
): MailAccount | null {
  if (stickyUser) {
    const sticky = accounts.find((a) => a.user === stickyUser.toLowerCase());
    if (sticky) return sentToday(sticky.user) < sticky.dailyLimit ? sticky : null;
  }
  let best: MailAccount | null = null;
  let bestCount = Infinity;
  for (const a of accounts) {
    const n = sentToday(a.user);
    if (n < a.dailyLimit && n < bestCount) {
      best = a;
      bestCount = n;
    }
  }
  return best;
}

export function formatFrom(a: MailAccount): string {
  return a.fromName ? `"${a.fromName.replace(/"/g, "'")}" <${a.user}>` : a.user;
}
