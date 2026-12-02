// Verschlüsselung der Zugangsdaten in der Sicherung (AES-256-GCM aus Node-Bordmitteln).
// Der Schlüssel liegt nur auf diesem Laptop (Datei außerhalb der Sicherung) und wird beim ersten Sichern selbst erzeugt.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db.ts";

export const KEY_FILE = "sicherung-schluessel.txt";
const MAGIC = Buffer.from("OBE1");

export class KeyNeededError extends Error {
  constructor(wrong = false) {
    super(wrong
      ? "Der Wiederherstellungs-Schlüssel passt nicht zu dieser Sicherung. Bitte prüfe ihn auf Tippfehler."
      : "Diese Sicherung ist geschützt. Bitte gib den Wiederherstellungs-Schlüssel von deinem alten Laptop ein.");
  }
}

/** 64 Hex-Zeichen in Achtergruppen, damit man ihn abschreiben kann. */
export const formatKey = (k: Buffer) => k.toString("hex").replace(/(.{8})(?=.)/g, "$1-");

export function parseKey(text: string): Buffer | null {
  const hex = text.replace(/[\s-]/g, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, "hex") : null;
}

export const keyId = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 12);

const keyPath = () => path.join(DATA_DIR, KEY_FILE);

export function loadKey(): Buffer | null {
  if (!existsSync(keyPath())) return null;
  return parseKey(readFileSync(keyPath(), "utf8"));
}

export function saveKey(k: Buffer): void {
  writeFileSync(keyPath(), formatKey(k) + "\n", { mode: 0o600 });
  try { chmodSync(keyPath(), 0o600); } catch { /* Windows */ }
}

/** Vorhandenen Schlüssel nehmen oder beim ersten Mal einen neuen anlegen. */
export function ensureKey(): Buffer {
  const k = loadKey();
  if (k) return k;
  const n = randomBytes(32);
  saveKey(n);
  return n;
}

export function encrypt(key: Buffer, data: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

export function decrypt(key: Buffer, blob: Buffer): Buffer {
  if (blob.length < 32 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error("Diese Sicherung ist beschädigt. Bitte wähle eine ältere Sicherung.");
  try {
    const d = createDecipheriv("aes-256-gcm", key, blob.subarray(4, 16));
    d.setAuthTag(blob.subarray(16, 32));
    return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
  } catch { throw new KeyNeededError(true); }
}
