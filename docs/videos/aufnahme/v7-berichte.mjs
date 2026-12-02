import { record } from "./lib.mjs";
await record("7-berichte-und-kontaktpflege", { outDir: process.argv[2], run: async (a) => {
  await a.go("/reports.html");
  await a.card("7", "Berichte und Kontaktpflege", "Zahlen im Blick und Kontakte in Ordnung,\nohne dass du etwas tun musst.", 3600);
  await a.cap("Jeden Montag entsteht der Wochenbericht von selbst und kommt aufs Handy.", 3600);
  await a.cap("Antworten, Annahmequote, Termine und Fehler im Vergleich zur Vorwoche.", 3600);
  await a.move("text=PDF >> nth=0");
  await a.cap("Oben lädst du den Bericht als PDF oder als CSV für Excel.", 3600);
  await a.click("text=Kampagnenvergleich", 1200);
  await a.cap("Der Kampagnenvergleich zeigt alle Kampagnen nebeneinander, für 7, 30 oder 90 Tage.", 4000);
  await a.uncap();
  await a.go("/settings.html");
  await a.click("text=Kontaktpflege >> nth=0", 1300);
  await a.cap("Kontaktpflege: Der Bot holt Profildaten nach der Annahme und setzt Status selbst.", 4000);
  await a.cap("Veraltete Kontakte werden nur markiert, nie gelöscht. Eigene Status bleiben.", 3800);
  await a.uncap();
  await a.card("✓", "Alles unter Kontrolle", "Berichte als PDF oder CSV,\nKontaktpflege nach deinen Regeln.", 3600);
}});
