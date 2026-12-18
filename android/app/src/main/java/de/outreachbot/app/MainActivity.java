package de.outreachbot.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.text.InputType;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;
import java.util.HashSet;
import java.util.Set;

/**
 * Schlanke Hülle um die Handy-Oberfläche von Tria (https://DEIN-PC.tailnet.ts.net/m/).
 * Die ganze App liegt auf dem PC; hier läuft nur ein WebView, unabhängig vom Chrome-Browser.
 * Die Adresse wird beim ersten Start einmal abgefragt.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "outreach";
    private static final String KEY_HOST = "host";

    private WebView web;
    private String host;
    private boolean failed;
    private BroadcastReceiver onDone;
    // Downloads (Anhänge, Berichte), die nach dem Laden direkt geöffnet werden
    private final Set<Long> openAfter = new HashSet<>();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        host = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_HOST, "");
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        s.setSupportMultipleWindows(true);
        web.addJavascriptInterface(new Bridge(), "OutreachApp");
        // Berichte als PDF/CSV: Datei mit der Anmeldung der App in den Downloads-Ordner laden
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            // Android 9 und älter brauchen zum Speichern in Downloads eine Erlaubnis
            if (Build.VERSION.SDK_INT <= 28 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, 2);
                Toast.makeText(this, "Bitte erlauben und dann nochmal tippen.", Toast.LENGTH_LONG).show();
                return;
            }
            try {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) req.addRequestHeader("Cookie", cookie);
                req.setMimeType(mime);
                String name = URLUtil.guessFileName(url, disposition, mime);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                openAfter.add(((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(req));
                Toast.makeText(this, "Wird geladen: " + name, Toast.LENGTH_SHORT).show();
            } catch (RuntimeException e) {
                Toast.makeText(this, "Der Download hat nicht geklappt.", Toast.LENGTH_LONG).show();
            }
        });
        IntentFilter done = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        onDone = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                long id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (!openAfter.remove(id)) return;
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                Uri u = dm.getUriForDownloadedFile(id);
                if (u == null) return;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, dm.getMimeTypeForDownloadedFile(id))
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Gespeichert in Downloads.", Toast.LENGTH_LONG).show();
                }
            }
        };
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(onDone, done, Context.RECEIVER_EXPORTED);
        else registerReceiver(onDone, done);
        // Links mit target=_blank (z. B. in E-Mails) im Standard-Browser öffnen, nicht in der App
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView v, boolean dialog, boolean userGesture, Message resultMsg) {
                WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                        openOutside(r.getUrl());
                        w.destroy();
                        return true;
                    }
                    @Override
                    public void onPageStarted(WebView w, String url, Bitmap icon) {
                        if (url != null && !url.equals("about:blank")) { openOutside(Uri.parse(url)); w.stopLoading(); w.destroy(); }
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (host.equalsIgnoreCase(u.getHost())) return false;
                // LinkedIn, mailto:, tel: usw. in der passenden App öffnen
                openOutside(u);
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) { failed = false; }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { failed = true; showError(e.getErrorCode(), e.getErrorCode() + " " + e.getDescription()); }
            }

            @Override
            public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
                int c = res.getStatusCode();
                if (r.isForMainFrame() && (c == 502 || c == 503 || c == 504)) { failed = true; showError(-1000, "HTTP " + c); }
            }
        });
        if (host.isEmpty()) askHost(false); else { load(); PollJob.schedule(this); LiveService.start(this); askBattery(); }
        // Android 13+: Erlaubnis für Meldungen einmal abfragen
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }

    /** Einmal um „Akku nicht einschränken“ bitten, sonst beendet Android die Hintergrund-Verbindung. */
    private void askBattery() {
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            android.content.SharedPreferences sp = getSharedPreferences("outreach", MODE_PRIVATE);
            if (pm.isIgnoringBatteryOptimizations(getPackageName()) || sp.getBoolean("akkuGefragt", false)) return;
            sp.edit().putBoolean("akkuGefragt", true).apply();
            startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:" + getPackageName())));
        } catch (Exception ignored) { }
    }

    /** Brücke für die Handy-Oberfläche: Benachrichtigungen der App (nicht Web-Push). */
    private class Bridge {
        @JavascriptInterface public String notifState() {
            boolean ok = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            return ok && ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE)).areNotificationsEnabled() ? "on" : "off";
        }
        @JavascriptInterface public void badge(int unread) { PollJob.syncBadge(MainActivity.this, unread); }
        @JavascriptInterface public void notifToggle() {
            runOnUiThread(() -> {
                PollJob.schedule(MainActivity.this);
                if (notifState().equals("off") && Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    && shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
                    return;
                }
                Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                startActivity(i);
            });
        }
    }

    private void load() { web.loadUrl("https://" + host + "/m/"); }

    private void askHost(boolean change) {
        final EditText in = new EditText(this);
        in.setHint("mein-pc.tail1234.ts.net");
        in.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        in.setSingleLine(true);
        in.setText(host);
        LinearLayout box = new LinearLayout(this);
        box.setPadding(48, 16, 48, 0);
        box.addView(in, new LinearLayout.LayoutParams(-1, -2));
        AlertDialog.Builder b = new AlertDialog.Builder(this)
            .setTitle("Adresse deines PCs")
            .setMessage("Die Adresse steht in der Tailscale-App beim PC, zum Beispiel mein-pc.tail1234.ts.net.")
            .setView(box)
            .setCancelable(change)
            .setPositiveButton("Verbinden", (d, w) -> {
                String h = in.getText().toString().trim().replaceFirst("^https?://", "").replaceAll("/.*$", "");
                if (h.isEmpty()) { askHost(change); return; }
                host = h;
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_HOST, host).apply();
                load();
                PollJob.schedule(this); LiveService.start(this);
            });
        if (change) b.setNegativeButton("Abbrechen", null);
        b.show();
    }

    private void openOutside(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
    }

    private void showError(int code, String detail) {
        boolean dns = code == WebViewClient.ERROR_HOST_LOOKUP;
        String hint = dns
            ? "<p><b>Der Name deines PCs wird nicht gefunden.</b> Meist ist Tailscale am Handy aus: Tailscale öffnen und den Schalter auf „Verbunden“ stellen.</p>"
              + "<p><a href='app://tailscale' style='font-size:18px'>Tailscale öffnen</a></p>"
            : "";
        boolean restart = !dns;
        String top = restart
            ? "<h2>Bot startet gerade neu …</h2><p style='color:#555'>Das dauert meist etwa 15 Sekunden. Die Seite lädt von selbst neu.</p>"
            : "<h2>Dein PC ist gerade nicht erreichbar</h2>";
        String html = "<meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<body style='font-family:sans-serif;margin:0;padding:32px;background:#f1f2fb;color:#1b1e3c'>"
            + top
            + "<p style='color:#555'>Adresse: <b>" + esc(host) + "</b><br>Fehler: " + esc(detail) + "</p>"
            + hint
            + "<p>Bitte prüfen:</p><ul><li>Tailscale auf dem Handy ist verbunden</li>"
            + "<li>Der PC ist an und Tria läuft</li></ul>"
            + "<p><a href='app://retry' style='font-size:18px'>Erneut versuchen</a></p>"
            + "<p><a href='app://host' style='font-size:18px'>Adresse ändern</a></p></body>";
        web.loadDataWithBaseURL("https://" + host + "/", html, "text/html", "utf-8", null);
        web.setWebViewClient(new ErrorClient());
        if (restart) {
            web.removeCallbacks(retryRun);
            web.postDelayed(retryRun, 4000);
        }
    }

    private final Runnable retryRun = new Runnable() {
        @Override public void run() { if (failed) recreate(); }
    };

    private static String esc(String t) {
        return t == null ? "" : t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Links der Fehlerseite; danach wieder der normale Client. */
    private class ErrorClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String u = r.getUrl().toString();
            if (u.startsWith("app://retry")) { recreate(); return true; }
            if (u.startsWith("app://host")) { askHost(true); return true; }
            if (u.startsWith("app://tailscale")) {
                Intent i = getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
                if (i != null) startActivity(i);
                return true;
            }
            return false;
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack() && !failed) web.goBack(); else super.onBackPressed();
    }

    @Override
    protected void onDestroy() { if (onDone != null) unregisterReceiver(onDone); super.onDestroy(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); Updater.checkAndInstall(this); }

    @Override
    protected void onPause() { CookieManager.getInstance().flush(); web.onPause(); PollJob.pollNow(this); super.onPause(); }
}
