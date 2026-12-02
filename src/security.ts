import type { Request, Response, NextFunction } from "express";
import { hasSession, hostOf, isLocalHost, isPublicPath, remoteHosts, remotePort } from "./remote.ts";

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
// Inhaltstypen, die eine fremde Webseite ohne CORS-Vorabprüfung senden kann
const SIMPLE_TYPES = /^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)/i;

/**
 * Gemeinsamer Schutz für alle Routen (Kern und Module):
 * - auf PORT nur Host localhost/127.0.0.1 (gegen DNS-Rebinding)
 * - auf REMOTE_PORT (nur für den Tailscale-Tunnel) nur Hosts aus REMOTE_HOST und immer mit Login (siehe remote.ts)
 * - schreibende Anfragen nur ohne fremden Origin und nicht mit "einfachen" Inhaltstypen (gegen CSRF)
 * Module brauchen nichts extra zu tun, solange ihr Router in server.ts nach dieser Middleware eingebunden wird.
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = hostOf(req);
  // Lokal oder Fernzugriff entscheidet der Port, auf dem die Anfrage ankommt, nicht der Host-Kopf
  const remote = remoteHosts().length > 0 && req.socket.localPort === remotePort();
  if (remote ? !remoteHosts().includes(host) : !isLocalHost(host)) {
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
        return res.status(403).json({ error: "Diese Anfrage kam nicht aus dem Outreach-Bot und wurde zum Schutz abgelehnt. Bitte öffne die Seite neu und versuche es noch einmal." });
      }
    } else if (origin && !LOCAL_ORIGIN.test(origin)) {
      return res.status(403).json({ error: "Diese Anfrage kam nicht aus dem Outreach-Bot und wurde zum Schutz abgelehnt. Bitte öffne die Seite neu und versuche es noch einmal." });
    }
    const type = req.get("content-type") ?? "";
    if (!type || SIMPLE_TYPES.test(type)) {
      return res.status(403).json({ error: "Die Anfrage war nicht lesbar. Bitte lade die Seite neu und versuche es noch einmal." });
    }
  }

  if (remote) {
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    if (!isPublicPath(req.path) && !hasSession(req, res)) {
      if (req.path.startsWith("/api/")) return res.status(401).json({ error: "Bitte melde dich an.", login: true });
      if (req.method !== "GET" && req.method !== "HEAD") return res.status(401).send("Bitte melde dich an.");
      const nextPath = req.originalUrl.startsWith("/") && !req.originalUrl.startsWith("//") ? req.originalUrl : "/";
      return res.redirect(302, `/login.html?next=${encodeURIComponent(nextPath)}`);
    }
  }
  next();
}
