import express from "express";
import { getAccountSetting, setAccountSetting } from "../db.ts";
import { NEUTRAL_HINT, pushNotification } from "../notify.ts";
import { sendPush } from "../push.ts";
import * as cal from "./store.ts";
import { startDetection, sqlToLocalText } from "./detect.ts";
import { klartext } from "../texte.ts";

/** Kalender: /api/calendar/… (Schutz über die localOnly-Middleware in server.ts). */
export const calendarRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try {
      res.json(fn(req) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };
const idOf = (req: express.Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Diesen Termin gibt es nicht. Bitte lade die Seite neu.");
  return id;
};
const SQL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

calendarRouter.get("/", wrap((req) => {
  const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
  if (!SQL.test(from) || !SQL.test(to)) throw new Error("Bitte wähle einen Zeitraum.");
  return { items: cal.list(from, to), requests: cal.openRequests() };
}));
calendarRouter.get("/upcoming", wrap(() => ({ items: cal.upcoming(8), requests: cal.openRequests() })));
const settings = () => ({ auto: getAccountSetting("calendarAuto", true), meetingLink: getAccountSetting("calendarMeetingLink", "") });
calendarRouter.get("/settings", wrap(settings));
calendarRouter.post("/settings", wrap((req) => {
  if (typeof req.body?.auto === "boolean") setAccountSetting("calendarAuto", req.body.auto);
  if (typeof req.body?.meetingLink === "string") {
    // Google Meet ohne https:// wird ergänzt
    let l = req.body.meetingLink.trim();
    if (l && !/^https?:\/\//i.test(l)) l = `https://${l}`;
    if (l && !cal.validLink(l)) throw new Error("Der Link sieht nicht richtig aus. Bitte kopiere ihn noch einmal.");
    setAccountSetting("calendarMeetingLink", l.slice(0, 300));
  }
  return settings();
}));
calendarRouter.post("/", wrap((req) => cal.create(req.body ?? {})));
calendarRouter.put("/:id", wrap((req) => cal.update(idOf(req), req.body ?? {})));
calendarRouter.delete("/:id", wrap((req) => { cal.remove(idOf(req)); }));

const announce = (a: cal.Appointment, text: string) => {
  const who = a.contact_name || a.linked_name || "";
  const body = a.starts_at ? `${sqlToLocalText(a.starts_at)}${who ? ` · ${who}` : ""}` : who;
  // Terminname und Kontakt gehören zur Vorschau: aus = nur „Termin-Erinnerung“ ohne Namen
  const title = text.startsWith("Termin:") ? "Termin-Erinnerung" : text;
  pushNotification({ channel: "system", title: text, text: body || a.title, url: "/calendar.html", neutral: { title, text: NEUTRAL_HINT } });
  sendPush({ title: text, body: body || a.title, url: "/m/#termine", tag: `appt-${a.id}`, neutral: { title, body: NEUTRAL_HINT } }).catch(() => {});
};

let timer: NodeJS.Timeout | null = null;
export function checkReminders(): void {
  for (const a of cal.dueReminders()) {
    cal.markReminded(a.id);
    announce(a, `Termin: ${a.title}`.slice(0, 60));
  }
}

export function startCalendar(): void {
  startDetection((a) => announce(a, a.status === "request" ? "Neue Terminanfrage" : "Termin eingetragen"));
  if (timer) return;
  timer = setInterval(() => { try { checkReminders(); } catch (e) { console.error("Erinnerung:", (e as Error).message); } }, 60_000);
  timer.unref?.();
}
