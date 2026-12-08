package de.outreachbot.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * Hält im Hintergrund eine offene Anfrage zum PC (Android zeigt dafür die kleine Dauer-Anzeige „Tria läuft“).
 * Der PC antwortet sofort, wenn eine Nachricht kommt; PollJob zeigt sie an. Bei Fehlern wird nach kurzer Pause neu versucht.
 */
public class LiveService extends Service {
    private volatile boolean running;

    static void start(Context ctx) {
        try {
            Intent i = new Intent(ctx, LiveService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
        } catch (Exception ignored) { /* Android erlaubt den Start gerade nicht (Hintergrund); nächster App-Start klappt */ }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel("live", "Tria läuft", NotificationManager.IMPORTANCE_MIN));
        }
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, "live") : new Notification.Builder(this);
        startForeground(3, b.setSmallIcon(R.drawable.ic_stat).setContentTitle("Tria läuft").setContentIntent(open).setOngoing(true).build());
        if (!running) {
            running = true;
            final Context app = getApplicationContext();
            new Thread(() -> {
                while (running) {
                    boolean ok = false;
                    Updater.checkAndInstall(app); // Updates auch ohne geöffnete App holen
                    try { ok = PollJob.poll(app, true); } catch (Exception ignored) { }
                    if (!ok) { try { Thread.sleep(30000); } catch (InterruptedException e) { return; } }
                }
            }).start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() { running = false; super.onDestroy(); }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
