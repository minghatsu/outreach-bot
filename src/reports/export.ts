import PDFDocument from "pdfkit";
import { db } from "../db.ts";
import { currentAccountId } from "../scope.ts";
import { abStats, type AbResult } from "../sequences.ts";
import { addDays, compare, storedWeek, dayKey, metrics, validDay, type CampaignRow, type Metrics } from "./report.ts";

/** Export der Berichte als CSV und PDF. Die Zahlen kommen aus denselben Funktionen wie die Oberfläche (report.ts). */

export const MAX_DAYS = 366;

export interface Period { from: string; to: string }
/** Prüft von/bis (Ortszeit, "YYYY-MM-DD"): gültig, von <= bis, nicht in der Zukunft, höchstens ein Jahr. */
export function parsePeriod(from: unknown, to: unknown, now = new Date()): Period {
  if (!validDay(from) || !validDay(to)) throw new Error("Das Datum passt nicht. Bitte wähle es im Kalender aus.");
  if (from > to) throw new Error("Der Anfang liegt nach dem Ende. Bitte vertausche die beiden Daten.");
  if (to > dayKey(now)) throw new Error("Das Ende liegt in der Zukunft. Bitte wähle höchstens das heutige Datum.");
  if (addDays(from, MAX_DAYS) <= to) throw new Error("Der Zeitraum ist zu lang. Bitte wähle höchstens ein Jahr.");
  return { from, to };
}

export interface DayRow { day: string; sent: number; replied: number; errors: number }
export interface ReportData extends Period {
  account: string; generatedAt: string;
  total: Metrics; daily: DayRow[]; campaigns: CampaignRow[];
  ab: { id: number; name: string; result: AbResult }[];
}

/** Aktionen je Tag; jeder Tag des Zeitraums kommt vor (auch mit 0). */
export function dailySeries(from: string, to: string): DayRow[] {
  const rows = db.prepare(
    `SELECT date(at, 'localtime') AS day,
            SUM(ok = 1 AND type IN ('visit','invite','message','email')) AS sent,
            SUM(ok = 0 AND type IN ('visit','invite','message','email')) AS errors
     FROM actions WHERE date(at, 'localtime') BETWEEN ? AND ? AND account_id = ? GROUP BY day`,
  ).all(from, to, currentAccountId()) as { day: string; sent: number | null; errors: number | null }[];
  // Antworten: je Person einmal, am Tag der ersten Antwort im Zeitraum (so ergibt die Summe der Tage die Zahl im Bericht)
  const replies = db.prepare(
    `SELECT day, COUNT(*) AS n FROM (
       SELECT contact_id, MIN(date(at, 'localtime')) AS day FROM actions
       WHERE ok = 1 AND type = 'reply_detected' AND contact_id IS NOT NULL AND date(at, 'localtime') BETWEEN ? AND ? AND account_id = ?
       GROUP BY contact_id) GROUP BY day`,
  ).all(from, to, currentAccountId()) as { day: string; n: number }[];
  const rep = new Map(replies.map((r) => [r.day, r.n]));
  const by = new Map(rows.map((r) => [r.day, r]));
  const out: DayRow[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = by.get(d);
    out.push({ day: d, sent: r?.sent ?? 0, replied: rep.get(d) ?? 0, errors: r?.errors ?? 0 });
  }
  return out;
}

export function buildReportData({ from, to }: Period, now = new Date()): ReportData {
  const campaigns = compare(from, to);
  const ab = campaigns.flatMap((k) => { const result = abStats(k.id); return result ? [{ id: k.id, name: k.name, result }] : []; });
  // Eine volle Woche mit gespeichertem Bericht: genau dessen Zahlen (die Oberfläche zeigt auch sie), damit Export und Bildschirm übereinstimmen
  const stored = to === addDays(from, 6) ? storedWeek(from) : null;
  const acc = db.prepare("SELECT name FROM accounts WHERE id = ?").get(currentAccountId()) as { name: string } | undefined;
  return { from, to, account: acc?.name ?? "", generatedAt: now.toISOString(), total: stored?.current ?? metrics(from, to), daily: dailySeries(from, to), campaigns: stored?.campaigns ?? campaigns, ab };
}

