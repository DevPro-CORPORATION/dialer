package com.devpro.dialer.agent

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.telecom.Call
import android.telecom.CallAudioState
import android.telecom.TelecomManager
import android.telecom.VideoProfile
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet

data class CallSnapshot(
    val callId: String,
    val number: String,
    val displayName: String,
    val direction: String, // "in" | "out"
    val kind: String,      // "sim" | "voip"
    val state: String,     // "DIALING" | "CONNECTING" | "RINGING" | "ACTIVE" | "HOLDING" | "DISCONNECTING" | "ENDED" | "REJECTED" | "BUSY"
    val muted: Boolean,
    val speaker: Boolean,
    val startedAtMs: Long,
    val connectedAtMs: Long?,
    val livekitRoom: String? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("callId", callId)
        .put("number", number)
        .put("displayName", displayName)
        .put("direction", direction)
        .put("kind", kind)
        .put("state", state)
        .put("muted", muted)
        .put("speaker", speaker)
        .put("startedAtMs", startedAtMs)
        .put("connectedAtMs", connectedAtMs ?: JSONObject.NULL)
        .put("livekitRoom", livekitRoom ?: JSONObject.NULL)
}

/**
 * Process-wide singleton holding the active `android.telecom.Call` (or VoIP call
 * session) so incoming/outgoing cellular and VoIP calls continue working when
 * the React Native JS runtime is backgrounded or dead.
 */
object ActiveCallManager {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArraySet<(CallSnapshot?) -> Unit>()
    private var appContext: Context? = null

    @Volatile
    var activeTelecomCall: Call? = null
        private set

    @Volatile
    var snapshot: CallSnapshot? = null
        private set

    private var muted = false
    private var speaker = false

    private val telecomCallback = object : Call.Callback() {
        override fun onStateChanged(call: Call, state: Int) {
            if (call != activeTelecomCall) return
            val mapped = mapTelecomState(state)
            updateFromTelecom(call, mapped)
        }

        override fun onDetailsChanged(call: Call, details: Call.Details) {
            if (call != activeTelecomCall) return
            updateFromTelecom(call, mapTelecomState(getTelecomCallState(call)))
        }
    }

    fun addListener(listener: (CallSnapshot?) -> Unit) {
        listeners.add(listener)
        listener(snapshot)
    }

    fun removeListener(listener: (CallSnapshot?) -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyListeners(next: CallSnapshot?) {
        mainHandler.post {
            for (l in listeners) {
                runCatching { l(next) }
            }
        }
    }

    fun getTelecomCallState(call: Call): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) call.details.state
        else @Suppress("DEPRECATION") call.state

    private fun mapTelecomState(state: Int): String = when (state) {
        Call.STATE_NEW, Call.STATE_CONNECTING -> "CONNECTING"
        Call.STATE_DIALING, Call.STATE_SELECT_PHONE_ACCOUNT -> "DIALING"
        Call.STATE_RINGING -> "RINGING"
        Call.STATE_ACTIVE -> "ACTIVE"
        Call.STATE_HOLDING -> "HOLDING"
        Call.STATE_DISCONNECTING -> "DISCONNECTING"
        Call.STATE_DISCONNECTED -> "ENDED"
        else -> "CONNECTING"
    }

    fun bindContext(ctx: Context) {
        if (appContext == null) {
            appContext = ctx.applicationContext
        }
    }

    fun onTelecomCallAdded(ctx: Context, call: Call) {
        bindContext(ctx)
        activeTelecomCall?.unregisterCallback(telecomCallback)
        activeTelecomCall = call
        muted = false
        speaker = false
        call.registerCallback(telecomCallback)
        val state = mapTelecomState(getTelecomCallState(call))
        updateFromTelecom(call, state)
    }

    fun onTelecomCallRemoved(ctx: Context, call: Call) {
        bindContext(ctx)
        call.unregisterCallback(telecomCallback)
        if (activeTelecomCall == call) {
            activeTelecomCall = null
            CallAudioManager.stopAll(ctx, resetAudioMode = true)
            CallForegroundService.stop(ctx)
            snapshot = null
            notifyListeners(null)
        }
    }

    fun onAudioStateChanged(audioState: CallAudioState) {
        muted = audioState.isMuted
        speaker = audioState.route == CallAudioState.ROUTE_SPEAKER
        snapshot = snapshot?.copy(muted = muted, speaker = speaker)
        notifyListeners(snapshot)
    }

