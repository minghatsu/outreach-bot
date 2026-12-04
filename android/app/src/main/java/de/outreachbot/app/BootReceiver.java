package de.outreachbot.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Nach dem Neustart des Handys die Hintergrund-Verbindung wieder starten. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) { LiveService.start(c); }
}