// ---------- CSV ----------
const de = (n: number, digits = 1) => n.toLocaleString("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: digits });
const dmy = (k: string) => { const [y, m, d] = k.split("-"); return `${d}.${m}.${y}`; };

/** Text für Excel: Anführungszeichen verdoppeln; Zellen, die mit = + - @ beginnen, werden entschärft (CSV-Injection). */
export function cell(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const line = (cols: (string | number)[]) => cols.map(cell).join(";");
const rate = (x: number, n: number) => (n ? de(100 * x, 1) : "");

export type CsvKind = "kampagnen" | "tage";
/** Semikolon als Trenner, Komma als Dezimalzeichen, UTF-8 mit BOM: öffnet in deutschem Excel ohne Nacharbeit. */
export function toCsv(d: ReportData, kind: CsvKind): string {
  const rows: string[] = [];
  if (kind === "tage") {
    rows.push(line(["Tag", "Gesendet", "Antworten", "Fehler"]));
    for (const r of d.daily) rows.push(line([dmy(r.day), r.sent, r.replied, r.errors]));
  } else {
    rows.push(line(["Kampagne", "Status", "Kontakte", "Einladungen", "Angenommen", "Annahmequote %", "Angeschrieben", "Antworten", "Antwortquote %", "Termine", "Fehler"]));
    for (const k of d.campaigns) {
      rows.push(line([k.name, k.active ? "läuft" : "gestoppt", k.enrolled, k.invited, k.accepted, rate(k.acceptRate, k.invited), k.messaged, k.replied, rate(k.replyRate, k.messaged), k.appointments, k.errors]));
    }
    const t = d.total;
    rows.push(line(["Gesamt", "", "", t.invited, t.accepted, rate(t.acceptRate, t.invited), t.messaged, t.replied, rate(t.replyRate, t.messaged), t.appointments, t.errors]));
  }
  return "﻿" + rows.join("\r\n") + "\r\n";
}

// ---------- PDF ----------
const C = { text: "#16181d", muted: "#5d6270", line: "#e3e5eb", accent: "#3f56e8", soft: "#eceffd", err: "#c9303f", other: "#8a93a6" };
const M = 48; // Seitenrand

/** Beste Schrittweite (1, 2, 5 × 10^n) für eine Achse mit etwa 4 Teilstrichen. */
export function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 };
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { top: step * Math.ceil(max / step), step };
}

export function buildPdf(d: ReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4", margin: M, bufferPages: true,
      info: { Title: `Bericht ${dmy(d.from)} bis ${dmy(d.to)}`, Author: "Outreach-Bot" },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try { draw(doc, d); doc.end(); } catch (e) { reject(e); }
  });
}

/** Die eingebaute PDF-Schrift kennt nur Latin-1 (deutsche Zeichen ja, Emoji und andere Schriften nein): Rest wird zu "?". */
export const latin = (t: string) => t.replace(/[^\x20-\x7e\xa0-\xff–—„“”‚‘’•€…]/gu, "?");

function fit(doc: PDFKit.PDFDocument, text: string, width: number): string {
  if (doc.widthOfString(text) <= width) return text;
  let s = text;
  while (s.length > 1 && doc.widthOfString(s + "…") > width) s = s.slice(0, -1);
  return s + "…";
}

