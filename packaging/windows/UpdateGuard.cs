// Update-Sicherheit: Kopie der letzten Version, Datensicherung, Rückkehr bei kaputtem Update.
// Bewusst ohne Oberfläche, damit es sich ohne Windows testen lässt (packaging/windows/test-update-guard.sh).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;

static class UpdateGuard
{
    public class Pending { public string From; public string To; public int Starts; }

    const string PendingName = "update-pending.txt";   // läuft ein Update, das noch nicht als gut gilt?
    const string SnapName = "vorversion";               // Kopie des Programmordners vor dem Update
    const string BlockedName = "update-blocked.txt";    // Version, die nicht lief: wird nicht noch einmal geholt
    const string NoticeName = "rollback-notice.txt";    // Hinweis für den nächsten Start

    public static string SnapDir(string home) { return Path.Combine(home, SnapName); }

    // ---- Kopie der letzten Version ----

    public static void Snapshot(string appDir, string home)
    {
        string tmp = SnapDir(home) + ".tmp";
        DeleteDir(tmp);
        CopyDir(appDir, tmp);
        DeleteDir(SnapDir(home));
        Directory.Move(tmp, SnapDir(home));
    }

    // Spiegelt die Kopie zurück in den Programmordner (Dateien, die nicht dazugehören, verschwinden).
    // Eine gesperrte Datei hält den Rest nicht auf; der Fehler wird am Ende gemeldet.
    public static void Restore(string snap, string app)
    {
        if (!Directory.Exists(snap)) throw new DirectoryNotFoundException("Keine Kopie der letzten Version: " + snap);
        List<string> errors = new List<string>();
        Mirror(snap, app, errors);
        if (errors.Count > 0) throw new IOException(errors.Count + " Datei(en) nicht zurückgespielt, z. B. " + errors[0]);
    }

    static void Try(List<string> errors, string what, Action act)
    {
        try { Retry(act); } catch (Exception e) { errors.Add(what + " (" + e.Message + ")"); }
    }

    static void Mirror(string from, string to, List<string> errors)
    {
        Directory.CreateDirectory(to);
        HashSet<string> keep = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        List<string> files = new List<string>(Directory.GetFiles(from));
        // version.txt zuletzt: bricht der Rückweg ab, nennt sie weiter die neue Version, und der nächste Start versucht es noch einmal
        files.Sort(delegate (string x, string y)
        {
            int ax = Path.GetFileName(x) == "version.txt" ? 1 : 0, ay = Path.GetFileName(y) == "version.txt" ? 1 : 0;
            return ax != ay ? ax - ay : string.CompareOrdinal(x, y);
        });
        foreach (string d in Directory.GetDirectories(from))
        {
            string name = Path.GetFileName(d);
            keep.Add(name);
            Mirror(d, Path.Combine(to, name), errors);
        }
        foreach (string f in files)
        {
            string name = Path.GetFileName(f), src = f, dst = Path.Combine(to, name);
            keep.Add(name);
            Try(errors, dst, delegate { File.Copy(src, dst, true); });
        }
        foreach (string f in Directory.GetFiles(to))
            if (!keep.Contains(Path.GetFileName(f))) { string x = f; Try(errors, x, delegate { File.Delete(x); }); }
        foreach (string d in Directory.GetDirectories(to))
            if (!keep.Contains(Path.GetFileName(d))) { string x = d; Try(errors, x, delegate { DeleteDir(x); }); }
    }