    private fun updateFromTelecom(call: Call, stateStr: String) {
        val number = call.details?.handle?.schemeSpecificPart?.takeIf { it.isNotBlank() } ?: "Unknown"
        val contactName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            call.details?.contactDisplayName?.takeIf { it.isNotBlank() }
        } else null
        val display = call.details?.callerDisplayName?.takeIf { it.isNotBlank() }
            ?: contactName
            ?: number
        val isIncoming = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            call.details?.callDirection == Call.Details.DIRECTION_INCOMING
        } else {
            stateStr == "RINGING"
        }
        val prev = snapshot
        val started = if (prev != null && prev.kind == "sim") prev.startedAtMs else System.currentTimeMillis()
        val connected = when {
            stateStr == "ACTIVE" && prev?.connectedAtMs != null -> prev.connectedAtMs
            stateStr == "ACTIVE" -> System.currentTimeMillis()
            else -> prev?.connectedAtMs
        }
        val next = CallSnapshot(
            callId = prev?.takeIf { it.kind == "sim" }?.callId ?: "sim-$started",
            number = number,
            displayName = display,
            direction = if (isIncoming) "in" else "out",
            kind = "sim",
            state = stateStr,
            muted = muted,
            speaker = speaker,
            startedAtMs = started,
            connectedAtMs = connected,
        )
        snapshot = next
        notifyListeners(next)

        val ctx = appContext ?: return
        when (stateStr) {
            "RINGING" -> {
                CallAudioManager.startIncomingRing(ctx)
                CallForegroundService.startIncoming(ctx, next)
                IncomingCallActivity.launch(ctx)
            }
            "ACTIVE" -> {
                CallAudioManager.stopIncomingRing()
                CallAudioManager.stopRingback()
                CallForegroundService.startOngoing(ctx, next)
            }
            "DIALING", "CONNECTING" -> {
                CallForegroundService.startOngoing(ctx, next)
            }
            "ENDED" -> {
                CallAudioManager.stopAll(ctx, resetAudioMode = true)
                CallForegroundService.stop(ctx)
            }
        }
    }

    /**
     * Places a real physical SIM / cellular call using `TelecomManager.placeCall()`.
     * Never silently falls back to `ACTION_DIAL`.
     */
    fun placeSimCall(context: Context, rawNumber: String): Result<String> {
        bindContext(context)
        val cleaned = rawNumber.trim().replace(Regex("[\\s\\-()]"), "")
        if (cleaned.isEmpty()) {
            return Result.failure(IllegalArgumentException("Empty phone number"))
        }
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CALL_PHONE
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            return Result.failure(SecurityException("CALL_PHONE permission not granted"))
        }
        val tm = context.getSystemService(TelecomManager::class.java)
            ?: return Result.failure(IllegalStateException("TelecomManager unavailable"))

        val uri = Uri.fromParts("tel", cleaned, null)
        val extras = Bundle().apply {
            putBoolean(TelecomManager.EXTRA_START_CALL_WITH_SPEAKERPHONE, false)
        }
        return runCatching {
            tm.placeCall(uri, extras)
            cleaned
        }
    }

    // ---- VoIP Call Lifecycle (Native Audio + Lockscreen Notification) ----

    fun startOutgoingVoipCall(
        context: Context,
        callId: String,
        number: String,
        displayName: String,
        livekitRoom: String? = null
    ) {
        bindContext(context)
        muted = false
        speaker = false
        val next = CallSnapshot(
            callId = callId,
            number = number,
            displayName = displayName.ifBlank { number },
            direction = "out",
            kind = "voip",
            state = "DIALING",
            muted = false,
            speaker = false,
            startedAtMs = System.currentTimeMillis(),
            connectedAtMs = null,
            livekitRoom = livekitRoom,
        )
        snapshot = next
        CallAudioManager.startOutgoingRingback(context)
        CallForegroundService.startOngoing(context, next)
        notifyListeners(next)
    }

    fun startIncomingVoipCall(
        context: Context,
        callId: String,
        fromId: String,
        livekitRoom: String? = null
    ) {
        bindContext(context)
        muted = false
        speaker = false
        val next = CallSnapshot(
            callId = callId,
            number = fromId,
            displayName = fromId,
            direction = "in",
            kind = "voip",
            state = "RINGING",
            muted = false,
            speaker = false,
            startedAtMs = System.currentTimeMillis(),
            connectedAtMs = null,
            livekitRoom = livekitRoom,
        )
        snapshot = next
        CallAudioManager.startIncomingRing(context)
        CallForegroundService.startIncoming(context, next)
        IncomingCallActivity.launch(context)
        notifyListeners(next)
    }

    fun updateVoipCallState(context: Context, rawState: String) {
        bindContext(context)
        val normalized = rawState.uppercase()
        val prev = snapshot ?: return
        if (prev.kind != "voip") return

        if (normalized in setOf("CONNECTED", "ACTIVE", "REJECTED", "BUSY", "ENDED", "DISCONNECTED")) {
            CallAudioManager.stopRingback()
            CallAudioManager.stopIncomingRing()
        }

        if (normalized in setOf("REJECTED", "BUSY", "ENDED", "DISCONNECTED")) {
            CallAudioManager.stopAll(context, resetAudioMode = true)
            CallForegroundService.stop(context)
            snapshot = null
            notifyListeners(null)
            return
        }

        val mapped = if (normalized == "CONNECTED") "ACTIVE" else normalized
        val next = prev.copy(
            state = mapped,
            connectedAtMs = if (mapped == "ACTIVE") (prev.connectedAtMs ?: System.currentTimeMillis()) else prev.connectedAtMs
        )
        snapshot = next
        CallForegroundService.startOngoing(context, next)
        notifyListeners(next)
    }

    // ---- Shared Call Actions (Work for both SIM Telecom and VoIP) ----

    fun answerCall(context: Context): Boolean {
        bindContext(context)
        CallAudioManager.stopIncomingRing()
        val call = activeTelecomCall
        if (call != null) {
            runCatching { call.answer(VideoProfile.STATE_AUDIO_ONLY) }
            return true
        }
        val current = snapshot ?: return false
        if (current.kind == "voip") {
            VoipForegroundService.instance?.sendCallAccept(current.number, current.callId, current.livekitRoom)
            updateVoipCallState(context, "ACTIVE")
            return true
        }
        return false
    }

    fun rejectCall(context: Context): Boolean {
        bindContext(context)
        CallAudioManager.stopAll(context, resetAudioMode = true)
        val call = activeTelecomCall
        if (call != null) {
            runCatching { call.reject(false, null) }
            CallForegroundService.stop(context)
            return true
        }
        val current = snapshot ?: return false
        if (current.kind == "voip") {
            VoipForegroundService.instance?.sendCallHangup(current.number, current.callId, "declined")
            updateVoipCallState(context, "REJECTED")
            return true
        }
        return false
    }

    fun hangupCall(context: Context): Boolean {
        bindContext(context)
        CallAudioManager.stopAll(context, resetAudioMode = true)
        val call = activeTelecomCall
        if (call != null) {
            val st = getTelecomCallState(call)
            runCatching {
                if (st == Call.STATE_RINGING) call.reject(false, null)
                else call.disconnect()
            }
            CallForegroundService.stop(context)
            return true
        }
        val current = snapshot
        if (current != null && current.kind == "voip") {
            VoipForegroundService.instance?.sendCallHangup(current.number, current.callId, "hangup")
            updateVoipCallState(context, "ENDED")
            return true
        }
        CallForegroundService.stop(context)
        snapshot = null
        notifyListeners(null)
        return true
    }

    fun toggleMute(context: Context, desired: Boolean? = null): Boolean {
        bindContext(context)
        val next = desired ?: !muted
        muted = next
        val svc = DevProInCallService.instance
        if (activeTelecomCall != null && svc != null) {
            runCatching { svc.setMuted(next) }
        } else {
            CallAudioManager.setMuted(context, next)
        }
        snapshot = snapshot?.copy(muted = next)
        notifyListeners(snapshot)
        return next
    }

    fun toggleSpeaker(context: Context, desired: Boolean? = null): Boolean {
        bindContext(context)
        val next = desired ?: !speaker
        speaker = next
        val svc = DevProInCallService.instance
        if (activeTelecomCall != null && svc != null) {
            val route = if (next) CallAudioState.ROUTE_SPEAKER else CallAudioState.ROUTE_WIRED_OR_EARPIECE
            runCatching { svc.setAudioRoute(route) }
        } else {
            CallAudioManager.setSpeaker(context, next)
        }
        snapshot = snapshot?.copy(speaker = next)
        notifyListeners(snapshot)
        return next
    }

    fun sendDtmf(digitStr: String): Boolean {
        val digit = digitStr.firstOrNull() ?: return false
        val call = activeTelecomCall
        if (call != null) {
            runCatching {
                call.playDtmfTone(digit)
                mainHandler.postDelayed({ runCatching { call.stopDtmfTone() } }, 160L)
            }
            return true
        }
        CallAudioManager.playDtmf(digit)
        return true
    }
}