function draw(doc: PDFKit.PDFDocument, d: ReportData) {
  const W = doc.page.width - 2 * M;
  const bottom = () => doc.page.height - M - 20;
  const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };
  const h2 = (t: string) => { ensure(60); doc.moveDown(0.8).font("Helvetica-Bold").fontSize(13).fillColor(C.text).text(t, M, doc.y); doc.moveDown(0.4); };

  // Kopf
  doc.font("Helvetica-Bold").fontSize(22).fillColor(C.text).text("Bericht", M, M);
  doc.font("Helvetica").fontSize(11).fillColor(C.muted)
    .text(`${dmy(d.from)} bis ${dmy(d.to)}${d.account ? ` · ${latin(d.account)}` : ""}`, M, doc.y + 2);
  doc.moveDown(1);

  // Kennzahlen
  const t = d.total;
  const tiles: [string, string][] = [
    ["Antworten", de(t.replied)],
    ["Annahmequote", t.invited ? `${de(100 * t.acceptRate)} %` : "–"],
    ["Termine", de(t.appointments)],
    ["Fehler", de(t.errors)],
  ];
  const gap = 12, tw = (W - 3 * gap) / 4, ty = doc.y;
  tiles.forEach(([label, val], i) => {
    const x = M + i * (tw + gap);
    doc.roundedRect(x, ty, tw, 58, 6).lineWidth(0.75).strokeColor(C.line).stroke();
    doc.font("Helvetica").fontSize(9.5).fillColor(C.muted).text(label, x + 12, ty + 10, { width: tw - 24 });
    doc.font("Helvetica-Bold").fontSize(20).fillColor(C.text).text(val, x + 12, ty + 25, { width: tw - 24 });
  });
  doc.y = ty + 58;
  doc.font("Helvetica").fontSize(9.5).fillColor(C.muted).text(
    `Gesendet: ${de(t.sent.visit)} Besuche, ${de(t.sent.invite)} Einladungen, ${de(t.sent.message)} Nachrichten, ${de(t.sent.email)} E-Mails` +
    `${t.messaged ? ` · Antwortquote ${de(100 * t.replyRate)} %` : ""}`, M, doc.y + 8, { width: W });

  // Diagramm: Aktionen pro Tag
  h2("Gesendete Aktionen pro Tag");
  barChart(doc, d.daily, W);

  // Kampagnenvergleich
  h2("Kampagnen im Vergleich");
  if (!d.campaigns.length) doc.font("Helvetica").fontSize(10).fillColor(C.muted).text("Noch keine Kampagne.", M, doc.y);
  else campaignTable(doc, d.campaigns, W, ensure);
  doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text(
    "Je Person einmal gezählt. Die Antwortquote ist ab etwa 5 angeschriebenen Kontakten aussagekräftig.", M, doc.y + 6, { width: W });

  // A/B
  if (d.ab.length) {
    h2("A/B-Tests (gesamte Laufzeit der Kampagne)");
    for (const { name, result: r } of d.ab) abBlock(doc, name, r, W, ensure);
  }

  // Fuß: Seitenzahlen
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0; // sonst legt pdfkit beim Schreiben unter den Rand eine neue Seite an
    doc.font("Helvetica").fontSize(8.5).fillColor(C.muted)
      .text(`Erstellt am ${new Date(d.generatedAt).toLocaleDateString("de-DE")} · Seite ${i + 1} von ${range.count}`, M, doc.page.height - M, { width: W, align: "right", lineBreak: false });
  }
}

function barChart(doc: PDFKit.PDFDocument, rows: DayRow[], W: number) {
  const H = 130, labelW = 30, x0 = M + labelW, cw = W - labelW, y0 = doc.y + 4;
  const { top, step } = niceMax(Math.max(0, ...rows.map((r) => r.sent)));
  doc.font("Helvetica").fontSize(8.5).fillColor(C.muted);
  for (let v = 0; v <= top; v += step) {
    const y = y0 + H - (v / top) * H;
    doc.moveTo(x0, y).lineTo(x0 + cw, y).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.fillColor(C.muted).text(String(v), M, y - 4, { width: labelW - 6, align: "right", lineBreak: false });
  }
  const slot = cw / rows.length, bw = Math.max(1, Math.min(18, slot * 0.7));
  rows.forEach((r, i) => {
    const h = (r.sent / top) * H;
    if (h > 0) doc.rect(x0 + i * slot + (slot - bw) / 2, y0 + H - h, bw, h).fill(C.accent);
  });
  // Beschriftung: höchstens etwa 8 Tage
  const every = Math.ceil(rows.length / 8);
  rows.forEach((r, i) => {
    if (i % every) return;
    const [, m, dd] = r.day.split("-");
    doc.fillColor(C.muted).text(`${+dd}.${+m}.`, x0 + i * slot + slot / 2 - 20, y0 + H + 5, { width: 40, align: "center", lineBreak: false });
  });
  doc.y = y0 + H + 22;
}

