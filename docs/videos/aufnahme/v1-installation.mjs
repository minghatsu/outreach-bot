import { record } from "./lib.mjs";
await record("1-installation", { outDir: process.argv[2], run: async (a) => {
  await a.go("/settings.html", 500);
  await a.card("1", "Installation", "Der Bot läuft als eigenes Programm\nauf deinem Windows-PC.", 3200);
  await a.card("1", "Herunterladen", "Auf der Release-Seite auf GitHub die Datei\nOutreachBot-Setup-….exe laden.", 3800);
  await a.card("2", "Doppelklick", "Meldet Windows „Der Computer wurde geschützt“:\nWeitere Informationen, dann Trotzdem ausführen.", 4200);
  await a.card("3", "Installieren", "Häkchen für Desktop-Symbol und Autostart lassen.\nAdministratorrechte brauchst du nicht.", 3800);
  await a.card("4", "Programmfenster", "Der Bot hat ein eigenes Fenster ohne Adressleiste.\nSchließen beendet ihn nicht: Kampagnen laufen weiter.", 4200);
  await a.cap("Beim ersten Start: Einstellungen, Karte „Verbindungen“.", 3000);
  await a.move("text=Browser öffnen und anmelden").catch(() => {});
  await a.cap("Dort meldest du dich einmal bei LinkedIn an. Die Anmeldung bleibt gespeichert.", 3800);
  await a.cap("E-Mail-Postfächer trägst du hier ein, mit Test vor dem Speichern.", 3800);
  await a.uncap();
  await a.card("5", "Rechner an lassen", "Der Rechner darf nicht schlafen, der Bildschirm schon.\nUpdates holt sich der Bot selbst.", 4200);
}});
