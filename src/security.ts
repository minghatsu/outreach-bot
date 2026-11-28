import type { Request, Response, NextFunction } from "express";

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
// Inhaltstypen, die eine fremde Webseite ohne CORS-Vorabprüfung senden kann
const SIMPLE_TYPES = /^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)/i;

/**
 * Gemeinsamer Schutz für alle Routen (Kern und Module):
 * - nur Host localhost/127.0.0.1 (gegen DNS-Rebinding)
 * - schreibende Anfragen nur ohne fremden Origin und nicht mit "einfachen" Inhaltstypen (gegen CSRF)
 * Module brauchen nichts extra zu tun, solange ihr Router in server.ts nach dieser Middleware eingebunden wird.
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  if (host !== "localhost" && host !== "127.0.0.1") {
    return res.status(403).send("Nur lokal erlaubt");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    if (origin && !LOCAL_ORIGIN.test(origin)) {
      return res.status(403).json({ error: "Anfrage von fremder Seite abgelehnt" });
    }
    const type = req.get("content-type") ?? "";
    if (!type || SIMPLE_TYPES.test(type)) {
      return res.status(403).json({ error: "Ungültiger Inhaltstyp" });
    }
  }
  next();
}
