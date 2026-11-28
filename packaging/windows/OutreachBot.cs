// Outreach-Bot für Windows: startet den Server unsichtbar im Hintergrund, zeigt ein Symbol
// im Infobereich (neben der Uhr) und öffnet die Oberfläche im Browser.
//
// Bewusst C# 5, damit es mit dem csc.exe aus .NET Framework 4 baut, das auf jedem Windows liegt.
//
// Aufruf:
//   OutreachBot.exe              starten (läuft er schon: nur Oberfläche öffnen)
//   OutreachBot.exe --autostart  starten ohne Browserfenster (Autostart mit Windows)
//   OutreachBot.exe --quit       laufenden Outreach-Bot beenden (für Installer und Startmenü)
using System;
using System.Diagnostics;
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
            // Es läuft schon ein Outreach-Bot: ihm Bescheid geben und selbst gleich wieder gehen
            SignalOther(quit ? QuitEventName : OpenEventName);
            if (quit) WaitForExit(mutex);
            return;
        }
        if (quit)
        {
            mutex.ReleaseMutex();
            return;
        }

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
        try
        {
            using (EventWaitHandle ev = EventWaitHandle.OpenExisting(name)) ev.Set();
        }
        catch (WaitHandleCannotBeOpenedException)
        {
            // Die andere Instanz startet gerade noch
        }
    }

    static void WaitForExit(Mutex mutex)
    {
        try
        {
            if (mutex.WaitOne(30000)) mutex.ReleaseMutex();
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
        tray.DoubleClick += delegate { OpenUi("/"); };
        tray.Visible = true;

        StartListener(OpenEventName, delegate { OpenUi("/"); });
        StartListener(QuitEventName, delegate { Quit(); });
        Microsoft.Win32.SystemEvents.SessionEnding += delegate { Quit(); };

        StartNode(!autostart);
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
        ToolStripItem open = m.Items.Add("Outreach-Bot öffnen", null, delegate { OpenUi("/"); });
        open.Font = new Font(open.Font, FontStyle.Bold);
        m.Items.Add("Einstellungen", null, delegate { OpenUi("/settings.html"); });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Zugangsdaten (.env) bearbeiten", null, delegate { EditEnv(); });
        m.Items.Add("Protokoll anzeigen", null, delegate { Shell("notepad.exe", Quote(logPath)); });
        m.Items.Add("Datenordner öffnen", null, delegate { Shell("explorer.exe", Quote(homeDir)); });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Neu starten", null, delegate { Restart(); });
        m.Items.Add("Beenden", null, delegate { Quit(); });
        return m;
    }

    static void StartListener(string name, MethodInvoker action)
    {
        EventWaitHandle ev = new EventWaitHandle(false, EventResetMode.AutoReset, name);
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

    static void StartNode(bool openBrowser)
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

        if (openBrowser)
        {
            Thread t = new Thread(delegate ()
            {
                if (WaitForServer(60)) ui.BeginInvoke((MethodInvoker)delegate { OpenUi("/"); });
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
            timer.Tick += delegate { timer.Stop(); timer.Dispose(); if (!quitting && node == null) StartNode(false); };
            timer.Start();
        }
        else
        {
            tray.ShowBalloonTip(10000, Title,
                "Der Outreach-Bot startet nicht. Rechtsklick auf das Symbol, dann \"Protokoll anzeigen\".",
                ToolTipIcon.Error);
        }
    }

    static bool WaitForServer(int seconds)
    {
        DateTime until = DateTime.Now.AddSeconds(seconds);
        while (DateTime.Now < until && !quitting)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/status");
                req.Proxy = null;
                req.Timeout = 1500;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)res.StatusCode < 500) return true;
                }
            }
            catch (WebException e)
            {
                // Eine Antwort mit Fehlercode heißt: der Server läuft
                if (e.Response != null) { e.Response.Close(); return true; }
            }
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
            if (!RequestShutdown() || !p.WaitForExit(10000))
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
    }

    static void Restart()
    {
        quitting = true;
        StopNode();
        quitting = false;
        restartsInWindow = 0;
        token = NewToken();
        StartNode(true);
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
        WriteLog("---- Ende " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ----");
        Application.Exit();
    }

    // ---- Hilfen ----

    static void OpenUi(string path)
    {
        Shell("http://localhost:" + port + path, null);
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
        try
        {
            foreach (string raw in File.ReadAllLines(envPath))
            {
                string line = raw.Trim();
                if (!line.StartsWith("PORT=")) continue;
                int n;
                if (int.TryParse(line.Substring(5).Trim().Trim('"', '\''), out n) && n > 0 && n < 65536) return n;
            }
        }
        catch { }
        return 3000;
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
