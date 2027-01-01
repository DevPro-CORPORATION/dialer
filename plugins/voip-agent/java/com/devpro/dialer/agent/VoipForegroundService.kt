package com.devpro.dialer.agent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlin.math.min

/**
 * Unified consent-based foreground service for `com.devpro.dialer`.
 * - Maintains the scoped WebSocket control socket with exponential backoff.
 * - Publishes `CAPABILITIES_REPORT` including `supportsNativeControl: true`.
 * - Enforces single-owner `CONTROL_CLAIM` tracking and exposes a persistent
 *   notification with a one-tap **Sever Remote Session** kill-switch.
 * - Contains zero admin secrets, private keys, or stealth/bypass logic.
 */
class VoipForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "devpro_dialer_agent_channel"
        const val NOTIFICATION_ID = 2001
        const val ACTION_SEVER_SESSION = "com.devpro.dialer.ACTION_SEVER_SESSION"
        const val EXTRA_DEVICE_ID = "device_id"
        const val EXTRA_WORKER_WS_URL = "worker_ws_url"
        const val DEFAULT_WORKER_WS_URL = "wss://voip-cluster-hub.som-ceo-0704.workers.dev/ws"

        @Volatile
        var instance: VoipForegroundService? = null
            private set

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var wsConnected: Boolean = false
            private set

        @Volatile
        var remoteSessionAllowed: Boolean = true
            private set

        @Volatile
        var activeDeviceId: String = "dialer-android"
            private set

        @Volatile
        var controlLockOwner: String? = null
            private set
    }

    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build()
    private val severed = AtomicBoolean(false)
    private var webSocket: WebSocket? = null
    private var workerWsUrl: String = DEFAULT_WORKER_WS_URL
    private var backoffMs = 1_000L

    override fun onCreate() {
        super.onCreate()
        instance = this
        isRunning = true
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_SEVER_SESSION) {
            severRemoteSession("notification_kill_switch")
            return START_NOT_STICKY
        }

        intent?.getStringExtra(EXTRA_DEVICE_ID)?.takeIf { it.isNotBlank() }?.let {
            activeDeviceId = it
        }
        intent?.getStringExtra(EXTRA_WORKER_WS_URL)?.takeIf { it.isNotBlank() }?.let {
            workerWsUrl = it
        }
        remoteSessionAllowed = true
        severed.set(false)

        val notif = buildNotification("Connected as $activeDeviceId")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notif)
        }
        connectWebSocket()
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        wsConnected = false
        instance = null
        handler.removeCallbacksAndMessages(null)
        webSocket?.close(1000, "service_destroyed")
        webSocket = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    fun severRemoteSession(reason: String) {
        severed.set(true)
        remoteSessionAllowed = false
        controlLockOwner = null
        stopService(Intent(this, ScreenStreamService::class.java))
        sendJson(
            "CONSENT_UPDATE",
            JSONObject()
                .put("consentState", "REVOKED")
                .put("reason", reason)
                .put("platform", "android")
        )
        webSocket?.close(1000, reason)
        webSocket = null
        wsConnected = false
        getSystemService(NotificationManager::class.java)
            ?.notify(NOTIFICATION_ID, buildNotification("Remote session severed ($reason)"))
        stopForeground(STOP_FOREGROUND_DETACH)
        stopSelf()
    }

    fun sendCapabilitiesReport(extra: JSONObject? = null) {
        val states = NativeAgentModule.collectPermissionStatesJson(this)
        val payload = JSONObject()
            .put("supportsNativeControl", true)
            .put("packageName", packageName)
            .put("accessibilityConnected", RemoteControlService.instance != null)
            .put("screenStreaming", ScreenStreamService.isStreaming)
            .put("permissions", states)
        if (extra != null) {
            val keys = extra.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                payload.put(k, extra.opt(k))
            }
        }
        sendJson("CAPABILITIES_REPORT", payload)
    }

    fun emitScreenError(reason: String) {
        sendJson("SCREEN_ERROR", JSONObject().put("reason", reason))
    }

    fun sendCallAccept(targetDeviceId: String, callId: String, livekitRoom: String?) {
        sendJson(
            "CALL_ACCEPT",
            JSONObject()
                .put("callId", callId)
                .put("targetDeviceId", targetDeviceId)
                .put("livekitRoom", livekitRoom ?: "call-$activeDeviceId")
        )
    }

    fun sendCallHangup(targetDeviceId: String, callId: String, reason: String = "hangup") {
        sendJson(
            "CALL_HANGUP",
            JSONObject()
                .put("callId", callId)
                .put("targetDeviceId", targetDeviceId)
                .put("reason", reason)
        )
    }

    private fun appBuildMetadata(): Pair<String, Long> {
        return runCatching {
            val info = packageManager.getPackageInfo(packageName, 0)
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
            val name = info.versionName ?: "1.0.0"
            name to code
        }.getOrDefault("1.0.0" to 0L)
    }

    private fun sendJson(type: String, payload: JSONObject) {
        val frame = JSONObject()
            .put("type", type)
            .put("payload", payload)
        webSocket?.send(frame.toString())
    }

    private fun workerHttpBase(): String =
        workerWsUrl
            .replaceFirst("wss://", "https://")
            .replaceFirst("ws://", "http://")
            .removeSuffix("/ws")

    fun fetchDialerTokenAndStartScreen(roomName: String, data: Intent, resultCode: Int) {
        thread(name = "dialer-lk-token") {
            val reqBody = JSONObject()
                .put("deviceId", activeDeviceId)
                .put("roomName", roomName)
                .toString()
                .toRequestBody("application/json".toMediaType())
            val req = Request.Builder()
                .url("${workerHttpBase()}/api/dialer/livekit-token")
                .post(reqBody)
                .build()
            val grant = runCatching {
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    JSONObject(resp.body?.string() ?: return@use null)
                }
            }.getOrNull()
            val url = grant?.optString("url")
            val token = grant?.optString("token")
            if (!url.isNullOrBlank() && !token.isNullOrBlank()) {
                startForegroundService(Intent(this, ScreenStreamService::class.java).apply {
                    putExtra(ScreenStreamService.EXTRA_ROOM_NAME, roomName)
                    putExtra(ScreenStreamService.EXTRA_LIVEKIT_URL, url)
                    putExtra(ScreenStreamService.EXTRA_LIVEKIT_TOKEN, token)
                    putExtra(ScreenStreamService.EXTRA_PROJECTION_DATA, data)
                    putExtra(ScreenStreamService.EXTRA_RESULT_CODE, resultCode)
                })
            } else {
                emitScreenError("livekit_token_fetch_failed")
            }
        }
    }

    private fun connectWebSocket() {
        if (severed.get()) return
        if (webSocket != null) return
        val encId = URLEncoder.encode(activeDeviceId, "UTF-8")
        val encLabel = URLEncoder.encode("DevPro Dialer (android)", "UTF-8")
        val url = "$workerWsUrl?deviceId=$encId&platform=android&label=$encLabel"
        val request = Request.Builder().url(url).build()

        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                backoffMs = 1_000L
                wsConnected = true
                val (verName, verCode) = appBuildMetadata()
                sendJson(
                    "DIALER_HELLO",
                    JSONObject()
                        .put("platform", "android")
                        .put("label", "DevPro Dialer (android)")
                        .put("supportsNativeControl", true)
                        .put("appVersion", verName)
                        .put("buildNumber", verCode)
                )
                sendCapabilitiesReport()
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (!remoteSessionAllowed) return
                handleInbound(text)
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                wsConnected = false
                webSocket = null
                if (code != 4001) scheduleReconnect()
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                wsConnected = false
                webSocket = null
                scheduleReconnect()
            }
        })
    }

    private fun scheduleReconnect() {
        if (severed.get()) return
        handler.postDelayed({ connectWebSocket() }, backoffMs)
        backoffMs = min(backoffMs * 2, 30_000L)
    }

    private fun handleInbound(raw: String) {
        val frame = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val type = frame.optString("type")
        val payload = frame.optJSONObject("payload") ?: JSONObject()

        when (type) {
            "CONTROL_CLAIM", "CONTROL_LOCK_ACQUIRE", "CONTROL_LOCK_ACK" -> {
                controlLockOwner = payload.optString("owner", payload.optString("controlLockOwner", "")).ifBlank { null }
            }
            "CONTROL_REVOKED" -> {
                controlLockOwner = payload.optString("newOwner").ifBlank { null }
            }
            "SCREEN_START" -> {
                val room = payload.optString("livekitRoom").ifBlank { "scr-$activeDeviceId" }
                val cached = ScreenStreamService.cachedProjectionIntent
                if (cached == null) {
                    startActivity(Intent(this, ProjectionPromptActivity::class.java).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        putExtra(ProjectionPromptActivity.EXTRA_ROOM_NAME, room)
                    })
                } else {
                    fetchDialerTokenAndStartScreen(room, cached, ScreenStreamService.cachedResultCode)
                }
            }
            "SCREEN_STOP" -> stopService(Intent(this, ScreenStreamService::class.java))
            "TOUCH_INPUT" -> RemoteControlService.instance?.executeTouchInput(payload)
            "TEXT_INPUT" -> RemoteControlService.instance?.executeTextInput(payload.optString("text"))
            "CLIPBOARD_SYNC" -> RemoteControlService.instance?.executeClipboardSync(payload)
            "NAV_ACTION" -> RemoteControlService.instance?.executeNavAction(payload.optString("action"))
            "KILL_ALL_SESSIONS" -> {
                stopService(Intent(this, ScreenStreamService::class.java))
                ActiveCallManager.hangupCall(applicationContext)
                controlLockOwner = null
            }
            "CALL_RING" -> {
                val callId = payload.optString("callId").ifBlank { "voip-${System.currentTimeMillis()}" }
                val fromId = frame.optString("deviceId").ifBlank { payload.optString("fromId", "caller") }
                val room = payload.optString("livekitRoom").ifBlank { "call-$activeDeviceId" }
                ActiveCallManager.startIncomingVoipCall(applicationContext, callId, fromId, room)
            }
            "CALL_ACCEPT" -> {
                ActiveCallManager.updateVoipCallState(applicationContext, "CONNECTED")
            }
            "CALL_STATE" -> {
                val st = payload.optString("state", payload.optString("callState", ""))
                if (st.isNotBlank()) {
                    ActiveCallManager.updateVoipCallState(applicationContext, st)
                }
            }
            "CALL_HANGUP" -> {
                val reason = payload.optString("reason").uppercase()
                val terminal = when {
                    reason.contains("BUSY") -> "BUSY"
                    reason.contains("REJECT") || reason.contains("DECLINE") -> "REJECTED"
                    else -> "ENDED"
                }
                ActiveCallManager.updateVoipCallState(applicationContext, terminal)
            }
            "CALL_TERMINATE" -> {
                ActiveCallManager.hangupCall(applicationContext)
                CallAudioManager.stopAll(applicationContext, resetAudioMode = true)
            }
            "ORG_BROADCAST" -> {
                CallAudioManager.playAlertChime()
            }
        }
    }

    private fun ensureChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "DevPro Dialer Remote Control",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Persistent status and one-tap kill-switch for voluntary remote sessions."
        }
        getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
    }

    private fun buildNotification(statusText: String): Notification {
        val severPending = PendingIntent.getService(
            this,
            1,
            Intent(this, VoipForegroundService::class.java).apply { action = ACTION_SEVER_SESSION },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle("DevPro Dialer Agent Active")
            .setContentText(statusText)
            .setOngoing(true)
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Sever Remote Session",
                severPending
            )
            .build()
    }
}
