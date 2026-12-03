// Hilfsprogramm für restore-drill.test.ts: läuft als eigener Prozess mit eigenem Datenordner (DATA_DIR),
// so wie der Bot auf einem frischen Laptop. Nur Testdaten, nichts wird gesendet.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const mode = process.argv[2];
const dir = process.env.DATA_DIR!;
if (!/outreach-drill|\.test-data/.test(dir)) throw new Error("DATA_DIR muss ein Übungsordner sein");
const { db, setSetting, DATA_DIR } = await import("../db.ts");
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

/** Zahl und Inhalt jeder Tabelle (außer reinen Sicherungs-Merkern) sowie aller gesicherten Dateien. */
function fingerprint() {
  const tables: Record<string, { rows: number; hash: string }> = {};
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  for (const t of names) {
    const rows = (db.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[]).map((r) => JSON.stringify(r)).sort();
    tables[t] = { rows: rows.length, hash: sha(rows.join("\n")) };
  }
  delete tables.settings; // Einstellungen separat, ohne den Sicherungsstatus (ändert sich bei jeder Sicherung)
  const settings = (db.prepare("SELECT key, value FROM settings WHERE key != 'backupState' ORDER BY key").all() as { key: string; value: string }[]).map((r) => `${r.key}=${r.value}`);
  const files: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(DATA_DIR, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { if (["Eigene Designs", "mail-outbox", "accounts"].includes(e.name) || rel) walk(r); }
      else if (!e.name.startsWith("outreach.db")) files[r.replaceAll("\\", "/")] = sha(readFileSync(path.join(DATA_DIR, r)));
    }
  };
  for (const e of readdirSync(DATA_DIR, { withFileTypes: true })) {
    if (e.isFile() && !e.name.startsWith("outreach.db") && e.name !== "sicherung-schluessel.txt") files[e.name] = sha(readFileSync(path.join(DATA_DIR, e.name)));
    else if (e.isDirectory() && ["Eigene Designs", "mail-outbox"].includes(e.name)) walk(e.name);
    else if (e.isDirectory() && e.name === "accounts") {
      for (const a of readdirSync(path.join(DATA_DIR, "accounts"))) {
        const f = path.join("accounts", a, "linkedin-session.json");
        if (existsSync(path.join(DATA_DIR, f))) files[f.replaceAll("\\", "/")] = sha(readFileSync(path.join(DATA_DIR, f)));
      }
    }
  }
  return { tables, settings: sha(settings.join("\n")), files };
}

if (mode === "seed") {
  const n = Number(process.argv[3] ?? 500);
  setSetting("limits", { daily: 40, note: "Übung" });
  setSetting("aiKey", "geheim-nur-test");
  setSetting("mailAccounts", [{ user: "test@beispiel.test", pass: "KLARTEXT-PASSWORT-TEST", provider: "ionos", fromName: "Test", dailyLimit: 20 }]);
  setSetting("apiKeys", { ANTHROPIC_API_KEY: "KLARTEXT-SCHLUESSEL-TEST" });
  const ins = db.prepare("INSERT INTO contacts (first_name,last_name,company,linkedin_url,email,tags) VALUES (?,?,?,?,?,?)");
  db.exec("BEGIN");
  for (let i = 0; i < n; i++) ins.run(`Vorname${i}`, `Nachname${i}`, `Firma ${i % 40}`, `https://www.linkedin.com/in/uebung-${i}`, `kontakt${i}@beispiel.test`, i % 3 ? "kalt" : "messe");
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Übung', ?)").run(JSON.stringify([{ type: "message", text: "Hallo {{firstName}}" }])).lastInsertRowid);
  for (let i = 1; i <= Math.min(n, 200); i++) {
    db.prepare("INSERT INTO enrollments (campaign_id, contact_id, step_index, state) VALUES (?,?,?,?)").run(k, i, i % 2, i % 5 ? "active" : "replied");
    db.prepare("INSERT INTO contact_notes (contact_id, body) VALUES (?,?)").run(i, `Notiz ${i} mit Umlauten äöüß 😀`);
  }
  db.prepare("INSERT INTO accounts (id, name) VALUES (2, 'Zweites Konto')").run();
  db.exec("COMMIT");
  writeFileSync(path.join(DATA_DIR, "linkedin-session.json"), JSON.stringify({ cookies: [{ name: "li_at", value: "test" }] }));
  mkdirSync(path.join(DATA_DIR, "Eigene Designs"), { recursive: true });
  writeFileSync(path.join(DATA_DIR, "Eigene Designs", "mein-design.html"), "<h1>Mein Design</h1>");
  mkdirSync(path.join(DATA_DIR, "mail-outbox"), { recursive: true });
  writeFileSync(path.join(DATA_DIR, "mail-outbox", "1.eml"), "Subject: Test\n\nText");
  mkdirSync(path.join(DATA_DIR, "accounts", "2", "browser-profile"), { recursive: true });
  writeFileSync(path.join(DATA_DIR, "accounts", "2", "linkedin-session.json"), "{\"zweites\":true}");
  writeFileSync(path.join(DATA_DIR, "accounts", "2", "browser-profile", "gross.bin"), "nicht sichern");
  console.log(JSON.stringify(fingerprint()));
} else if (mode === "backup") {
  const { runBackup } = await import("./backup.ts");
  console.log(JSON.stringify(await runBackup()));
} else if (mode === "restore") {
  const { prepareRestore, listBackups } = await import("./backup.ts");
  const b = listBackups().find((x) => !x.name.endsWith("-vorher"));
  if (!b) throw new Error("Keine Sicherung im Datenordner gefunden");
  await prepareRestore(b.target, b.name, process.argv[3]); // optional: Wiederherstellungs-Schlüssel (neuer Laptop)
  console.log(JSON.stringify({ vorbereitet: b.name }));
} else if (mode === "fingerprint") {
  console.log(JSON.stringify(fingerprint()));
} else if (mode === "open") {
  // zeigt nur, dass die eingespielte Datenbank mit dem heutigen Programm geöffnet werden kann
  console.log(JSON.stringify({ integrity: (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, size: statSync(path.join(DATA_DIR, "outreach.db")).size }));
}
