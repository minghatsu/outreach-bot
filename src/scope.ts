/**
 * Welches LinkedIn-Konto gerade arbeitet. Wird pro Anfrage (Server) bzw. pro Planer-Lauf gesetzt;
 * ohne Angabe gilt das Hauptkonto (Nr. 1), so arbeiten bestehende Einzelkonto-Installationen unverändert weiter.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export const MAIN_ACCOUNT = 1;
const als = new AsyncLocalStorage<{ accountId: number }>();

export function currentAccountId(): number {
  return als.getStore()?.accountId ?? MAIN_ACCOUNT;
}

export function withAccount<T>(accountId: number, fn: () => T): T {
  return als.run({ accountId }, fn);
}

/** Einstellungsschlüssel je Konto: das Hauptkonto behält die alten Schlüssel (Migration ohne Umzug). */
export function accountKey(key: string, accountId = currentAccountId()): string {
  return accountId === MAIN_ACCOUNT ? key : `${key}:${accountId}`;
}
