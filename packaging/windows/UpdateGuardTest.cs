// Prüft die Rückkehr zur letzten Version mit absichtlich kaputten Updates (ohne Windows).
using System;
using System.IO;

static class UpdateGuardTest
{
    static int failed;
    static void Check(bool ok, string what) { Console.WriteLine((ok ? "ok     " : "FEHLER ") + what); if (!ok) failed++; }
    static string Read(string f) { return File.ReadAllText(f).Trim(); }

    static string NewApp(string root, string version, string server)
    {
        string app = Path.Combine(root, "app");
        Directory.CreateDirectory(Path.Combine(app, "app", "dist"));
        File.WriteAllText(Path.Combine(app, "version.txt"), version);
        File.WriteAllText(Path.Combine(app, "OutreachBot.exe"), "exe-" + version);
        File.WriteAllText(Path.Combine(app, "app", "dist", "server.mjs"), server);
        return app;
    }

    static void Restore2(string snap, string app) { UpdateGuard.Restore(snap, app); }

    static int Main()
    {
        string root = Path.Combine(Path.GetTempPath(), "ob-guard-" + Guid.NewGuid().ToString("N"));
        string home = Path.Combine(root, "home");
        Directory.CreateDirectory(home);
        string app = NewApp(root, "0.4.10", "gut");

        // 1) Kopie der guten Version, danach "Update" auf eine kaputte Version
        UpdateGuard.Snapshot(app, home);
        UpdateGuard.WritePending(home, "0.4.10", "0.4.11");
        File.WriteAllText(Path.Combine(app, "version.txt"), "0.4.11");
        File.WriteAllText(Path.Combine(app, "app", "dist", "server.mjs"), "KAPUTT");
        File.WriteAllText(Path.Combine(app, "app", "neue-datei.txt"), "gibt es nur in 0.4.11");
        Directory.CreateDirectory(Path.Combine(app, "app", "neuer-ordner"));
        Check(Directory.Exists(UpdateGuard.SnapDir(home)), "Kopie der letzten Version liegt bereit");
        Check(Read(Path.Combine(UpdateGuard.SnapDir(home), "version.txt")) == "0.4.10", "Kopie enthält die alte Version");

        // 2) Start der kaputten Version: wird beobachtet, nach mehr als 3 Starts geht es zurück
        Check(UpdateGuard.OnStart(home, "0.4.11", 3) == "pruefen", "1. Start: wird beobachtet");
        Check(UpdateGuard.OnStart(home, "0.4.11", 3) == "pruefen", "2. Start: wird beobachtet");
        Check(UpdateGuard.OnStart(home, "0.4.11", 3) == "pruefen", "3. Start: wird beobachtet");
        Check(UpdateGuard.OnStart(home, "0.4.11", 3) == "zurueck", "4. Start: zurück zur alten Version");

        // 3) Rückkehr
        UpdateGuard.RunRestore(0x7fffffff, UpdateGuard.SnapDir(home), app, home, "0.4.11", null);
        Check(Read(Path.Combine(app, "version.txt")) == "0.4.10", "Programmordner hat wieder 0.4.10");
        Check(Read(Path.Combine(app, "app", "dist", "server.mjs")) == "gut", "kaputte Serverdatei ist ersetzt");
        Check(!File.Exists(Path.Combine(app, "app", "neue-datei.txt")), "Datei der neuen Version ist weg");
        Check(!Directory.Exists(Path.Combine(app, "app", "neuer-ordner")), "Ordner der neuen Version ist weg");
        Check(UpdateGuard.IsBlocked(home, "0.4.11"), "0.4.11 wird nicht noch einmal geholt");
        Check(!UpdateGuard.IsBlocked(home, "0.4.12"), "0.4.12 darf wieder kommen");
        Check(UpdateGuard.ReadPending(home) == null && !Directory.Exists(UpdateGuard.SnapDir(home)), "Marker und Kopie aufgeräumt");

        // 3b) Eine gesperrte Datei hält den Rest nicht auf, version.txt bleibt dann beim neuen Stand
        UpdateGuard.Snapshot(app, home);
        File.WriteAllText(Path.Combine(app, "version.txt"), "0.4.99");
        File.WriteAllText(Path.Combine(app, "app", "dist", "server.mjs"), "KAPUTT2");
        File.WriteAllText(Path.Combine(app, "OutreachBot.exe"), "exe-neu");
        bool threw = false;
        try { Restore2(UpdateGuard.SnapDir(home), app); } catch (IOException) { threw = true; }
        Check(!threw, "Rückspielen ohne Sperre gelingt");
        Check(Read(Path.Combine(app, "version.txt")) == "0.4.10" && Read(Path.Combine(app, "app", "dist", "server.mjs")) == "gut", "alles wieder da");
        UpdateGuard.Clear(home);

        // 4) Gutes Update: Marker weg, kein Rückweg
        UpdateGuard.Snapshot(app, home);
        UpdateGuard.WritePending(home, "0.4.10", "0.4.12");
        File.WriteAllText(Path.Combine(app, "version.txt"), "0.4.12");
        Check(UpdateGuard.OnStart(home, "0.4.12", 3) == "pruefen", "gutes Update wird beobachtet");
        UpdateGuard.Clear(home);
        Check(UpdateGuard.OnStart(home, "0.4.12", 3) == "keine", "bestätigtes Update: nichts mehr zu tun");

        // 5) Installer lief nie (Version unverändert): Marker wird verworfen, keine Rückkehr
        UpdateGuard.Snapshot(app, home);
        UpdateGuard.WritePending(home, "0.4.12", "0.4.13");
        Check(UpdateGuard.OnStart(home, "0.4.12", 3) == "keine", "Update nie eingespielt: kein Rückweg");
        Check(UpdateGuard.ReadPending(home) == null, "…und Marker aufgeräumt");

        // 6) Fehlende Kopie: kein Absturz, keine Rückkehr
        UpdateGuard.WritePending(home, "0.4.12", "0.4.14");
        Check(UpdateGuard.OnStart(home, "0.4.14", 3) == "keine", "ohne Kopie wird nichts zurückgespielt");

        // 7) Datenbank-Sicherung ohne Server, die drei neuesten bleiben
        string data = Path.Combine(root, "data");
        Directory.CreateDirectory(data);
        File.WriteAllText(Path.Combine(data, "outreach.db"), "daten");
        File.WriteAllText(Path.Combine(data, "outreach.db-wal"), "wal");
        File.WriteAllText(Path.Combine(data, "andere.txt"), "x");
        string last = null;
        for (int i = 0; i < 5; i++)
        {
            Directory.CreateDirectory(Path.Combine(home, "update-sicherungen", "vor-update-2000-01-0" + (i + 1) + "_00-00-00"));
        }
        last = UpdateGuard.CopyDatabase(data, home);
        Check(last != null && Read(Path.Combine(last, "outreach.db")) == "daten" && File.Exists(Path.Combine(last, "outreach.db-wal")), "Datenbank samt Zusatzdatei kopiert");
        Check(!File.Exists(Path.Combine(last, "andere.txt")), "nur Datenbankdateien kopiert");
        Check(Directory.GetDirectories(Path.Combine(home, "update-sicherungen")).Length == 3, "höchstens 3 Sicherungen bleiben");

        // 8) Gesunder Start setzt den Zähler zurück: häufiges Beenden in den ersten Minuten löst keinen Rückweg aus
        UpdateGuard.Snapshot(app, home);
        UpdateGuard.WritePending(home, "0.4.12", "0.4.15");
        File.WriteAllText(Path.Combine(app, "version.txt"), "0.4.15");
        Check(UpdateGuard.OnStart(home, "0.4.15", 3) == "pruefen", "1. Start nach Update");
        Check(UpdateGuard.OnStart(home, "0.4.15", 3) == "pruefen", "2. Start nach Update");
        UpdateGuard.ResetStarts(home);
        Check(UpdateGuard.ReadPending(home).Starts == 0, "Zähler nach gesundem Start auf 0");
        for (int i = 0; i < 3; i++) UpdateGuard.OnStart(home, "0.4.15", 3);
        Check(UpdateGuard.OnStart(home, "0.4.15", 3) == "zurueck", "dauerhaft kaputt: trotzdem Rückweg");
        UpdateGuard.Clear(home);

        // 9) Kein Datenordner: keine Sicherung, kein Absturz
        Check(UpdateGuard.CopyDatabase(Path.Combine(root, "gibt-es-nicht"), home) == null, "ohne Datenordner kein Absturz");

        Directory.Delete(root, true);
        Console.WriteLine(failed == 0 ? "ALLES OK" : failed + " FEHLER");
        return failed == 0 ? 0 : 1;
    }
}
