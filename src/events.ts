/**
 * Kleine Ereignisschnittstelle. Wer über neue Nachrichten informieren will (Handy-Push,
 * Windows-Benachrichtigung), abonniert hier, statt eigene Hooks in die Abruf-Dateien zu setzen.
 */
export interface NewInbound {
  channel: "email" | "linkedin";
  conversationId: number;
  name: string;
  preview: string;
  /** Postfach bei E-Mail, sonst null */
  account: string | null;
  /** Newsletter ohne Kontakt: zählt nicht als ungelesen und meldet nichts */
  bulk?: boolean;
}

type Handler = (e: NewInbound) => void;
const handlers = new Set<Handler>();

export function onNewInbound(h: Handler): () => void {
  handlers.add(h);
  return () => handlers.delete(h);
}

/** Wird einmal pro neu gespeicherter, ungelesener eingehender Nachricht aufgerufen (nie für Verlauf). */
export function emitNewInbound(e: NewInbound): void {
  for (const h of handlers) {
    try {
      h(e);
    } catch (err) {
      console.error("Ereignis-Handler fehlgeschlagen:", (err as Error).message);
    }
  }
}
