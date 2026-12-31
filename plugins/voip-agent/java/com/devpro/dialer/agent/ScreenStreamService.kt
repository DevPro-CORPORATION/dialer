package com.devpro.dialer.agent

import android.app.Notification
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import io.livekit.android.LiveKit
import io.livekit.android.room.Room
import io.livekit.android.room.track.LocalScreencastVideoTrack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Android 14/15-compliant foreground service for transparent `MediaProjection`
 * screen streaming via LiveKit (`io.livekit:livekit-android:2.10.0`).
 *
 * Strict API 34/35 order:
 * 1) `startForeground(..., FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)` first.
 * 2) On API 34+, skip pre-calling `getMediaProjection()` so LiveKit's internal
 *    `ScreenCapturerAndroid` consumes the single-use `Intent` token exactly once.
 * 3) Clear cached single-use `Intent` immediately so subsequent sessions prompt freshly.
 */
class ScreenStreamService : Service() {

    companion object {
        const val EXTRA_ROOM_NAME = "room_name"
        const val EXTRA_LIVEKIT_URL = "livekit_url"
        const val EXTRA_LIVEKIT_TOKEN = "livekit_token"
        const val EXTRA_PROJECTION_DATA = "projection_data"
        const val EXTRA_RESULT_CODE = "result_code"
        private const val NOTIFICATION_ID = 2002

        @Volatile
        var isStreaming: Boolean = false
            private set

        @Volatile
        var cachedProjectionIntent: Intent? = null

        @Volatile
        var cachedResultCode: Int = -1
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var room: Room? = null
    private var screenTrack: LocalScreencastVideoTrack? = null
    private var mediaProjection: MediaProjection? = null

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            VoipForegroundService.instance?.emitScreenError("media_projection_stopped_by_os_or_user")
            stopSelf()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val roomName = intent?.getStringExtra(EXTRA_ROOM_NAME) ?: "scr-default"
        val lkUrl = intent?.getStringExtra(EXTRA_LIVEKIT_URL)
        val lkToken = intent?.getStringExtra(EXTRA_LIVEKIT_TOKEN)
        @Suppress("DEPRECATION")
        val projectionData: Intent? = intent?.getParcelableExtra(EXTRA_PROJECTION_DATA) ?: cachedProjectionIntent
        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, cachedResultCode) ?: cachedResultCode

        val notification = buildNotification("Sharing screen to $roomName")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (projectionData == null) {
            VoipForegroundService.instance?.emitScreenError("projection_permission_missing")
            stopSelf()
            return START_NOT_STICKY
        }

        if (lkUrl.isNullOrBlank() || lkToken.isNullOrBlank()) {
            VoipForegroundService.instance?.emitScreenError("livekit_credentials_missing")
            stopSelf()
            return START_NOT_STICKY
        }

        val isApi34Plus = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
        if (!isApi34Plus) {
            try {
                val mpm = getSystemService(MediaProjectionManager::class.java)
                val proj = mpm?.getMediaProjection(resultCode, projectionData)
                if (proj == null) {
                    VoipForegroundService.instance?.emitScreenError("get_media_projection_returned_null")
                    stopSelf()
                    return START_NOT_STICKY
                }
                proj.registerCallback(projectionCallback, Handler(Looper.getMainLooper()))
                mediaProjection = proj
            } catch (se: SecurityException) {
                VoipForegroundService.instance?.emitScreenError("security_exception: ${se.message ?: "revoked"}")
                stopSelf()
                return START_NOT_STICKY
            }
        } else {
            cachedProjectionIntent = null
            cachedResultCode = -1
        }

        scope.launch {
            runCatching {
                val createdRoom = LiveKit.create(applicationContext)
                createdRoom.connect(lkUrl, lkToken)
                val track = createdRoom.localParticipant.createScreencastTrack(
                    mediaProjectionPermissionResultData = projectionData
                )
                createdRoom.localParticipant.publishVideoTrack(track)
                room = createdRoom
                screenTrack = track
                isStreaming = true
            }.onFailure { err ->
                VoipForegroundService.instance?.emitScreenError(
                    "publish_failed: ${err.message ?: err.javaClass.simpleName}"
                )
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        isStreaming = false
        runCatching { mediaProjection?.unregisterCallback(projectionCallback) }
        runCatching { mediaProjection?.stop() }
        mediaProjection = null
        runCatching { screenTrack?.stop() }
        runCatching { room?.disconnect() }
        runCatching { room?.release() }
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, VoipForegroundService.CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("DevPro Screen Share Active")
            .setContentText(text)
            .setOngoing(true)
            .build()
    }
}
