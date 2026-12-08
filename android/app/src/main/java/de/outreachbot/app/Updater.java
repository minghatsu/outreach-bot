package de.outreachbot.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Prüft das GitHub-Release "android-app" auf eine neuere Version, lädt sie und startet die Installation.
 * Android verlangt dafür einmal die Erlaubnis "Unbekannte Apps installieren" und bei jedem Update eine Bestätigung.
 */
final class Updater {
    private static final String BASE = "https://github.com/minghatsu/outreach-bot/releases/download/android-app/";
    private static boolean busy;

    private Updater() { }

    static int installedVersion(Context c) throws Exception {
        return (int) (Build.VERSION.SDK_INT >= 28
            ? c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode()
            : c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionCode);
    }

    private static InputStream open(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(60000);
        h.setInstanceFollowRedirects(true);
        if (h.getResponseCode() != 200) throw new Exception("HTTP " + h.getResponseCode());
        return h.getInputStream();
    }

    /** Im Hintergrund prüfen, auch ohne geöffnete App (höchstens einmal pro Stunde); bei neuerer Version laden und installieren. */
    static void checkAndInstall(final Context a) {
        final SharedPreferences p = a.getSharedPreferences("outreach", Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (busy || now - p.getLong("updCheck", 0) < 60 * 60 * 1000L) return;
        busy = true;
        p.edit().putLong("updCheck", now).apply();
        new Thread(() -> {
            try {
                File apk = new File(a.getCacheDir(), "update.apk");
                int mine = installedVersion(a);
                int remote;
                try (InputStream in = open(BASE + "version.txt")) {
                    remote = Integer.parseInt(new java.util.Scanner(in, "UTF-8").useDelimiter("\\A").next().trim());
                }
                if (remote <= mine) { apk.delete(); return; }
                if (!apk.exists() || p.getInt("updFile", 0) != remote) {
                    try (InputStream in = open(BASE + "Outreach-Bot.apk"); OutputStream out = new FileOutputStream(apk)) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }
                    p.edit().putInt("updFile", remote).apply();
                }
                install(a, apk);
            } catch (Exception ignored) {
                // kein Netz oder GitHub nicht erreichbar: später wieder
            } finally {
                busy = false;
            }
        }).start();
    }

    static void install(Context a, File apk) {
        if (!a.getPackageManager().canRequestPackageInstalls()) {
            // einmalig: Erlaubnis für diese App, danach läuft es ohne Zutun (die Seite lässt sich nur aus der geöffneten App zeigen)
            if (a instanceof Activity) a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
            return;
        }
        try {
            PackageInstaller pi = a.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = pi.createSession(sp);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (java.io.FileInputStream in = new java.io.FileInputStream(apk); OutputStream out = s.openWrite("app", 0, apk.length())) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    s.fsync(out);
                }
                Intent cb = new Intent(a, UpdateReceiver.class).setAction("de.outreachbot.app.INSTALL_RESULT");
                PendingIntent pend = PendingIntent.getBroadcast(a, id, cb, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                s.commit(pend.getIntentSender());
            }
        } catch (Exception ignored) {
            // Installation nicht möglich: beim nächsten Start erneut versuchen
        }
    }
}
