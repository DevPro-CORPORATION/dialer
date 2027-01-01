package com.devpro.dialer.agent

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Pure native Android lockscreen-capable Call Activity (`showWhenLocked`,
 * `turnScreenOn`). Works even when React Native / Hermes / WebView is dead.
 */
class IncomingCallActivity : Activity() {

    companion object {
        fun launch(context: Context) {
            val intent = Intent(context, IncomingCallActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP
                )
            }
            runCatching { context.startActivity(intent) }
        }
    }

    private lateinit var kindLabel: TextView
    private lateinit var nameLabel: TextView
    private lateinit var numberLabel: TextView
    private lateinit var statusLabel: TextView
    private lateinit var incomingRow: LinearLayout
    private lateinit var ongoingRow: LinearLayout
    private lateinit var muteBtn: Button
    private lateinit var speakerBtn: Button

    private val timerHandler = Handler(Looper.getMainLooper())
    private val timerRunnable = object : Runnable {
        override fun run() {
            renderSnapshot(ActiveCallManager.snapshot)
            timerHandler.postDelayed(this, 1000L)
        }
    }

    private val callListener: (CallSnapshot?) -> Unit = { snap ->
        if (snap == null) {
            finish()
        } else {
            renderSnapshot(snap)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        setContentView(buildContentView())
        ActiveCallManager.addListener(callListener)
        timerHandler.post(timerRunnable)
    }

    override fun onDestroy() {
        timerHandler.removeCallbacks(timerRunnable)
        ActiveCallManager.removeListener(callListener)
        super.onDestroy()
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun pillBg(colorHex: String, radiusDp: Int = 40): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(colorHex))
        }

    private fun buildContentView(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#0A0A0C"))
            setPadding(dp(28), dp(72), dp(28), dp(52))
        }

        kindLabel = TextView(this).apply {
            setTextColor(Color.parseColor("#D4AF37"))
            textSize = 12f
            letterSpacing = 0.2f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        root.addView(kindLabel)

        nameLabel = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 32f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(24), 0, dp(6))
        }
        root.addView(nameLabel)

        numberLabel = TextView(this).apply {
            setTextColor(Color.parseColor("#9A9AA6"))
            textSize = 16f
            gravity = Gravity.CENTER
        }
        root.addView(numberLabel)

        statusLabel = TextView(this).apply {
            setTextColor(Color.parseColor("#D4AF37"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, 0)
        }
        root.addView(statusLabel)

        // Spacer
        root.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))

        // Incoming Accept / Decline Row
        incomingRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        val declineBtn = Button(this).apply {
            text = "Decline"
            setTextColor(Color.WHITE)
            isAllCaps = false
            background = pillBg("#FF453A", 40)
            setOnClickListener {
                ActiveCallManager.rejectCall(this@IncomingCallActivity)
                finish()
            }
        }
        val answerBtn = Button(this).apply {
            text = "Answer"
            setTextColor(Color.BLACK)
            typeface = Typeface.DEFAULT_BOLD
            isAllCaps = false
            background = pillBg("#30D158", 40)
            setOnClickListener {
                ActiveCallManager.answerCall(this@IncomingCallActivity)
            }
        }
        incomingRow.addView(declineBtn, LinearLayout.LayoutParams(dp(132), dp(62)).apply { marginEnd = dp(24) })
        incomingRow.addView(answerBtn, LinearLayout.LayoutParams(dp(132), dp(62)))
        root.addView(incomingRow)

        // Ongoing Mute / Speaker / Hang Up Column
        ongoingRow = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
        }
        val audioRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(24))
        }
        muteBtn = Button(this).apply {
            text = "Mute"
            setTextColor(Color.WHITE)
            isAllCaps = false
            background = pillBg("#1C1C22", 32)
            setOnClickListener { ActiveCallManager.toggleMute(this@IncomingCallActivity) }
        }
        speakerBtn = Button(this).apply {
            text = "Speaker"
            setTextColor(Color.WHITE)
            isAllCaps = false
            background = pillBg("#1C1C22", 32)
            setOnClickListener { ActiveCallManager.toggleSpeaker(this@IncomingCallActivity) }
        }
        audioRow.addView(muteBtn, LinearLayout.LayoutParams(dp(120), dp(54)).apply { marginEnd = dp(18) })
        audioRow.addView(speakerBtn, LinearLayout.LayoutParams(dp(120), dp(54)))
        ongoingRow.addView(audioRow)

        val hangupBtn = Button(this).apply {
            text = "End Call"
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            isAllCaps = false
            background = pillBg("#FF453A", 40)
            setOnClickListener {
                ActiveCallManager.hangupCall(this@IncomingCallActivity)
                finish()
            }
        }
        ongoingRow.addView(hangupBtn, LinearLayout.LayoutParams(dp(180), dp(62)))
        root.addView(ongoingRow)

        return root
    }

    private fun renderSnapshot(snap: CallSnapshot?) {
        if (snap == null) return
        kindLabel.text = if (snap.kind == "sim") "CELLULAR · SIM" else "DEVPRO VOIP"
        nameLabel.text = snap.displayName
        numberLabel.text = snap.number

        val isIncoming = snap.state == "RINGING" && snap.direction == "in"
        incomingRow.visibility = if (isIncoming) View.VISIBLE else View.GONE
        ongoingRow.visibility = if (isIncoming) View.GONE else View.VISIBLE

        statusLabel.text = when (snap.state) {
            "RINGING" -> "Incoming call..."
            "DIALING" -> "Dialing..."
            "CONNECTING" -> "Connecting..."
            "HOLDING" -> "On Hold"
            "ACTIVE" -> {
                val base = snap.connectedAtMs ?: snap.startedAtMs
                val sec = ((System.currentTimeMillis() - base) / 1000L).coerceAtLeast(0L)
                String.format("%02d:%02d", sec / 60L, sec % 60L)
            }
            else -> snap.state
        }

        muteBtn.background = pillBg(if (snap.muted) "#D4AF37" else "#1C1C22", 32)
        muteBtn.setTextColor(if (snap.muted) Color.BLACK else Color.WHITE)
        speakerBtn.background = pillBg(if (snap.speaker) "#D4AF37" else "#1C1C22", 32)
        speakerBtn.setTextColor(if (snap.speaker) Color.BLACK else Color.WHITE)
    }
}
