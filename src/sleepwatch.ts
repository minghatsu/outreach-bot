/**
 * Merkt, wenn der Rechner im Ruhezustand war: Ein Zeitgeber, der alle 15 Sekunden schlägt, meldet
 * eine große Lücke, sobald der Laptop aufwacht. Der Planer-Wächter zählt das Aufwachen als Lebenszeichen,
 * damit nach dem Aufklappen nicht kurz „Planer reagiert nicht“ erscheint.
 */
const BEAT_MS = 15_000;
const GAP_MS = 60_000;

let last = Date.now();
let wokeAt = 0;
let timer: NodeJS.Timeout | null = null;

/** Wird vom Zeitgeber aufgerufen; gibt die Dauer des Ruhezustands zurück (0 = kein Ruhezustand). */
export function noteBeat(now = Date.now()): number {
  const gap = now - last;
  last = now;
  if (gap <= GAP_MS) return 0;
  wokeAt = now;
  console.log(`[Ruhezustand] Der Rechner war ${Math.round(gap / 60_000)} Min. weg, der Planer macht weiter.`);
  return gap;
}

export const lastWake = (): number => wokeAt;

export function startSleepWatch(): void {
  if (timer) return;
  last = Date.now();
  timer = setInterval(() => noteBeat(), BEAT_MS);
  timer.unref();
}

/** Nur für Tests. */
export function __resetSleepWatch(now: number): void {
  last = now;
  wokeAt = 0;
}
