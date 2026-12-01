/** Kleine Helfer, die an mehreren Stellen gebraucht werden. */

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Maskiert &, <, > und " für HTML. */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
