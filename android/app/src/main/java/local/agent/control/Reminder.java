package local.agent.control;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;

/** One notification a day, around 10:00, reminding to collect check-in bonuses. */
public class Reminder extends BroadcastReceiver {
    private static final String CHANNEL = "checkin";

    static void channel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Чекин", NotificationManager.IMPORTANCE_DEFAULT));
        }
    }

    static void schedule(Context context, boolean on) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent intent = PendingIntent.getBroadcast(context, 0, new Intent(context, Reminder.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (!on) {
            alarms.cancel(intent);
            return;
        }
        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, 10);
        next.set(Calendar.MINUTE, 0);
        next.set(Calendar.SECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DATE, 1);
        alarms.setInexactRepeating(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), AlarmManager.INTERVAL_DAY, intent);
    }

    @Override public void onReceive(Context context, Intent intent) {
        channel(context);
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
        context.getSystemService(NotificationManager.class).notify(1, builder
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("Радар халявы")
            .setContentText("Забери ежедневные бонусы на своих сайтах")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build());
    }
}
