import zlib from "node:zlib";
import type { Request, Response, NextFunction } from "express";

const COMPRESSIBLE = /^(text\/(html|css|plain|csv|javascript)|application\/(json|javascript|manifest\+json)|image\/svg\+xml)/i;
const MIN_BYTES = 1024;

/**
 * Packt Seiten, Skripte und JSON-Antworten (z. B. 10.000 Kontakte: 5 MB → unter 1 MB) für den Browser ein.
 * Wichtig für das Handy über Tailscale. Kein Eingriff bei Event-Streams, Teilabrufen und kleinen Antworten.
 */
export function compress(req: Request, res: Response, next: NextFunction) {
  if (req.method === "HEAD" || !/\bgzip\b/i.test(String(req.headers["accept-encoding"] ?? ""))) return next();
  const write = res.write.bind(res) as (...a: unknown[]) => boolean;
  const end = res.end.bind(res) as (...a: unknown[]) => Response;
  let gz: zlib.Gzip | null = null;
  let decided = false;

  const decide = (firstChunkBytes: number) => {
    decided = true;
    const type = String(res.getHeader("content-type") ?? "");
    const len = Number(res.getHeader("content-length") ?? firstChunkBytes);
    if (res.getHeader("content-encoding") || res.getHeader("content-range") || res.statusCode === 204 || res.statusCode === 304
      || !COMPRESSIBLE.test(type) || len < MIN_BYTES) return;
    res.setHeader("Content-Encoding", "gzip");
    res.removeHeader("Content-Length");
    res.vary("Accept-Encoding");
    const etag = res.getHeader("etag");
    if (typeof etag === "string" && !etag.startsWith("W/")) res.setHeader("ETag", `W/${etag}`);
    gz = zlib.createGzip({ level: 5 });
    gz.on("data", (c: Buffer) => write(c));
    gz.on("drain", () => res.emit("drain")); // Rückstau an die Quelle (pipe) weitergeben
    gz.on("end", () => end());
  };
  const size = (c: unknown) => (typeof c === "string" || Buffer.isBuffer(c) ? Buffer.byteLength(c) : 0);

  const split = (a: unknown[]) => {
    const cb = a.find((x) => typeof x === "function") as (() => void) | undefined;
    const enc = typeof a[0] === "string" ? (a[0] as BufferEncoding) : undefined;
    return { cb, enc };
  };
  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (!decided) decide(size(chunk));
    if (!gz) return write(chunk, ...rest);
    const { cb, enc } = split(rest);
    const ok = gz.write(chunk as Buffer | string, enc ?? "utf8", cb);
    return ok;
  }) as typeof res.write;
  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    const chunkIsCb = typeof chunk === "function";
    if (!decided) decide(chunkIsCb ? 0 : size(chunk));
    if (!gz) return end(chunk, ...rest);
    const { cb, enc } = split(chunkIsCb ? [chunk] : rest);
    if (cb) res.once("finish", cb);
    if (typeof chunk === "string" || Buffer.isBuffer(chunk)) gz.write(chunk, enc ?? "utf8");
    gz.end();
    return res;
  }) as typeof res.end;
  // Bricht der Browser ab (z. B. Handy verliert die Verbindung), wird der Packer sofort freigegeben
  res.once("close", () => gz?.destroy());
  next();
}