    static void CopyDir(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (string f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)), true);
        foreach (string d in Directory.GetDirectories(from)) CopyDir(d, Path.Combine(to, Path.GetFileName(d)));
    }

    static void DeleteDir(string d)
    {
        if (!Directory.Exists(d)) return;
        Retry(delegate { Directory.Delete(d, true); });
    }

    // Dateien sind kurz nach dem Beenden manchmal noch gesperrt (Virenscanner, ausklingender Prozess): bis zu 10 Sekunden
    static void Retry(Action act)
    {
        for (int i = 0; ; i++)
        {
            try { act(); return; }
            catch (IOException) { if (i >= 20) throw; }
            catch (UnauthorizedAccessException) { if (i >= 20) throw; }
            Thread.Sleep(500);
        }
    }

    // ---- Marker: ein Update läuft, ist aber noch nicht als gut bestätigt ----

    public static void WritePending(string home, string from, string to)
    {
        File.WriteAllText(Path.Combine(home, PendingName), "from=" + from + "\nto=" + to + "\nstarts=0\n", Encoding.UTF8);
    }

    public static Pending ReadPending(string home)
    {
        try
        {
            Pending p = new Pending();
            foreach (string line in File.ReadAllLines(Path.Combine(home, PendingName)))
            {
                int eq = line.IndexOf('=');
                if (eq < 0) continue;
                string k = line.Substring(0, eq), v = line.Substring(eq + 1).Trim();
                if (k == "from") p.From = v;
                else if (k == "to") p.To = v;
                else if (k == "starts") int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out p.Starts);
            }
            return string.IsNullOrEmpty(p.To) ? null : p;
        }
        catch { return null; }
    }

    // Zählt jeden Start der neuen Version. Kommt sie nie bis "gut", gibt es nach 3 Starts den Rückweg.
    public static int CountStart(string home, Pending p)
    {
        p.Starts++;
        File.WriteAllText(Path.Combine(home, PendingName),
            "from=" + p.From + "\nto=" + p.To + "\nstarts=" + p.Starts.ToString(CultureInfo.InvariantCulture) + "\n", Encoding.UTF8);
        return p.Starts;
    }

    // Die neue Version hat geantwortet: die Starts davor zählen nicht mehr (sonst löst häufiges Beenden
    // und Starten in den ersten Minuten fälschlich den Rückweg aus)
    public static void ResetStarts(string home)
    {
        try
        {
            Pending p = ReadPending(home);
            if (p == null || p.Starts == 0) return;
            File.WriteAllText(Path.Combine(home, PendingName),
                "from=" + p.From + "\nto=" + p.To + "\nstarts=0\n", Encoding.UTF8);
        }
        catch (Exception) { /* der Zähler bleibt eben stehen */ }
    }

    // Die neue Version läuft: Marker und Kopie werden nicht mehr gebraucht
    public static void Clear(string home)
    {
        try { File.Delete(Path.Combine(home, PendingName)); } catch { }
        try { DeleteDir(SnapDir(home)); } catch { }
    }

    // Was soll beim Start geschehen? "keine", "pruefen" (neue Version beobachten) oder "zurueck".
    public static string OnStart(string home, string runningVersion, int maxStarts)
    {
        Pending p = ReadPending(home);
        if (p == null) return "keine";
        // Das Update wurde nie eingespielt oder inzwischen von Hand ersetzt: nichts zu beobachten
        if (runningVersion != p.To || !Directory.Exists(SnapDir(home))) { Clear(home); return "keine"; }
        return CountStart(home, p) > maxStarts ? "zurueck" : "pruefen";
    }

    // ---- Versionen, die nicht liefen ----

    public static void Block(string home, string version)
    {
        File.WriteAllText(Path.Combine(home, BlockedName), version, Encoding.UTF8);
    }

    public static bool IsBlocked(string home, string version)
    {
        try { return File.ReadAllText(Path.Combine(home, BlockedName)).Trim() == version; }
        catch { return false; }
    }

    public static void SetNotice(string home, string text) { File.WriteAllText(Path.Combine(home, NoticeName), text, Encoding.UTF8); }

    public static string TakeNotice(string home)
    {
        string f = Path.Combine(home, NoticeName);
        try
        {
            if (!File.Exists(f)) return null;
            string t = File.ReadAllText(f, Encoding.UTF8).Trim();
            File.Delete(f);
            return t;
        }
        catch { return null; }
    }

    // ---- Datensicherung, wenn der Server selbst nicht antwortet ----
    // Kopiert die Datenbankdateien; die drei neuesten Kopien bleiben liegen.
    public static string CopyDatabase(string dataDir, string home)
    {
        if (!Directory.Exists(dataDir)) return null;
        string root = Path.Combine(home, "update-sicherungen");
        string dest = Path.Combine(root, "vor-update-" + DateTime.Now.ToString("yyyy-MM-dd_HH-mm-ss", CultureInfo.InvariantCulture));
        Directory.CreateDirectory(dest);
        int n = 0;
        foreach (string f in Directory.GetFiles(dataDir, "outreach.db*"))
        {
            File.Copy(f, Path.Combine(dest, Path.GetFileName(f)), true);
            n++;
        }
        if (n == 0) { DeleteDir(dest); return null; }
        string[] all = Directory.GetDirectories(root, "vor-update-*");
        Array.Sort(all, StringComparer.Ordinal);
        for (int i = 0; i < all.Length - 3; i++) DeleteDir(all[i]);
        return dest;
    }

    // ---- Der Rückweg selbst ----
    // Läuft in einer Kopie von OutreachBot.exe (die echte Datei ist gesperrt, solange sie läuft).

    // Beendet übrig gebliebene node.exe aus dem Programmordner (sie sperren node.exe und die Serverdateien).
    public static void KillStrays(string app)
    {
        string prefix = app.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
        foreach (Process p in Process.GetProcessesByName("node"))
        {
            try
            {
                string path = p.MainModule.FileName;
                if (path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); }
            }
            catch (Exception) { /* fremder oder schon beendeter Prozess */ }
            finally { p.Dispose(); }
        }
    }

    // beforeStart: gibt z. B. die Sperre gegen Doppelstart frei, bevor der Bot wieder anläuft (darf null sein).
    // Scheitert das Zurückspielen (gesperrte Dateien), startet der Bot trotzdem; Marker und Kopie bleiben liegen,
    // dann versucht der nächste Start den Rückweg noch einmal.
    public static void RunRestore(int pid, string snap, string app, string home, string failedVersion, Action beforeStart)
    {
        try { using (Process p = Process.GetProcessById(pid)) p.WaitForExit(120000); } catch (ArgumentException) { }
        Exception err = null;
        try { KillStrays(app); Restore(snap, app); }
        catch (Exception)
        {
            // Noch gesperrte Dateien (Virenscanner, ausklingender Server): ein zweiter Anlauf nach kurzer Pause
            Thread.Sleep(5000);
            try { KillStrays(app); Restore(snap, app); } catch (Exception e) { err = e; }
        }
        if (err == null)
        {
            if (!string.IsNullOrEmpty(failedVersion)) Block(home, failedVersion);
            try { File.Delete(Path.Combine(home, PendingName)); } catch { }
            try { DeleteDir(snap); } catch { }
        }
        if (beforeStart != null) beforeStart();
        string exe = Path.Combine(app, "OutreachBot.exe");
        if (File.Exists(exe))
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe, "--autostart");
                psi.UseShellExecute = false;
                using (Process.Start(psi)) { }
            }
            catch (Exception) { /* beim nächsten Anmelden startet er ohnehin von selbst */ }
        }
        if (err != null) throw err;
    }
}
