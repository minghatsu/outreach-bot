import type { Request, Response, NextFunction } from "express";
import { hasSession, hostOf, isLocalHost, isPublicPath, remoteHosts } from "./remote.ts";

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
// Inhaltstypen, die eine fremde Webseite ohne CORS-Vorabprüfung senden kann
const SIMPLE_TYPES = /^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)/i;

/**
 * Gemeinsamer Schutz für alle Routen (Kern und Module):
 * - nur Host localhost/127.0.0.1 oder ein freigegebener Fernzugriffs-Host aus REMOTE_HOST (gegen DNS-Rebinding)
 * - schreibende Anfragen nur ohne fremden Origin und nicht mit "einfachen" Inhaltstypen (gegen CSRF)
 * - über den Fernzugriffs-Host nur mit Login (siehe remote.ts)
 * Module brauchen nichts extra zu tun, solange ihr Router in server.ts nach dieser Middleware eingebunden wird.
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = hostOf(req);
  const local = isLocalHost(host);
  const remote = !local && host !== "" && remoteHosts().includes(host);
  if (!local && !remote) {
    return res.status(403).send("Nur lokal erlaubt");
  }
  res.locals.remote = remote;

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("Referrer-Policy", "same-origin");

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    if (remote) {
      // Browser senden bei fetch-POST immer einen Origin; über den Fernzugang ist er Pflicht
      // Host-Kopf samt Port, falls "tailscale serve" auf einem anderen Port als 443 läuft
      if (origin?.toLowerCase() !== `https://${(req.headers.host ?? "").toLowerCase()}`) {
        return res.status(403).json({ error: "Anfrage von fremder Seite abgelehnt" });
      }
    } else if (origin && !LOCAL_ORIGIN.test(origin)) {
      return res.status(403).json({ error: "Anfrage von fremder Seite abgelehnt" });
    }
    const type = req.get("content-type") ?? "";
    if (!type || SIMPLE_TYPES.test(type)) {
      return res.status(403).json({ error: "Ungültiger Inhaltstyp" });
    }
  }

  if (remote) {
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    if (!isPublicPath(req.path) && !hasSession(req)) {
      if (req.path.startsWith("/api/")) return res.status(401).json({ error: "Bitte anmelden", login: true });
      if (req.method !== "GET" && req.method !== "HEAD") return res.status(401).send("Bitte anmelden");
      const nextPath = req.originalUrl.startsWith("/") && !req.originalUrl.startsWith("//") ? req.originalUrl : "/";
      return res.redirect(302, `/login.html?next=${encodeURIComponent(nextPath)}`);
    }
  }
  next();
}
