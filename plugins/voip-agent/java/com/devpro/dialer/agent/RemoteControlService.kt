package com.devpro.dialer.agent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Path
import android.os.Bundle
import android.os.PowerManager
import android.util.DisplayMetrics
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/**
 * Consent-based AccessibilityService executing TOUCH_INPUT, NAV_ACTION,
 * TEXT_INPUT, and CLIPBOARD_SYNC only while an active remote assistance
 * session is permitted by the user. `canRetrieveWindowContent` stays false.
 */
class RemoteControlService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: RemoteControlService? = null
            private set
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        VoipForegroundService.instance?.sendCapabilitiesReport()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    override fun onDestroy() {
        instance = null
        VoipForegroundService.instance?.sendCapabilitiesReport()
        super.onDestroy()
    }

    fun executeTouchInput(payload: JSONObject) {
        if (!VoipForegroundService.remoteSessionAllowed) return
        val metrics: DisplayMetrics = resources.displayMetrics
        val w = metrics.widthPixels.toFloat()
        val h = metrics.heightPixels.toFloat()

        val xNorm = payload.optDouble("xNorm", -1.0).toFloat()
        val yNorm = payload.optDouble("yNorm", -1.0).toFloat()
        if (xNorm !in 0f..1f || yNorm !in 0f..1f) return

        val action = payload.optString("action", "tap")
        val path = Path().apply { moveTo(xNorm * w, yNorm * h) }
        val durationMs = when (action) {
            "swipe" -> {
                val endX = payload.optDouble("endXNorm", xNorm.toDouble()).toFloat().coerceIn(0f, 1f)
                val endY = payload.optDouble("endYNorm", yNorm.toDouble()).toFloat().coerceIn(0f, 1f)
                path.lineTo(endX * w, endY * h)
                payload.optLong("durationMs", 220L).coerceIn(40L, 2_000L)
            }
            "long_press" -> payload.optLong("durationMs", 650L).coerceIn(500L, 3_000L)
            else -> 40L
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs)
        runCatching {
            val ok = dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
            if (!ok) {
                VoipForegroundService.instance?.emitScreenError("gesture_dispatch_rejected")
            }
        }.onFailure { err ->
            VoipForegroundService.instance?.emitScreenError("accessibility_error: ${err.message}")
        }
    }

    fun executeTextInput(text: String) {
        if (!VoipForegroundService.remoteSessionAllowed || text.isEmpty()) return
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    fun executeClipboardSync(payload: JSONObject) {
        if (!VoipForegroundService.remoteSessionAllowed) return
        if (payload.optString("direction") != "push") return
        val text = payload.optString("text")
        if (text.isEmpty()) return
        getSystemService(ClipboardManager::class.java)
            ?.setPrimaryClip(ClipData.newPlainText("devpro-dialer-sync", text))
    }

    @Suppress("DEPRECATION")
    fun executeNavAction(action: String) {
        if (!VoipForegroundService.remoteSessionAllowed) return
        when (action.lowercase()) {
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "lock" -> performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
            "wake" -> {
                val pm = getSystemService(PowerManager::class.java) ?: return
                val wl = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "devpro:remote-wake"
                )
                wl.acquire(3_000L)
            }
        }
    }
}
