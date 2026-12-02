/** Kleine Helfer, die an mehreren Stellen gebraucht werden. */

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Maskiert &, <, > und " für HTML. */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** Bricht das Warten nach ms ab (die Arbeit selbst läuft weiter). */
export function withTimeout<T>(p: Promise<T>, ms: number, what = "Vorgang"): Promise<T> {
  let t: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(Object.assign(new Error(`${what} hat zu lange gebraucht. Bitte versuche es noch einmal.`), { timeout: true })), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}
