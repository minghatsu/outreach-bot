/**
 * Benachrichtigungen für Windows (Tray-Programm holt sie ab und zeigt sie als Meldung) und später Handy.
 * Einstellbar je Kanal (E-Mail, LinkedIn) und je Postfach.
 */
import { getSetting, setSetting } from "./db.ts";
import { onNewInbound } from "./events.ts";

export interface NotifySettings {
  windows: boolean;
  email: boolean;
  linkedin: boolean;
  /** Absender und Nachrichtentext in Meldungen zeigen; aus = neutrale Meldung („Neue Nachricht“) */
  showPreview: boolean;
  /** Postfächer, für die nichts gemeldet wird */
  mutedAccounts: string[];
}
export const notifySettings = (): NotifySettings => ({ windows: true, email: true, linkedin: true, showPreview: true, mutedAccounts: [], ...getSetting<Partial<NotifySettings>>("notifySettings", {}) });
export function saveNotifySettings(p: Partial<NotifySettings>): NotifySettings {
  const cur = notifySettings();
  const next: NotifySettings = {
    windows: p.windows ?? cur.windows, email: p.email ?? cur.email, linkedin: p.linkedin ?? cur.linkedin,
    showPreview: typeof p.showPreview === "boolean" ? p.showPreview : cur.showPreview,
    mutedAccounts: Array.isArray(p.mutedAccounts) ? p.mutedAccounts.map((x) => String(x).toLowerCase()).slice(0, 30) : cur.mutedAccounts,
  };
  setSetting("notifySettings", next);
  return next;
}

/** Text einer neutralen Meldung, wenn die Vorschau aus ist: kein Name, kein Nachrichtentext. */
export const NEUTRAL_HINT = "Zum Lesen die App öffnen";
export const NEUTRAL_TITLE = "Neue Nachricht";
export const previewOn = () => notifySettings().showPreview;

export interface Notification { id: number; title: string; text: string; url: string; channel: "email" | "linkedin" | "system"; at: number }
const buf: Notification[] = [];
let nextId = Date.now();

/** Legt eine Meldung für das Windows-Programm ab, wenn sie laut Einstellungen erwünscht ist. */
export function pushNotification(n: { channel: Notification["channel"]; account?: string; title: string; text: string; url: string; neutral?: { title: string; text: string } }): Notification | null {
  const s = notifySettings();
  if (!s.windows) return null;
  if (n.channel === "email" && !s.email) return null;
  if (n.channel === "linkedin" && !s.linkedin) return null;
  if (n.account && s.mutedAccounts.includes(n.account.toLowerCase())) return null;
  const shown = !s.showPreview && n.neutral ? n.neutral : n;
  const item: Notification = { id: ++nextId, title: shown.title.slice(0, 60), text: shown.text.replace(/\s+/g, " ").trim().slice(0, 240), url: n.url, channel: n.channel, at: Date.now() };
  buf.push(item);
  while (buf.length > 100) buf.shift();
  return item;
}

/** Gilt für alle Wege (Windows, Handy-Push, Android-App): Kanal und Postfach nicht abgeschaltet, kein Newsletter. */
export function channelWanted(e: { channel: "email" | "linkedin"; account?: string | null; bulk?: boolean }): boolean {
  const s = notifySettings();
  if (e.bulk) return false;
  if (e.channel === "email" && !s.email) return false;
  if (e.channel === "linkedin" && !s.linkedin) return false;
  return !(e.account && s.mutedAccounts.includes(e.account.toLowerCase()));
}

/** Neue eingehende Nachricht (E-Mail oder LinkedIn) aus der Inbox. */
export function notifyInbound(e: { channel: "email" | "linkedin"; conversationId: number; name: string; preview: string; account?: string | null; bulk?: boolean }) {
  if (e.bulk) return null;
  return pushNotification({
    channel: e.channel, account: e.account ?? undefined,
    title: e.channel === "email" ? `Neue E-Mail von ${e.name}` : `LinkedIn: ${e.name}`,
    text: e.preview, url: `/inbox.html#c${e.conversationId}`,
    neutral: { title: NEUTRAL_TITLE, text: NEUTRAL_HINT },
  });
}

export const notificationsAfter = (after: number) => buf.filter((n) => n.id > after);
export const lastNotificationId = () => (buf.length ? buf[buf.length - 1].id : nextId);

/** Neue eingehende Nachrichten aus der Inbox als Windows-Meldung weitergeben. */
export function startNotifications(): void {
  onNewInbound((e) => void notifyInbound(e));
}