function campaignTable(doc: PDFKit.PDFDocument, rows: CampaignRow[], W: number, ensure: (h: number) => void) {
  const cols = [
    { h: "Kampagne", w: W - 6 * 44 - 76, a: "left" as const },
    { h: "Einl.", w: 44, a: "right" as const }, { h: "Angen.", w: 44, a: "right" as const },
    { h: "Nachr.", w: 44, a: "right" as const }, { h: "Antw.", w: 44, a: "right" as const },
    { h: "Termine", w: 44, a: "right" as const }, { h: "Fehler", w: 44, a: "right" as const },
    { h: "Antwortquote", w: 76, a: "left" as const },
  ];
  const head = () => {
    let x = M; const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(9).fillColor(C.muted);
    for (const c of cols) { doc.text(c.h, x + 3, y, { width: c.w - 6, align: c.a, lineBreak: false }); x += c.w; }
    doc.moveTo(M, y + 14).lineTo(M + W, y + 14).lineWidth(0.75).strokeColor(C.line).stroke();
    doc.y = y + 20;
  };
  ensure(60); head();
  const maxRate = Math.max(0.01, ...rows.map((r) => r.replyRate));
  const best = rows.filter((r) => r.messaged >= 5).sort((a, b) => b.replyRate - a.replyRate)[0];
  for (const r of rows) {
    if (doc.y + 22 > doc.page.height - M - 20) { doc.addPage(); head(); }
    const y = doc.y;
    const vals = ["", de(r.invited), de(r.accepted), de(r.messaged), de(r.replied), de(r.appointments), de(r.errors)];
    let x = M;
    doc.font("Helvetica").fontSize(9.5).fillColor(C.text);
    doc.text(fit(doc, latin(r.name) + (best?.id === r.id ? " *" : ""), cols[0].w - 6), x + 3, y, { width: cols[0].w - 6, lineBreak: false });
    cols.slice(1, 7).forEach((c, i) => {
      x += cols[i].w;
      doc.fillColor(c.h === "Fehler" && r.errors ? C.err : C.text).text(vals[i + 1], x + 3, y, { width: c.w - 6, align: "right", lineBreak: false });
    });
    x += cols[6].w;
    if (r.messaged) {
      const bw = 32;
      doc.rect(x + 6, y + 3, bw, 6).fill(C.line);
      if (r.replyRate > 0) doc.rect(x + 6, y + 3, Math.max(1.5, bw * r.replyRate / maxRate), 6).fill(C.accent);
      doc.fillColor(C.text).text(`${de(100 * r.replyRate)} %`, x + 6 + bw + 4, y, { width: 30, lineBreak: false });
    } else doc.fillColor(C.muted).text("–", x + 6, y, { lineBreak: false });
    doc.moveTo(M, y + 17).lineTo(M + W, y + 17).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.y = y + 22;
  }
  doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text("* beste Antwortquote", M, doc.y, { lineBreak: false });
  doc.moveDown(0.5);
}

function abBlock(doc: PDFKit.PDFDocument, name: string, r: AbResult, W: number, ensure: (h: number) => void) {
  ensure(80);
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(C.text).text(fit(doc, latin(name), W), M, y, { lineBreak: false });
  const what = r.metric === "accepted" ? "angenommen" : "geantwortet";
  const verdict = r.winner === "A" || r.winner === "B" ? `Variante ${r.winner} gewinnt` : r.winner === "none" ? "kein klarer Unterschied" : `noch zu wenig Daten (ab ${r.minSample} je Variante)`;
  doc.font("Helvetica").fontSize(9.5).fillColor(C.muted).text(`Schritt ${r.stepIndex + 1}, gemessen an „${what}“ · ${verdict}`, M, y + 14, { lineBreak: false });
  let by = y + 32;
  for (const s of [r.a, r.b]) {
    const pct = s.rate ?? 0, bw = W - 210;
    doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text(`Variante ${s.variant}`, M, by, { width: 70, lineBreak: false });
    doc.rect(M + 76, by + 2, bw, 8).fill(C.line);
    if (pct > 0) doc.rect(M + 76, by + 2, Math.max(1.5, bw * pct), 8).fill(s.variant === "A" ? C.accent : C.other);
    doc.font("Helvetica").fillColor(C.text).text(`${s.rate === null ? "–" : de(100 * pct) + " %"} (${s.success} von ${s.reached})`, M + 76 + bw + 8, by, { width: 124, lineBreak: false });
    by += 17;
  }
  doc.y = by + 6;
}
