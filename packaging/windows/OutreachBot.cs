// Tria für Windows: startet den Server unsichtbar im Hintergrund, zeigt ein Symbol
// im Infobereich (neben der Uhr) und öffnet die Oberfläche in einem eigenen Programmfenster.
//
// Bewusst C# 5, damit es mit dem csc.exe aus .NET Framework 4 baut, das auf jedem Windows liegt.
//
// Aufruf:
//   OutreachBot.exe              starten (läuft er schon: nur Oberfläche öffnen)
//   OutreachBot.exe --autostart  starten ohne Programmfenster (Autostart mit Windows)
//   OutreachBot.exe --quit       laufenden Tria beenden (für Installer und Startmenü)
using System;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Tria")]
[assembly: AssemblyProduct("Tria")]
[assembly: AssemblyDescription("Tria")]
[assembly: AssemblyCompany("Tria")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Program
{
    const string Title = "Tria";
    const string MutexName = @"Local\OutreachBot.Instance";
    const string OpenEventName = @"Local\OutreachBot.Open";
    const string QuitEventName = @"Local\OutreachBot.Quit";
    const string MailtoEventName = @"Local\OutreachBot.Mailto";

    static string appDir;    // Programmordner (wird bei Updates überschrieben)
    static string homeDir;   // %LOCALAPPDATA%\OutreachBot (bleibt bei Updates erhalten)
    static string envPath;
    static string dataDir;
    static string logPath;
    static int port = 3000;
    static string token;

    static Process node;
    static EventWaitHandle openEvent;
    static EventWaitHandle quitEvent;
    static EventWaitHandle mailtoEvent;
    static string pendingMailto;     // mailto:-Link, mit dem der Start erfolgte
    static string lastToastUrl;      // wohin ein Klick auf die letzte Meldung führt
    static NotifyIcon tray;
    static Control ui;
    static readonly object logLock = new object();
    static volatile bool quitting;
    static DateTime restartWindowStart = DateTime.MinValue;
    static int restartsInWindow;

    [STAThread]
    static void Main(string[] args)
    {
        bool autostart = Array.IndexOf(args, "--autostart") >= 0;
        bool quit = Array.IndexOf(args, "--quit") >= 0;
        string mailto = null;
        foreach (string a in args) if (a.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)) mailto = a;

        // Hilfsprozess für den Rückweg: eine Kopie dieser Datei, die den Programmordner zurückspielt
        if (args.Length >= 6 && args[0] == "--rollback")
        {
            // Der Helfer hält die Sperre gegen Doppelstart, bis der Programmordner zurückgespielt ist
            Mutex held = new Mutex(false, MutexName);
            try { held.WaitOne(130000); } catch (AbandonedMutexException) { }
            try
            {
                UpdateGuard.RunRestore(int.Parse(args[1]), args[2], args[3], args[4], args[5],
                    delegate { try { held.ReleaseMutex(); } catch { } });
            }
            catch (Exception e)
            {
                try { File.AppendAllText(Path.Combine(args[4], "logs", "outreach-bot.log"), "Rückkehr zur alten Version fehlgeschlagen: " + e.Message + "\r\n"); } catch { }
            }
            return;
        }

        bool createdNew;
        Mutex mutex = new Mutex(true, MutexName, out createdNew);
        if (!createdNew)
        {
            // Es läuft schon Tria: ihm Bescheid geben und selbst gleich wieder gehen.
            // Beim Autostart nichts tun, damit sich kein Fenster öffnet.
            if (autostart && !quit) return;
            // Der laufenden Instanz erlauben, das Programmfenster nach vorne zu holen
            AllowSetForegroundWindow(ASFW_ANY);
            if (mailto != null)
            {
                try
                {
                    string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OutreachBot");
                    Directory.CreateDirectory(dir);
                    File.WriteAllText(Path.Combine(dir, "mailto.txt"), mailto, Encoding.UTF8);
                }
                catch { }
                SignalOther(MailtoEventName);
                return;
            }
            SignalOther(quit ? QuitEventName : OpenEventName);
            if (quit) WaitForExit(mutex);
            return;
        }
        if (quit)
        {
            mutex.ReleaseMutex();
            return;
        }

        // Gleich nach dem Mutex anlegen, damit ein "--quit" auch während des Starts ankommt
        openEvent = new EventWaitHandle(false, EventResetMode.AutoReset, OpenEventName);
        quitEvent = new EventWaitHandle(false, EventResetMode.AutoReset, QuitEventName);
        mailtoEvent = new EventWaitHandle(false, EventResetMode.AutoReset, MailtoEventName);
        pendingMailto = mailto;
        try { SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); } catch { } // Windows meldet: neue Programmzuordnungen (Mail-Handler)
        try
        {
            Run(autostart);
        }
        catch (Exception e)
        {
            MessageBox.Show("Tria konnte nicht starten:\n\n" + e.Message, Title,
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }

    static void SignalOther(string name)
    {
        // Die andere Instanz legt die Ereignisse direkt nach dem Start an; kurz darauf warten
        for (int i = 0; i < 50; i++)
        {
            try
            {
                using (EventWaitHandle ev = EventWaitHandle.OpenExisting(name)) ev.Set();
                return;
            }
            catch (WaitHandleCannotBeOpenedException)
            {
                Thread.Sleep(200);
            }
        }
    }

    static void WaitForExit(Mutex mutex)
    {
        try
        {
            if (mutex.WaitOne(120000)) mutex.ReleaseMutex();
        }
        catch (AbandonedMutexException)
        {
            // Die andere Instanz ist beendet
        }
    }

    static void Run(bool autostart)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        appDir = Path.GetDirectoryName(Application.ExecutablePath);
        homeDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OutreachBot");
        envPath = Path.Combine(homeDir, ".env");
        dataDir = Path.Combine(homeDir, "data");
        string logDir = Path.Combine(homeDir, "logs");
        logPath = Path.Combine(logDir, "outreach-bot.log");
        Directory.CreateDirectory(dataDir);
        Directory.CreateDirectory(logDir);
        RotateLog(false);

        // Beim ersten Start die Vorlage als .env anlegen
        if (!File.Exists(envPath))
        {
            string example = Path.Combine(appDir, "app", ".env.example");
            if (File.Exists(example)) File.Copy(example, envPath);
        }
        port = ReadPort();
        token = NewToken();

        ui = new Control();
        ui.CreateControl();
        // Handle sicher anlegen, damit BeginInvoke aus anderen Threads funktioniert
        IntPtr unused = ui.Handle;

        tray = new NotifyIcon();
        tray.Text = Title;
        tray.Icon = LoadIcon();
        tray.ContextMenuStrip = BuildMenu();
        tray.DoubleClick += delegate { OpenUi("/", false); };
        tray.Visible = true;

        StartListener(openEvent, delegate { OpenUi("/", false); });
        StartListener(quitEvent, delegate { Quit(); });
        StartListener(mailtoEvent, delegate { OpenMailtoFromFile(); });
        tray.BalloonTipClicked += delegate { if (lastToastUrl != null) OpenUi(lastToastUrl, true); };
        Microsoft.Win32.SystemEvents.SessionEnding += delegate { Quit(); };

        string notice = UpdateGuard.TakeNotice(homeDir);
        if (notice != null) { WriteLog(notice); tray.ShowBalloonTip(15000, Title, notice, ToolTipIcon.Warning); }
        // Nach einem Update: läuft die neue Version nicht, kehrt der Bot zur letzten guten zurück
        string guard = UpdateGuard.OnStart(homeDir, VersionText(), 3);
        guarding = guard == "pruefen";
        // Gelingt der Rückweg nicht, läuft die neue Version eben weiter, statt dass der Bot gar nicht startet
        if (guard == "zurueck")
        {
            if (Rollback("Die neue Version startete dreimal nicht bis zum Ende.")) return;
            UpdateGuard.Clear(homeDir);
        }

        StartNode(!autostart, false);
        StartUpdater();
        StartNotifier();
        Application.Run();
        tray.Visible = false;
        tray.Dispose();
    }

    static Icon LoadIcon()
    {
        try
        {
            return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            return SystemIcons.Application;
        }
    }

    static ContextMenuStrip BuildMenu()
    {
        ContextMenuStrip m = new ContextMenuStrip();
        ToolStripItem open = m.Items.Add("Tria öffnen", null, delegate { OpenUi("/", false); });
        open.Font = new Font(open.Font, FontStyle.Bold);
        ToolStripItem ver = m.Items.Add("Version " + VersionText());
        ver.Enabled = false;
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Zugangsdaten (.env) bearbeiten", null, delegate { EditEnv(); });
        m.Items.Add("Protokoll anzeigen", null, delegate { Shell("notepad.exe", Quote(logPath)); });
        m.Items.Add("Datenordner öffnen", null, delegate { Shell("explorer.exe", Quote(homeDir)); });
        m.Items.Add("Eigene Designs öffnen", null, delegate { OpenDesigns(); });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Als Standard-Mailprogramm festlegen", null, delegate { Shell("ms-settings:defaultapps", null); });
        m.Items.Add("Nach Updates suchen", null, delegate { CheckForUpdateAsync(true); });
        m.Items.Add("Neu starten", null, delegate { Restart(); });
        m.Items.Add("Beenden", null, delegate { Quit(); });
        return m;
    }

    // Ordner für eigene Bilder der Oberfläche (z. B. Freepik), siehe src/designs/routes.ts
    static void OpenDesigns()
    {
        string d = Path.Combine(dataDir, "Eigene Designs");
        try { Directory.CreateDirectory(d); } catch { }
        Shell("explorer.exe", Quote(d));
    }

    static void StartListener(EventWaitHandle ev, MethodInvoker action)
    {
        Thread t = new Thread(delegate ()
        {
            while (true)
            {
                ev.WaitOne();
                try { ui.BeginInvoke(action); } catch (InvalidOperationException) { return; }
            }
        });
        t.IsBackground = true;
        t.Start();
    }

    // ---- Server (node.exe) ----

    static void StartNode(bool openWindow, bool reload)
    {
        port = ReadPort();
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = Path.Combine(appDir, "node", "node.exe");
        psi.Arguments = "--disable-warning=ExperimentalWarning dist\\server.mjs";
        psi.WorkingDirectory = Path.Combine(appDir, "app");
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        // PORT ausdrücklich setzen, damit Server und Starter sicher denselben Port nutzen
        psi.EnvironmentVariables["PORT"] = port.ToString();
        psi.EnvironmentVariables["DATA_DIR"] = dataDir;
        psi.EnvironmentVariables["DOTENV_CONFIG_PATH"] = envPath;
        psi.EnvironmentVariables["OB_SHUTDOWN_TOKEN"] = token;
        psi.EnvironmentVariables["NODE_ENV"] = "production";

        // Übrig gebliebenen eigenen Server (z. B. nach hartem Beenden des Starters) vorher entfernen,
        // sonst bricht der neue mit "Port belegt" ab
        CleanupOldServer();

        Process p = new Process();
        p.StartInfo = psi;
        p.EnableRaisingEvents = true;
        p.OutputDataReceived += delegate (object s, DataReceivedEventArgs e) { WriteLog(e.Data); };
        p.ErrorDataReceived += delegate (object s, DataReceivedEventArgs e) { WriteLog(e.Data); };
        p.Exited += delegate { ui.BeginInvoke((MethodInvoker)delegate { OnNodeExit(p); }); };

        WriteLog("---- Start " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ----");
        p.Start();
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        node = p;
        TieToJob(p);
        WritePidFile(p);
        if (guarding) WatchNewVersion(p);

        if (openWindow)
        {
            Thread t = new Thread(delegate ()
            {
                if (WaitForServer(p, 60)) ui.BeginInvoke((MethodInvoker)delegate
                {
                    if (pendingMailto != null) { string m = pendingMailto; pendingMailto = null; OpenMailto(m); }
                    else OpenUi("/", reload);
                });
            });
            t.IsBackground = true;
            t.Start();
        }
    }

    static void OnNodeExit(Process p)
    {
        if (quitting || p != node) return;
        int code = -1;
        try { code = p.ExitCode; } catch { }
        WriteLog("Server beendet, Code " + code);
        node = null;
        // Gleich nach einem Update beendet: die neue Version taugt nicht
        // (Schlägt der Rückweg fehl, läuft es unten mit dem normalen Neustart weiter)
        // Beim ersten Absturz im Prüffenster gibt es einen normalen Neustart (unten), erst der zweite löst den Rückweg aus
        if (guarding && ++guardExits >= 2 && Rollback("Der Server der neuen Version ist abgestürzt (Code " + code + ").")) return;

        if (DateTime.Now - restartWindowStart > TimeSpan.FromMinutes(10))
        {
            restartWindowStart = DateTime.Now;
            restartsInWindow = 0;
        }
        if (restartsInWindow < 3)
        {
            restartsInWindow++;
            tray.ShowBalloonTip(5000, Title, "Tria wurde unerwartet beendet und startet neu.", ToolTipIcon.Warning);
            System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
            timer.Interval = 5000;
            timer.Tick += delegate { timer.Stop(); timer.Dispose(); if (!quitting && node == null) StartNode(false, false); };
            timer.Start();
        }
        else
        {
            tray.ShowBalloonTip(10000, Title,
                "Tria startet nicht. Rechtsklick auf das Symbol, dann \"Protokoll anzeigen\".",
                ToolTipIcon.Error);
        }
    }

    static bool WaitForServer(Process p, int seconds)
    {
        DateTime until = DateTime.Now.AddSeconds(seconds);
        while (DateTime.Now < until && !quitting)
        {
            // Ist unser Server schon wieder weg (z. B. Port belegt), antwortet ein fremdes Programm
            if (p.HasExited) return false;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/status");
                req.Proxy = null;
                req.Timeout = 1500;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader r = new StreamReader(res.GetResponseStream()))
                {
                    if (res.StatusCode == HttpStatusCode.OK && r.ReadToEnd().Contains("\"limits\"") && !p.HasExited) return true;
                }
            }
            catch (WebException) { }
            Thread.Sleep(500);
        }
        return false;
    }

    static bool RequestShutdown()
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/app/shutdown");
            req.Proxy = null;
            req.Method = "POST";
            req.ContentType = "application/json";
            req.Timeout = 3000;
            byte[] body = Encoding.UTF8.GetBytes("{\"token\":\"" + token + "\"}");
            req.ContentLength = body.Length;
            using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
            using (req.GetResponse()) { }
            return true;
        }
        catch
        {
            return false;
        }
    }

    // ---- Eigenen Server sauber halten ----
    // Merkt sich PID + Startzeit des Servers, bindet ihn an ein Job-Objekt (stirbt mit dem Starter,
    // auch wenn der Starter hart beendet wird) und räumt vor dem Start einen übrig gebliebenen
    // eigenen Server weg. Es werden nur eigene Prozesse beendet, nie blind alle node.exe.

    static string PidFile() { return Path.Combine(homeDir, "server.pid"); }
    static IntPtr job = IntPtr.Zero;

    static void WritePidFile(Process p)
    {
        try { File.WriteAllText(PidFile(), p.Id + ";" + p.StartTime.ToUniversalTime().Ticks); }
        catch (Exception e) { WriteLog("PID-Datei nicht geschrieben: " + e.Message); }
    }

    static void TieToJob(Process p)
    {
        try
        {
            if (job == IntPtr.Zero)
            {
                job = CreateJobObject(IntPtr.Zero, null);
                if (job == IntPtr.Zero) return;
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                info.BasicLimitInformation.LimitFlags = 0x2000; // KILL_ON_JOB_CLOSE
                int len = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr ptr = Marshal.AllocHGlobal(len);
                try
                {
                    Marshal.StructureToPtr(info, ptr, false);
                    SetInformationJobObject(job, 9, ptr, (uint)len); // ExtendedLimitInformation
                }
                finally { Marshal.FreeHGlobal(ptr); }
            }
            AssignProcessToJobObject(job, p.Handle);
        }
        catch (Exception e) { WriteLog("Job-Objekt nicht möglich: " + e.Message); }
    }

    static void KillTree(int pid)
    {
        try
        {
            ProcessStartInfo kill = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
            kill.CreateNoWindow = true;
            kill.UseShellExecute = false;
            using (Process k = Process.Start(kill)) k.WaitForExit(8000);
        }
        catch { }
    }

    static bool PortInUse()
    {
        try
        {
            using (System.Net.Sockets.TcpClient c = new System.Net.Sockets.TcpClient())
            {
                IAsyncResult r = c.BeginConnect("127.0.0.1", port, null, null);
                bool ok = r.AsyncWaitHandle.WaitOne(500) && c.Connected;
                try { c.Close(); } catch { }
                return ok;
            }
        }
        catch { return false; }
    }

    static void CleanupOldServer()
    {
        try
        {
            // 1. Server aus der PID-Datei (nur wenn Startzeit passt, sonst wurde die PID neu vergeben)
            if (File.Exists(PidFile()))
            {
                string[] parts = File.ReadAllText(PidFile()).Trim().Split(';');
                try
                {
                    int pid = int.Parse(parts[0]);
                    long ticks = long.Parse(parts[1]);
                    Process old = Process.GetProcessById(pid);
                    if (old.ProcessName.Equals("node", StringComparison.OrdinalIgnoreCase) &&
                        Math.Abs(old.StartTime.ToUniversalTime().Ticks - ticks) < TimeSpan.TicksPerSecond * 2)
                    {
                        WriteLog("Alter Server (PID " + pid + ") wird beendet");
                        KillTree(pid);
                        old.WaitForExit(8000);
                    }
                }
                catch { }
                try { File.Delete(PidFile()); } catch { }
            }

            // 2. Port trotzdem belegt: nur node.exe beenden, die unseren Server (server.mjs) oder
            // unseren Programmordner nutzt. Fremde Programme bleiben unberührt.
            if (PortInUse())
            {
                string dir = appDir.Replace("'", "''");
                string cmd = "Get-NetTCPConnection -LocalPort " + port + " -State Listen -ErrorAction SilentlyContinue | " +
                    "ForEach-Object { Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) } | " +
                    "Where-Object { $_.Name -eq 'node.exe' -and (($_.CommandLine -like '*dist\\server.mjs*') -or " +
                    "($_.ExecutablePath -and $_.ExecutablePath.StartsWith('" + dir + "\\', [StringComparison]::OrdinalIgnoreCase))) } | " +
                    "ForEach-Object { $_.ProcessId }";
                ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -Command \"" + cmd + "\"");
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                using (Process ps = Process.Start(psi))
                {
                    string output = ps.StandardOutput.ReadToEnd();
                    ps.WaitForExit(15000);
                    foreach (string line in output.Split('\r', '\n'))
                    {
                        int pid;
                        if (int.TryParse(line.Trim(), out pid))
                        {
                            WriteLog("Port " + port + " belegt von altem Server (PID " + pid + "), wird beendet");
                            KillTree(pid);
                        }
                    }
                }
                Thread.Sleep(1000);
                if (PortInUse()) WriteLog("Port " + port + " ist weiter von einem fremden Programm belegt");
            }
        }
        catch (Exception e) { WriteLog("Aufräumen fehlgeschlagen: " + e.Message); }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS
    {
        public ulong ReadOperationCount; public ulong WriteOperationCount; public ulong OtherOperationCount;
        public ulong ReadTransferCount; public ulong WriteTransferCount; public ulong OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint len);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    static void StopNode()
    {
        Process p = node;
        node = null;
        if (p == null) return;
        try
        {
            if (p.HasExited) return;
            // Erst freundlich (schließt den LinkedIn-Browser sauber), dann hart samt Unterprozessen
            // Der Server lässt eine laufende LinkedIn-Aktion noch fertig werden (bis 60 s)
            tray.Text = "Tria wird beendet ...";
            if (!RequestShutdown() || !p.WaitForExit(80000))
            {
                ProcessStartInfo kill = new ProcessStartInfo("taskkill.exe", "/PID " + p.Id + " /T /F");
                kill.CreateNoWindow = true;
                kill.UseShellExecute = false;
                using (Process k = Process.Start(kill)) k.WaitForExit(5000);
            }
        }
        catch (Exception e)
        {
            WriteLog("Beenden fehlgeschlagen: " + e.Message);
        }
        tray.Text = Title;
    }

    static void Restart()
    {
        quitting = true;
        StopNode();
        quitting = false;
        restartsInWindow = 0;
        token = NewToken();
        StartNode(true, true);
    }

    static void Quit()
    {
        if (ui.InvokeRequired)
        {
            ui.Invoke((MethodInvoker)Quit);
            return;
        }
        if (quitting) return;
        quitting = true;
        StopNode();
        CloseAppWindow();
        WriteLog("---- Ende " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ----");
        Application.Exit();
    }

    // ---- Automatische Updates ----
    // Prüft 1 Minute nach dem Start und danach alle 10 Minuten das neueste GitHub-Release.
    // Ist es neuer, wird der Installer heruntergeladen, per SHA256 geprüft und still installiert.
    // Der Installer beendet den Bot über "--quit" sauber: eine laufende LinkedIn- oder E-Mail-Aktion
    // wird vorher fertig (siehe StopNode). Danach startet er ihn ohne Fenster neu.
    // Abschalten: AUTO_UPDATE=false in der .env.

    const string ReleaseApi = "https://api.github.com/repos/minghatsu/outreach-bot/releases/latest";
    static System.Windows.Forms.Timer updateTimer;
    static volatile bool updating;
    static volatile bool installerStarted;

    static void StartUpdater()
    {
        updateTimer = new System.Windows.Forms.Timer();
        updateTimer.Interval = 60 * 1000;
        updateTimer.Tick += delegate
        {
            updateTimer.Interval = 10 * 60 * 1000;
            CheckForUpdateAsync(false);
        };
        updateTimer.Start();
    }

    static void CheckForUpdateAsync(bool manual)
    {
        if (updating || quitting)
        {
            if (manual) Balloon("Update läuft bereits.", ToolTipIcon.Info);
            return;
        }
        if (!manual && !AutoUpdateEnabled()) return;
        updating = true;
        Thread t = new Thread(delegate ()
        {
            try { CheckForUpdate(manual); }
            catch (Exception e)
            {
                WriteLog("Update-Prüfung fehlgeschlagen: " + e.Message);
                if (manual) Balloon("Update-Prüfung fehlgeschlagen: " + e.Message, ToolTipIcon.Warning);
            }
            // Läuft der Installer schon, bleibt "updating" gesetzt, bis er uns beendet
            finally { if (!installerStarted) updating = false; }
        });
        t.IsBackground = true;
        t.Start();
    }

    static void CheckForUpdate(bool manual)
    {
        // .NET Framework nutzt sonst evtl. kein TLS 1.2, das GitHub verlangt
        ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;

        string json = HttpGetString(ReleaseApi);
        Match tag = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"v?([0-9]+\\.[0-9]+\\.[0-9]+)\"");
        if (!tag.Success) throw new Exception("Keine Version im Release gefunden");
        Version latest = new Version(tag.Groups[1].Value);
        Version current = CurrentVersion();
        if (latest <= current)
        {
            if (manual) Balloon("Du hast die neueste Version (" + current + ").", ToolTipIcon.Info);
            return;
        }
        // Eine frisch eingespielte Version ist noch nicht als gut bestätigt: ihre Rückfall-Kopie nicht überschreiben
        if (guarding) return;
        if (UpdateGuard.IsBlocked(homeDir, latest.ToString()))
        {
            // Diese Version lief auf diesem Rechner schon einmal nicht; erst eine neuere wird geholt
            if (manual) Balloon("Version " + latest + " lief hier nicht und wird übersprungen. Es wartet eine neuere Version.", ToolTipIcon.Info);
            return;
        }

        string exeUrl = AssetUrl(json, "OutreachBot-Setup-" + tag.Groups[1].Value + ".exe");
        string shaUrl = AssetUrl(json, "OutreachBot-Setup-" + tag.Groups[1].Value + ".exe.sha256");
        if (exeUrl == null || shaUrl == null) throw new Exception("Installer oder Prüfsumme fehlt im Release " + latest);

        string expected = HttpGetString(shaUrl).Trim().Split(' ', '\t', '\r', '\n')[0].ToLowerInvariant();
        if (!Regex.IsMatch(expected, "^[0-9a-f]{64}$")) throw new Exception("Ungültige Prüfsumme im Release");

        string dir = Path.Combine(homeDir, "updates");
        Directory.CreateDirectory(dir);
        string file = Path.Combine(dir, "OutreachBot-Setup-" + latest + ".exe");
        foreach (string old in Directory.GetFiles(dir)) { if (old != file) { try { File.Delete(old); } catch { } } }
        // Wartet ein Update auf eine laufende Aktion, wird der Installer nicht alle 10 Minuten neu geladen
        if (!(File.Exists(file) && Sha256Hex(file) == expected))
        {
            WriteLog("Update " + current + " -> " + latest + " wird heruntergeladen");
            HttpDownload(exeUrl, file);
            if (Sha256Hex(file) != expected)
            {
                try { File.Delete(file); } catch { }
                throw new Exception("Prüfsumme des Updates stimmt nicht, Update verworfen");
            }
        }

        // Nicht mitten in einer Aktion: läuft gerade etwas, kommt der nächste Versuch in 10 Minuten
        if (ServerBusy())
        {
            WriteLog("Update " + latest + " wartet, weil gerade eine Aktion läuft");
            if (manual) Balloon("Es läuft gerade eine Aktion. Das Update kommt, sobald sie fertig ist.", ToolTipIcon.Info);
            return;
        }
        PrepareRollback(current.ToString(), latest.ToString());

        WriteLog("Update auf " + latest + " wird installiert");
        Balloon("Update auf Version " + latest + " wird installiert. Tria startet danach von selbst neu.", ToolTipIcon.Info);
        ProcessStartInfo psi = new ProcessStartInfo(file, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=\"" + Path.Combine(homeDir, "updates", "setup.log") + "\"");
        psi.UseShellExecute = false;
        using (Process.Start(psi)) { }
        installerStarted = true;
        // Der Installer ruft "OutreachBot.exe --quit" auf; das beendet uns sauber.
    }

    static string Sha256Hex(string file)
    {
        using (SHA256 sha = SHA256.Create())
        using (FileStream fs = File.OpenRead(file))
        {
            StringBuilder sb = new StringBuilder();
            foreach (byte b in sha.ComputeHash(fs)) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }
    }

    // Fragt den Server, ob gerade eine LinkedIn- oder E-Mail-Aktion läuft. Antwortet er nicht, gilt: nichts läuft.
    static bool ServerBusy()
    {
        string body;
        return PostApp("/api/app/busy", 5000, out body) && body.Replace(" ", "").Contains("\"busy\":true");
    }

    static bool PostApp(string path, int timeoutMs, out string response)
    {
        response = "";
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
            req.Proxy = null;
            req.Method = "POST";
            req.ContentType = "application/json";
            req.Timeout = timeoutMs;
            byte[] body = Encoding.UTF8.GetBytes("{\"token\":\"" + token + "\"}");
            req.ContentLength = body.Length;
            using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                response = r.ReadToEnd();
            return true;
        }
        catch { return false; }
    }

    // Vor jedem Update: Datenbank sichern und die jetzige Version als Rückfall zur Seite legen
    static void PrepareRollback(string from, string to)
    {
        string res;
        if (PostApp("/api/app/backup", 120000, out res)) WriteLog("Datensicherung vor dem Update: " + res);
        else
        {
            // Antwortet der Server nicht (vielleicht ist es gerade er, der kaputt ist), die Dateien direkt kopieren
            string copy = UpdateGuard.CopyDatabase(dataDir, homeDir);
            if (copy == null) WriteLog("Datensicherung vor dem Update: keine Datenbank gefunden");
            else WriteLog("Datensicherung vor dem Update (ohne Server): " + copy);
        }
        UpdateGuard.Snapshot(appDir, homeDir);
        UpdateGuard.WritePending(homeDir, from, to);
        WriteLog("Letzte Version " + from + " liegt als Rückfall bereit");
    }

    // ---- Gesundheitsprüfung nach einem Update ----
    // Die neue Version gilt als gut, wenn der Server innerhalb von 180 Sekunden antwortet und danach
    // 3 Minuten ohne Absturz läuft. Sonst kehrt der Bot zur gesicherten letzten Version zurück.

    static volatile bool guarding;
    static int guardExits;
    static bool rollingBack;

    static void WatchNewVersion(Process p)
    {
        Thread t = new Thread(delegate ()
        {
            // Neustart aus dem Menü ersetzt den Server: dann übernimmt der Wächter des neuen Servers
            if (!WaitForServer(p, 180))
            {
                if (guarding && p == node && !quitting)
                    ui.BeginInvoke((MethodInvoker)delegate { if (guarding && p == node) Rollback("Der Server der neuen Version antwortet nicht."); });
                return;
            }
            UpdateGuard.ResetStarts(homeDir);
            for (int i = 0; i < 180 && guarding && p == node; i++) Thread.Sleep(1000);
            if (!guarding || p != node) return;
            ui.BeginInvoke((MethodInvoker)delegate
            {
                if (!guarding || p != node) return;
                guarding = false;
                UpdateGuard.Clear(homeDir);
                WriteLog("Die neue Version " + VersionText() + " läuft stabil, die Kopie der alten wurde entfernt");
            });
        });
        t.IsBackground = true;
        t.Start();
    }

    // true: die Rückkehr läuft, der Starter beendet sich gleich. false: nicht möglich, es geht normal weiter.
    static bool Rollback(string why)
    {
        if (rollingBack) return true;
        rollingBack = true;
        string failed = VersionText();
        string snap = UpdateGuard.SnapDir(homeDir);
        if (!Directory.Exists(snap))
        {
            WriteLog("Rückkehr nicht möglich: keine Kopie der letzten Version");
            guarding = false;
            rollingBack = false;
            return false;
        }
        try
        {
            WriteLog("Update auf " + failed + " fehlgeschlagen: " + why + " Rückkehr zur letzten Version.");
            // Die laufende Datei ist gesperrt: eine Kopie davon spielt den Ordner zurück, sobald wir beendet sind
            string helper = Path.Combine(Path.GetTempPath(), "outreach-bot-rueckkehr-" + Process.GetCurrentProcess().Id + ".exe");
            File.Copy(Application.ExecutablePath, helper, true);
            guarding = false;
            quitting = true;
            StopNode();
            CloseAppWindow();
            ProcessStartInfo psi = new ProcessStartInfo(helper,
                "--rollback " + Process.GetCurrentProcess().Id + " " + Quote(snap) + " " + Quote(appDir) + " " + Quote(homeDir) + " " + failed);
            psi.UseShellExecute = false;
            Process.Start(psi);
            UpdateGuard.Block(homeDir, failed);
            UpdateGuard.SetNotice(homeDir, "Das Update auf Version " + failed + " lief nicht. Tria ist wieder auf der vorherigen Version. Deine Daten sind unverändert.");
            tray.Visible = false;
            Environment.Exit(0);
            return true;
        }
        catch (Exception e)
        {
            WriteLog("Rückkehr fehlgeschlagen: " + e.Message);
            guarding = false;
            rollingBack = false;
            quitting = false;
            // Der Server wurde evtl. schon beendet: wieder hochfahren
            if (node == null) { try { StartNode(false, false); } catch (Exception e2) { WriteLog("Neustart fehlgeschlagen: " + e2.Message); } }
            return false;
        }
    }

    static string AssetUrl(string json, string name)
    {
        Match m = Regex.Match(json, "\"browser_download_url\"\\s*:\\s*\"(https://github\\.com/minghatsu/outreach-bot/releases/download/[^\"]*/" +
            Regex.Escape(name) + ")\"");
        return m.Success ? m.Groups[1].Value : null;
    }

    static string VersionText()
    {
        try { return File.ReadAllText(Path.Combine(appDir, "version.txt")).Trim(); }
        catch { return "unbekannt"; }
    }

    static Version CurrentVersion()
    {
        try
        {
            string v = File.ReadAllText(Path.Combine(appDir, "version.txt")).Trim();
            int dash = v.IndexOf('-');
            // Testversionen (z. B. 0.3.0-build.5) zählen als älter als das gleichnamige Release
            if (dash >= 0) return DecrementRevision(new Version(v.Substring(0, dash)));
            return new Version(v);
        }
        catch
        {
            return new Version(0, 0, 0);
        }
    }

    static Version DecrementRevision(Version v)
    {
        if (v.Build > 0) return new Version(v.Major, v.Minor, v.Build - 1, 9999);
        if (v.Minor > 0) return new Version(v.Major, v.Minor - 1, 9999);
        if (v.Major > 0) return new Version(v.Major - 1, 9999, 9999);
        return v;
    }

    static bool AutoUpdateEnabled()
    {
        try
        {
            foreach (string raw in File.ReadAllLines(envPath))
            {
                string line = raw.Trim();
                if (line.StartsWith("export ")) line = line.Substring(7).Trim();
                int eq = line.IndexOf('=');
                if (eq < 0 || line.Substring(0, eq).Trim() != "AUTO_UPDATE") continue;
                string v = line.Substring(eq + 1);
                int hash = v.IndexOf('#');
                if (hash >= 0) v = v.Substring(0, hash);
                v = v.Trim().Trim('"', '\'').ToLowerInvariant();
                if (v == "false" || v == "0" || v == "nein" || v == "no") return false;
            }
        }
        catch { }
        return true;
    }

    static HttpWebRequest NewRequest(string url)
    {
        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
        req.UserAgent = "OutreachBot-Updater";
        req.Accept = "application/vnd.github+json, application/octet-stream, */*";
        req.Timeout = 30000;
        req.ReadWriteTimeout = 60000;
        return req;
    }

    static string HttpGetString(string url)
    {
        using (HttpWebResponse res = (HttpWebResponse)NewRequest(url).GetResponse())
        using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            return r.ReadToEnd();
    }

    static void HttpDownload(string url, string file)
    {
        string tmp = file + ".part";
        using (HttpWebResponse res = (HttpWebResponse)NewRequest(url).GetResponse())
        using (Stream s = res.GetResponseStream())
        using (FileStream fs = File.Create(tmp))
            s.CopyTo(fs);
        if (File.Exists(file)) File.Delete(file);
        File.Move(tmp, file);
    }

    // ---- Benachrichtigungen (neue Mails, LinkedIn-Nachrichten) ----
    // Der Server sammelt Meldungen (src/notify.ts); hier werden sie alle paar Sekunden abgeholt und
    // als Windows-Meldung gezeigt. Ein Klick darauf öffnet die Nachricht in Tria.
    static void StartNotifier()
    {
        Thread t = new Thread(delegate ()
        {
            long after = 0;
            int errors = 0;
            while (!quitting)
            {
                Thread.Sleep(errors > 5 ? 30000 : 4000);
                try
                {
                    string json = PostJson("/api/app/notifications", "{\"token\":\"" + token + "\",\"after\":" + after + "}");
                    errors = 0;
                    Match un = Regex.Match(json, "\"unread\":(\\d+)");
                    int badgeN = un.Success ? int.Parse(un.Groups[1].Value) : 0;
                    // Taskleisten-Schnittstelle gehört in den Oberflächen-Thread, nicht in diesen Hintergrund-Thread
                    ui.BeginInvoke((MethodInvoker)delegate { SetBadge(badgeN); });
                    Match last = Regex.Match(json, "\"last\":(\\d+)");
                    long newLast = last.Success ? long.Parse(last.Groups[1].Value) : after;
                    if (after == 0) { after = newLast; continue; }   // beim Start nichts Altes zeigen
                    string[] parts = Regex.Split(json, "\\{\"id\":");
                    for (int i = 1; i < parts.Length; i++)
                    {
                        string title = JsonField(parts[i], "title");
                        string text = JsonField(parts[i], "text");
                        string url = JsonField(parts[i], "url");
                        Toast(title, text, url);
                        Thread.Sleep(1500);
                    }
                    after = newLast;
                }
                catch (Exception) { errors++; }
            }
        });
        t.IsBackground = true;
        t.Start();
    }

    // Zahl der ungelesenen Nachrichten als rotes Kennzeichen auf dem Taskleisten-Symbol des Programmfensters
    static int badgeShown = -1;
    static bool badgeLogged = false;
    static IntPtr badgeWindow = IntPtr.Zero;
    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)] class TaskbarListCom { }
    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList3
    {
        void HrInit();
        void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h);
        void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool f);
        void SetProgressValue(IntPtr h, ulong c, ulong t); void SetProgressState(IntPtr h, int s);
        void RegisterTab(IntPtr a, IntPtr b); void UnregisterTab(IntPtr a); void SetTabOrder(IntPtr a, IntPtr b);
        void SetTabActive(IntPtr a, IntPtr b, uint r);
        void ThumbBarAddButtons(IntPtr h, uint c, IntPtr b); void ThumbBarUpdateButtons(IntPtr h, uint c, IntPtr b);
        void ThumbBarSetImageList(IntPtr h, IntPtr i);
        void SetOverlayIcon(IntPtr h, IntPtr icon, [MarshalAs(UnmanagedType.LPWStr)] string desc);
    }
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);

    static void SetBadge(int n)
    {
        try
        {
            IntPtr h = FindAppWindow();
            if (h == IntPtr.Zero)
            {
                if (n > 0 && !badgeLogged) { badgeLogged = true; WriteLog("Zahl am Symbol: Programmfenster nicht gefunden"); }
                badgeShown = -1; badgeWindow = IntPtr.Zero; return;
            }
            // Immer neu setzen: Windows verwirft das Kennzeichen, wenn es die Taskleisten-Schaltfläche neu aufbaut
            ITaskbarList3 tb = (ITaskbarList3)new TaskbarListCom();
            tb.HrInit();
            if (n <= 0) { tb.SetOverlayIcon(h, IntPtr.Zero, ""); }
            else
            {
                string t = n > 99 ? "99+" : n.ToString();
                using (Bitmap bmp = new Bitmap(32, 32))
                {
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                        g.FillEllipse(Brushes.Crimson, 0, 0, 31, 31);
                        using (Font f = new Font("Segoe UI", t.Length > 2 ? 11f : t.Length > 1 ? 14f : 18f, FontStyle.Bold, GraphicsUnit.Pixel))
                        {
                            StringFormat sf = new StringFormat();
                            sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                            g.DrawString(t, f, Brushes.White, new RectangleF(0, 1, 32, 32), sf);
                        }
                    }
                    IntPtr hi = bmp.GetHicon();
                    try { using (Icon ic = Icon.FromHandle(hi)) tb.SetOverlayIcon(h, ic.Handle, n + " ungelesen"); }
                    finally { DestroyIcon(hi); }
                }
            }
            badgeShown = n; badgeWindow = h;
        }
        catch (Exception e) { if (!badgeLogged) { badgeLogged = true; WriteLog("Zahl am Symbol: " + e.Message); } }
    }

    static string JsonField(string obj, string name)
    {
        Match m = Regex.Match(obj, "\"" + name + "\":\"((?:[^\"\\\\]|\\\\.)*)\"");
        return m.Success ? Regex.Unescape(m.Groups[1].Value) : "";
    }

    static string PostJson(string path, string body)
    {
        HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
        req.Proxy = null;
        req.Method = "POST";
        req.ContentType = "application/json";
        req.Timeout = 5000;
        byte[] data = Encoding.UTF8.GetBytes(body);
        req.ContentLength = data.Length;
        using (Stream s = req.GetRequestStream()) s.Write(data, 0, data.Length);
        using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
        using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            return r.ReadToEnd();
    }

    static void Toast(string title, string text, string url)
    {
        try
        {
            ui.BeginInvoke((MethodInvoker)delegate
            {
                lastToastUrl = url;
                if (title.Length > 63) title = title.Substring(0, 63);
                if (text.Length > 250) text = text.Substring(0, 250);
                tray.ShowBalloonTip(10000, title, text, ToolTipIcon.Info);
            });
        }
        catch { }
    }

    // ---- Standard-Mailprogramm (mailto:-Links) ----
    static void OpenMailto(string mailto)
    {
        OpenUi("/mail-compose.html?mailto=" + Uri.EscapeDataString(mailto), true);
    }

    static void OpenMailtoFromFile()
    {
        try
        {
            string f = Path.Combine(homeDir, "mailto.txt");
            if (!File.Exists(f)) return;
            string m = File.ReadAllText(f, Encoding.UTF8).Trim();
            File.Delete(f);
            if (m.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)) OpenMailto(m);
        }
        catch (Exception e) { WriteLog("mailto konnte nicht geöffnet werden: " + e.Message); }
    }

    static void Balloon(string text, ToolTipIcon icon)
    {
        try
        {
            ui.BeginInvoke((MethodInvoker)delegate { lastToastUrl = null; tray.ShowBalloonTip(8000, Title, text, icon); });
        }
        catch { }
    }

    // ---- Hilfen ----

    // ---- Eigenes Programmfenster ----
    // Edge (auf jedem Windows 11 vorhanden) oder Chrome im App-Modus: eigenes Fenster ohne
    // Adress- und Tableiste, mit eigenem Profil, damit es unabhängig vom normalen Browser ist.
    // Schließen des Fensters beendet den Bot nicht; er arbeitet im Infobereich weiter.
    // Es gibt immer nur ein Programmfenster. Erkannt wird es am Seitentitel (alle Seiten enden
    // auf "Tria"); normale Browserfenster tragen zusätzlich den Browsernamen im Titel.

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("shell32.dll")] static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool FlashWindow(IntPtr hWnd, bool invert);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
    const int SW_RESTORE = 9;
    const uint GW_OWNER = 4;
    const uint WM_CLOSE = 0x0010;
    public const int ASFW_ANY = -1;

    /// <summary>Öffnet das Programmfenster oder holt es nach vorne. reload: vorhandenes Fenster neu öffnen.</summary>
    static void OpenUi(string path, bool reload)
    {
        IntPtr h = FindAppWindow();
        if (h != IntPtr.Zero)
        {
            if (!reload)
            {
                if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
                if (!SetForegroundWindow(h)) FlashWindow(h, true);
                return;
            }
            CloseAppWindow();
        }

        string url = "http://localhost:" + port + path;
        string browser = FindAppBrowser();
        if (browser == null)
        {
            Shell(url, null);
            return;
        }
        string profile = Path.Combine(homeDir, "programmfenster");
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(browser);
            psi.Arguments = "--app=" + Quote(url) + " --user-data-dir=" + Quote(profile) +
                " --no-first-run --no-default-browser-check --start-maximized";
            psi.UseShellExecute = false;
            using (Process.Start(psi)) { }
        }
        catch (Exception e)
        {
            WriteLog("Programmfenster konnte nicht geöffnet werden: " + e.Message);
            Shell(url, null);
        }
    }

    static IntPtr FindAppWindow()
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || GetWindow(h, GW_OWNER) != IntPtr.Zero) return true;
            StringBuilder sb = new StringBuilder(512);
            GetWindowText(h, sb, sb.Capacity);
            string title = sb.ToString();
            // Nur Titel, die auf "Tria" enden: normale Browserfenster haben den Browsernamen am Ende.
            // Steht der Server (z. B. beim Update), zeigt das Fenster die Fehlerseite mit Titel "localhost".
            if (!title.EndsWith("Tria") && title != "localhost" && title != "127.0.0.1") return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    string name = p.ProcessName.ToLowerInvariant();
                    if (name != "msedge" && name != "chrome") return true;
                }
            }
            catch { return true; }
            found = h;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    static void CloseAppWindow()
    {
        for (int i = 0; i < 20; i++)
        {
            IntPtr h = FindAppWindow();
            if (h == IntPtr.Zero) return;
            PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            Thread.Sleep(150);
        }
    }

    static string FindAppBrowser()
    {
        foreach (string exe in new string[] { "msedge.exe", "chrome.exe" })
        {
            foreach (Microsoft.Win32.RegistryKey root in new Microsoft.Win32.RegistryKey[] {
                Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
            {
                try
                {
                    using (Microsoft.Win32.RegistryKey k = root.OpenSubKey(
                        @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                    {
                        if (k == null) continue;
                        string v = k.GetValue(null) as string;
                        if (!string.IsNullOrEmpty(v))
                        {
                            v = v.Trim('"');
                            if (File.Exists(v)) return v;
                        }
                    }
                }
                catch { }
            }
        }
        string[] known = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
        };
        foreach (string k in known) if (File.Exists(k)) return k;
        return null;
    }

    static void EditEnv()
    {
        Shell("notepad.exe", Quote(envPath));
        tray.ShowBalloonTip(8000, Title,
            "Nach dem Speichern bitte \"Neu starten\" wählen, damit die Änderungen gelten.", ToolTipIcon.Info);
    }

    static void Shell(string file, string args)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(file);
            if (args != null) psi.Arguments = args;
            psi.UseShellExecute = true;
            Process.Start(psi);
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    static string Quote(string s)
    {
        return "\"" + s + "\"";
    }

    static int ReadPort()
    {
        int result = 3000;
        try
        {
            foreach (string raw in File.ReadAllLines(envPath))
            {
                string line = raw.Trim();
                if (line.StartsWith("export ")) line = line.Substring(7).Trim();
                int eq = line.IndexOf('=');
                if (eq < 0 || line.Substring(0, eq).Trim() != "PORT") continue;
                string value = line.Substring(eq + 1);
                int hash = value.IndexOf('#');
                if (hash >= 0) value = value.Substring(0, hash);
                int n;
                // Wie dotenv: der letzte Eintrag gewinnt
                if (int.TryParse(value.Trim().Trim('"', '\''), out n) && n > 0 && n < 65536) result = n;
            }
        }
        catch { }
        return result;
    }

    static string NewToken()
    {
        byte[] b = new byte[32];
        using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider()) rng.GetBytes(b);
        StringBuilder sb = new StringBuilder();
        foreach (byte x in b) sb.Append(x.ToString("x2"));
        return sb.ToString();
    }

    // Das Protokoll wächst auch im Dauerbetrieb nicht über ca. 15 MB: ab 5 MB wird gewechselt, drei Dateien bleiben.
    const long LogMaxBytes = 5L * 1024 * 1024;
    static long logBytes = -1;

    static void RotateLog(bool force)
    {
        try
        {
            FileInfo f = new FileInfo(logPath);
            if (f.Exists && (force || f.Length > LogMaxBytes))
            {
                string old1 = logPath + ".1", old2 = logPath + ".2";
                if (File.Exists(old2)) File.Delete(old2);
                if (File.Exists(old1)) File.Move(old1, old2);
                File.Move(logPath, old1);
            }
        }
        catch { }
    }

    static void WriteLog(string line)
    {
        if (line == null) return;
        lock (logLock)
        {
            try
            {
                if (logBytes < 0) { FileInfo f = new FileInfo(logPath); logBytes = f.Exists ? f.Length : 0; }
                if (logBytes > LogMaxBytes) { RotateLog(true); logBytes = 0; }
                File.AppendAllText(logPath, line + Environment.NewLine, Encoding.UTF8);
                logBytes += Encoding.UTF8.GetByteCount(line) + 2;
            }
            catch { }
        }
    }
}
