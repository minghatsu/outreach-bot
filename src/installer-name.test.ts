import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Der Installer zeigt den Namen Tria. Kennungen, Dateinamen und Datenordner bleiben gleich,
// sonst erkennt ein laufendes Programm das Update nicht mehr oder die Daten gingen verloren.
const iss = readFileSync(new URL("../packaging/windows/installer.iss", import.meta.url), "utf8");
const cs = readFileSync(new URL("../packaging/windows/OutreachBot.cs", import.meta.url), "utf8");
const bild = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(iss)?.[1];

test("Installer zeigt Tria als Namen", () => {
  assert.equal(bild("AppName"), "Tria");
  assert.equal(bild("UninstallDisplayName"), "Tria");
  assert.match(iss, /Name: "\{autoprograms\}\\Tria"/);
  assert.match(iss, /Name: "\{autoprograms\}\\Tria beenden"/);
  assert.match(iss, /Name: "\{autodesktop\}\\Tria"/);
  assert.match(iss, /Name: "\{userstartup\}\\Tria"/);
});

test("Kennung, Programmordner und Dateinamen bleiben unverändert (Auto-Update)", () => {
  assert.equal(bild("AppId"), "{{3C5DAAB0-9C29-4F64-B34B-FE57110F11A5}");
  assert.equal(bild("DefaultDirName"), "{localappdata}\\Programs\\Outreach-Bot");
  assert.equal(bild("OutputBaseFilename"), "OutreachBot-Setup-{#AppVersion}");
  assert.equal(bild("SetupMutex"), "OutreachBotSetup");
  // Das laufende Programm sucht genau diese Update-Datei
  assert.match(cs, /"OutreachBot-Setup-" \+ tag\.Groups\[1\]\.Value \+ "\.exe"/);
  assert.ok(!/Name: "\{app\}\\OutreachBot\.exe"/.test(iss) && iss.includes('{app}\\OutreachBot.exe'));
});

test("Mail-Registrierung behält ihre Schlüssel, nur der Anzeigename ändert sich", () => {
  assert.match(iss, /Software\\Clients\\Mail\\Outreach-Bot"; ValueType: string; ValueData: "Tria"/);
  assert.match(iss, /Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Tria"/);
  assert.match(iss, /ValueName: "Outreach-Bot"; ValueData: "Software\\Clients\\Mail\\Outreach-Bot\\Capabilities"/);
  assert.match(iss, /Software\\Classes\\OutreachBot\.mailto/);
});

test("Alte Verknüpfungen werden beim Update entfernt, Daten bleiben unberührt", () => {
  const del = /\[InstallDelete\]([\s\S]*?)\n\[/.exec(iss)?.[1] ?? "";
  for (const alt of ["{autoprograms}\\Outreach-Bot.lnk", "{autoprograms}\\Outreach-Bot beenden.lnk",
    "{autodesktop}\\Outreach-Bot.lnk", "{userstartup}\\Outreach-Bot.lnk"]) {
    assert.ok(del.includes(`Type: files; Name: "${alt}"`), alt);
  }
  // Gelöscht wird nur im Programmordner (app, node) und nur einzelne .lnk-Dateien; nie der Datenordner
  const ziele = [...del.matchAll(/^Type: (\S+); Name: "([^"]+)"/gm)].map((m) => ({ art: m[1], name: m[2] }));
  for (const z of ziele) {
    assert.ok(z.name.startsWith("{app}\\") || z.name.endsWith(".lnk"), z.name);
    assert.ok(!/OutreachBot(?!\.)|LocalAppData|\.env|\.db/i.test(z.name.replace("OutreachBot.exe", "")), z.name);
    if (z.art === "files") assert.ok(z.name.endsWith(".lnk"), z.name);
  }
  assert.ok(!iss.includes("{localappdata}\\OutreachBot"), "Datenordner wird nirgends angefasst");
});

test("Programm findet seine Daten weiter im Ordner OutreachBot", () => {
  assert.match(cs, /"OutreachBot"/);
  assert.match(cs, /const string MutexName = @"Local\\OutreachBot\.Instance"/);
});
