// Outreach-Bot für Windows: startet den Server unsichtbar im Hintergrund, zeigt ein Symbol
// im Infobereich (neben der Uhr) und öffnet die Oberfläche in einem eigenen Programmfenster.
//
// Bewusst C# 5, damit es mit dem csc.exe aus .NET Framework 4 baut, das auf jedem Windows liegt.
//
// Aufruf:
//   OutreachBot.exe              starten (läuft er schon: nur Oberfläche öffnen)
//   OutreachBot.exe --autostart  starten ohne Programmfenster (Autostart mit Windows)
//   OutreachBot.exe --quit       laufenden Outreach-Bot beenden (für Installer und Startmenü)
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Program
{
    const string Title = "Outreach-Bot";
    const string MutexName = @"Local\OutreachBot.Instance";
    const string OpenEventName = @"Local\OutreachBot.Open";
    const string QuitEventName = @"Local\OutreachBot.Quit";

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

        bool createdNew;
        Mutex mutex = new Mutex(true, MutexName, out createdNew);
        if (!createdNew)
        {
            // Es läuft schon ein Outreach-Bot: ihm Bescheid geben und selbst gleich wieder gehen.
            // Beim Autostart nichts tun, damit sich kein Fenster öffnet.
            if (autostart && !quit) return;
            // Der laufenden Instanz erlauben, das Programmfenster nach vorne zu holen
            AllowSetForegroundWindow(ASFW_ANY);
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
        try
        {
            Run(autostart);
        }
        catch (Exception e)
        {
            MessageBox.Show("Outreach-Bot konnte nicht starten:\n\n" + e.Message, Title,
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
        RotateLog();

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
        Microsoft.Win32.SystemEvents.SessionEnding += delegate { Quit(); };

        StartNode(!autostart, false);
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
        ToolStripItem open = m.Items.Add("Outreach-Bot öffnen", null, delegate { OpenUi("/", false); });
        open.Font = new Font(open.Font, FontStyle.Bold);
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Zugangsdaten (.env) bearbeiten", null, delegate { EditEnv(); });
        m.Items.Add("Protokoll anzeigen", null, delegate { Shell("notepad.exe", Quote(logPath)); });
        m.Items.Add("Datenordner öffnen", null, delegate { Shell("explorer.exe", Quote(homeDir)); });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Neu starten", null, delegate { Restart(); });
        m.Items.Add("Beenden", null, delegate { Quit(); });
        return m;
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

        if (openWindow)
        {
            Thread t = new Thread(delegate ()
            {
                if (WaitForServer(p, 60)) ui.BeginInvoke((MethodInvoker)delegate { OpenUi("/", reload); });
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

        if (DateTime.Now - restartWindowStart > TimeSpan.FromMinutes(10))
        {
            restartWindowStart = DateTime.Now;
            restartsInWindow = 0;
        }
        if (restartsInWindow < 3)
        {
            restartsInWindow++;
            tray.ShowBalloonTip(5000, Title, "Der Outreach-Bot wurde unerwartet beendet und startet neu.", ToolTipIcon.Warning);
            System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
            timer.Interval = 5000;
            timer.Tick += delegate { timer.Stop(); timer.Dispose(); if (!quitting && node == null) StartNode(false, false); };
            timer.Start();
        }
        else
        {
            tray.ShowBalloonTip(10000, Title,
                "Der Outreach-Bot startet nicht. Rechtsklick auf das Symbol, dann \"Protokoll anzeigen\".",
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
            tray.Text = "Outreach-Bot wird beendet ...";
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

    // ---- Hilfen ----

    // ---- Eigenes Programmfenster ----
    // Edge (auf jedem Windows 11 vorhanden) oder Chrome im App-Modus: eigenes Fenster ohne
    // Adress- und Tableiste, mit eigenem Profil, damit es unabhängig vom normalen Browser ist.
    // Schließen des Fensters beendet den Bot nicht; er arbeitet im Infobereich weiter.
    // Es gibt immer nur ein Programmfenster. Erkannt wird es am Seitentitel (alle Seiten enden
    // auf "Outreach-Bot"); normale Browserfenster tragen zusätzlich den Browsernamen im Titel.

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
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
                " --no-first-run --no-default-browser-check --window-size=1360,900";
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
            // Nur Titel, die auf "Outreach-Bot" enden: normale Browserfenster haben den Browsernamen am Ende
            if (!title.EndsWith("Outreach-Bot")) return true;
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

    static void RotateLog()
    {
        try
        {
            FileInfo f = new FileInfo(logPath);
            if (f.Exists && f.Length > 5 * 1024 * 1024)
            {
                string old = logPath + ".1";
                if (File.Exists(old)) File.Delete(old);
                File.Move(logPath, old);
            }
        }
        catch { }
    }

    static void WriteLog(string line)
    {
        if (line == null) return;
        lock (logLock)
        {
            try { File.AppendAllText(logPath, line + Environment.NewLine, Encoding.UTF8); } catch { }
        }
    }
}
