package de.outreachbot.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/**
 * Antwort des Installers: bei "Bestätigung nötig" den Bestätigungsdialog von Android zeigen.
 * Aus dem Hintergrund darf Android den Dialog oft nicht öffnen, darum zusätzlich eine Meldung zum Antippen.
 */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) return;
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
                if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel("update", "App-Update", NotificationManager.IMPORTANCE_HIGH));
                PendingIntent tap = PendingIntent.getActivity(c, 7, confirm, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, "update") : new Notification.Builder(c);
                b.setSmallIcon(R.drawable.ic_stat).setContentTitle("Tria-Update bereit").setContentText("Tippen zum Installieren").setContentIntent(tap).setAutoCancel(true);
                nm.notify(4, b.build());
            } catch (Exception ignored) { /* Meldung nicht möglich: Dialog unten versuchen */ }
            try { c.startActivity(confirm); } catch (Exception ignored) { /* aus dem Hintergrund nicht erlaubt: die Meldung oben bleibt */ }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(4);
        }
    }
}
