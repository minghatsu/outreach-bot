/**
 * Absender-Postfächer. Das erste Postfach kommt aus MAIL_USER/MAIL_PASSWORD,
 * weitere optional aus MAIL_USER_2 … MAIL_USER_9 (gleicher IONOS-Server).
 */
export interface MailAccount {
  /** 1 = Hauptpostfach, 2 … 9 = weitere */
  index: number;
  user: string;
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

export function loadAccounts(env: NodeJS.ProcessEnv = process.env): MailAccount[] {
  const shared = {
    smtpHost: env.SMTP_HOST || "smtp.ionos.de",
    smtpPort: num(env.SMTP_PORT, 587),
    imapHost: env.IMAP_HOST || "imap.ionos.de",
    imapPort: num(env.IMAP_PORT, 993),
  };
  const defaultLimit = num(env.EMAIL_DAILY_LIMIT_PER_ACCOUNT, 40);
  const out: MailAccount[] = [];
  // Ohne Hauptpostfach (MAIL_USER) läuft die Antworterkennung im Planer nicht, daher dann gar keins nutzen
  if (!env.MAIL_USER?.trim() || !env.MAIL_PASSWORD) return out;
  for (let i = 1; i <= 9; i++) {
    const sfx = i === 1 ? "" : `_${i}`;
    const user = env[`MAIL_USER${sfx}`]?.trim();
    const pass = env[`MAIL_PASSWORD${sfx}`];
    if (!user || !pass) continue;
    out.push({
      index: i,
      user: user.toLowerCase(),
      pass,
      fromName: env[`MAIL_FROM_NAME${sfx}`] ?? env.MAIL_FROM_NAME ?? "",
      dailyLimit: num(env[`MAIL_DAILY_LIMIT${sfx}`], defaultLimit),
      ...shared,
    });
  }
  return out;
}

export function requireAccounts(env: NodeJS.ProcessEnv = process.env): MailAccount[] {
  const a = loadAccounts(env);
  if (a.length === 0) throw new Error("MAIL_USER und MAIL_PASSWORD fehlen in der .env-Datei");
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
