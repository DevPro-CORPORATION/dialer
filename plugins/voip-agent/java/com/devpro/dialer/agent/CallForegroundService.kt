package com.devpro.dialer.agent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Foreground service (`FOREGROUND_SERVICE_TYPE_PHONE_CALL`) owning the
 * high-priority `CATEGORY_CALL` full-screen intent notification for both
 * incoming/ongoing SIM calls and VoIP calls.
 */
class CallForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "devpro_calls_channel"
        const val NOTIFICATION_ID = 3001

        const val ACTION_INCOMING = "com.devpro.dialer.CALL_INCOMING"
        const val ACTION_ONGOING = "com.devpro.dialer.CALL_ONGOING"
        const val ACTION_STOP = "com.devpro.dialer.CALL_STOP"

        const val ACTION_ANSWER = "com.devpro.dialer.CALL_ACTION_ANSWER"
        const val ACTION_DECLINE = "com.devpro.dialer.CALL_ACTION_DECLINE"
        const val ACTION_HANGUP = "com.devpro.dialer.CALL_ACTION_HANGUP"

        const val EXTRA_TITLE = "title"
        const val EXTRA_SUBTITLE = "subtitle"

        fun startIncoming(context: Context, snap: CallSnapshot) {
            val intent = Intent(context, CallForegroundService::class.java).apply {
                action = ACTION_INCOMING
                putExtra(EXTRA_TITLE, snap.displayName)
                putExtra(EXTRA_SUBTITLE, "Incoming ${snap.kind.uppercase()} call · ${snap.number}")
            }
            launchSafely(context, intent, isIncoming = true, title = snap.displayName, subtitle = "Incoming ${snap.kind.uppercase()} call")
        }

        fun startOngoing(context: Context, snap: CallSnapshot) {
            val status = when (snap.state) {
                "DIALING" -> "Dialing..."
                "CONNECTING" -> "Connecting..."
                "HOLDING" -> "On hold"
                else -> "Active call"
            }
            val intent = Intent(context, CallForegroundService::class.java).apply {
                action = ACTION_ONGOING
                putExtra(EXTRA_TITLE, snap.displayName)
                putExtra(EXTRA_SUBTITLE, "${snap.kind.uppercase()} · $status")
            }
            launchSafely(context, intent, isIncoming = false, title = snap.displayName, subtitle = "${snap.kind.uppercase()} · $status")
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, CallForegroundService::class.java))
            }
            runCatching {
                context.getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
            }
        }

        private fun launchSafely(
            context: Context,
            intent: Intent,
            isIncoming: Boolean,
            title: String,
            subtitle: String,
        ) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }.onFailure {
                // Fallback if OS temporarily denies FGS launch from background.
                ensureChannel(context)
                val notif = buildCallNotification(context, title, subtitle, isIncoming)
                runCatching {
                    context.getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notif)
                }
            }
        }

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Calls",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Incoming and ongoing SIM and VoIP calls."
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                // Ringtone is owned by CallAudioManager to avoid double-ringing.
                setSound(null, null)
                enableVibration(false)
            }
            nm.createNotificationChannel(ch)
        }

        fun buildCallNotification(
            context: Context,
            title: String,
            subtitle: String,
            isIncoming: Boolean
        ): Notification {
            val fullScreenIntent = Intent(context, IncomingCallActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val fullScreenPi = PendingIntent.getActivity(
                context,
                301,
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle(title)
                .setContentText(subtitle)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(fullScreenPi)
                .setFullScreenIntent(fullScreenPi, true)

            if (isIncoming) {
                val answerPi = PendingIntent.getBroadcast(
                    context,
                    302,
                    Intent(context, CallActionReceiver::class.java).apply { action = ACTION_ANSWER },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val declinePi = PendingIntent.getBroadcast(
                    context,
                    303,
                    Intent(context, CallActionReceiver::class.java).apply { action = ACTION_DECLINE },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder
                    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Decline", declinePi)
                    .addAction(android.R.drawable.ic_menu_call, "Answer", answerPi)
            } else {
                val hangupPi = PendingIntent.getBroadcast(
                    context,
                    304,
                    Intent(context, CallActionReceiver::class.java).apply { action = ACTION_HANGUP },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Hang Up", hangupPi)
            }

            return builder.build()
        }
    }

    override fun onCreate() {
        super.onCreate()
        ensureChannel(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_ONGOING
        if (action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val isIncoming = action == ACTION_INCOMING
        val title = intent?.getStringExtra(EXTRA_TITLE) ?: ActiveCallManager.snapshot?.displayName ?: "Call"
        val subtitle = intent?.getStringExtra(EXTRA_SUBTITLE) ?: if (isIncoming) "Incoming call" else "Active call"
        val notif = buildCallNotification(this, title, subtitle, isIncoming)

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
            } else {
                startForeground(NOTIFICATION_ID, notif)
            }
        } catch (_: SecurityException) {
            // API 34+ throws if ROLE_DIALER/MANAGE_OWN_CALLS hasn't been granted yet.
            getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notif)
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            CallForegroundService.ACTION_ANSWER -> ActiveCallManager.answerCall(context)
            CallForegroundService.ACTION_DECLINE -> ActiveCallManager.rejectCall(context)
            CallForegroundService.ACTION_HANGUP -> ActiveCallManager.hangupCall(context)
        }
    }
}
