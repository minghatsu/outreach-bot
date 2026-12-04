package de.outreachbot.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.webkit.CookieManager;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Fragt etwa alle 15 Minuten beim PC nach neuen Nachrichten und zeigt sie als Meldung an.
 * Nutzt die Anmeldung der App (Cookie) und braucht Tailscale. Ohne Verbindung oder Anmeldung passiert nichts.
 */
public class PollJob extends JobService {
    private static final int JOB_ID = 1;
    private static final String CHANNEL = "nachrichten";
    private static final String CHANNEL_COUNT = "zahl";

    static void schedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js.getPendingJob(JOB_ID) != null) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, PollJob.class))
            .setPeriodic(15 * 60 * 1000L)
            .setPersisted(true)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build());
    }

    /** Jetzt sofort abfragen (App wird verlassen), ohne auf den 15-Minuten-Takt zu warten. */
    static void pollNow(Context ctx) {
        final Context app = ctx.getApplicationContext();
        new Thread(() -> { try { poll(app); } catch (Exception ignored) { } }).start();
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try { poll(this); } catch (Exception ignored) { /* nächstes Mal wieder */ }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    static void poll(Context ctx) throws Exception { poll(ctx, false); }

    /** wait: der PC antwortet erst, wenn eine Nachricht kommt (bis 25 s). Rückgabe false = nicht angemeldet / keine Adresse. */
    static boolean poll(Context ctx, boolean wait) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences("outreach", Context.MODE_PRIVATE);
        String host = p.getString("host", "");
        if (host.isEmpty()) return false;
        String base = "https://" + host;
        String cookie = CookieManager.getInstance().getCookie(base);
        if (cookie == null || cookie.isEmpty()) return false; // nicht angemeldet
        long after = p.getLong("lastMsg", -1);
        HttpURLConnection c = (HttpURLConnection) new URL(base + "/api/m/notify" + (after >= 0 ? "?after=" + after + (wait ? "&wait=1" : "") : "")).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(wait ? 45000 : 20000);
        c.setRequestProperty("Cookie", cookie);
        c.setRequestProperty("X-Outreach", "1");
        if (c.getResponseCode() != 200) return false;
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
        }
        JSONObject j = new JSONObject(sb.toString());
        long latest = j.getLong("latest");
        int total = j.getInt("total");
        JSONArray items = j.getJSONArray("items");
        int unread = j.optInt("unread", 0);
        if (after >= 0 && total > 0) show(ctx, total, items, unread);
        else syncBadge(ctx, unread);
        p.edit().putLong("lastMsg", latest).apply();
        return true;
    }

    /** Ohne neue Nachricht: Zahl am App-Symbol nur nachführen (leise) oder entfernen. */
    static void syncBadge(Context ctx, int unread) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (unread <= 0) { nm.cancel(1); nm.cancel(2); return; }
        for (android.service.notification.StatusBarNotification n : nm.getActiveNotifications()) if (n.getId() == 2) return; // Nachrichten-Meldung zeigt die Zahl schon
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL_COUNT, "Zahl am App-Symbol", NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent open = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL_COUNT) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat).setContentTitle(unread + " ungelesen").setNumber(unread)
            .setOnlyAlertOnce(true).setContentIntent(open).setAutoCancel(false);
        nm.notify(1, b.build());
    }

    private static void show(Context ctx, int total, JSONArray items, int unread) throws Exception {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Neue Nachrichten", NotificationManager.IMPORTANCE_HIGH));
        }
        PendingIntent open = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title, text;
        if (total == 1) {
            JSONObject it = items.getJSONObject(0);
            title = it.getString("name");
            text = it.getString("text");
        } else {
            title = total + " neue Nachrichten";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < items.length() && i < 3; i++) {
                if (i > 0) sb.append(", ");
                sb.append(items.getJSONObject(i).getString("name"));
            }
            text = sb.toString();
        }
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text)).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(neutral(ctx, total)).setContentIntent(open).setNumber(Math.max(unread, total)).setAutoCancel(false);
        // eigene Nummer: sonst ersetzt sie die leise Zahl-Meldung und bleibt selbst stumm
        nm.cancel(1);
        nm.notify(2, b.build());
    }

    /** Sperrbildschirm: nur neutraler Text, Name und Nachricht erst nach dem Entsperren. */
    private static Notification neutral(Context ctx, int total) {
        Notification.Builder n = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        return n.setSmallIcon(R.drawable.ic_stat).setContentTitle(total > 1 ? total + " neue Nachrichten" : "Neue Nachricht").build();
    }
}
