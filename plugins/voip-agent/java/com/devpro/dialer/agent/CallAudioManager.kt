package com.devpro.dialer.agent

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Process-wide native Android audio controller for calls.
 * Completely independent of React Native / WebView `<audio>`.
 *
 * - Outgoing VoIP calls: acquires `MODE_IN_COMMUNICATION` + transient voice
 *   focus and plays native `ToneGenerator(STREAM_VOICE_CALL, 80)`
 *   (`TONE_SUP_RINGTONE`). Stops immediately on CONNECTED / REJECTED / BUSY / ENDED.
 * - Incoming VoIP & SIM calls: plays `RingtoneManager.TYPE_RINGTONE` + `Vibrator`
 *   respecting ringer mode (`NORMAL` / `VIBRATE` / `SILENT`).
 */
object CallAudioManager {
    private const val RINGBACK_SAFETY_TIMEOUT_MS = 60_000L
    private const val RING_LOOP_POLL_MS = 2_500L

    private val mainHandler = Handler(Looper.getMainLooper())
    private var focusRequest: AudioFocusRequest? = null
    private var toneGenerator: ToneGenerator? = null
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null
    private var isRingbackActive = false
    private var isIncomingRingActive = false

    private val ringbackTimeoutRunnable = Runnable {
        stopRingback()
    }

    private val legacyRingLoopRunnable = object : Runnable {
        override fun run() {
            if (!isIncomingRingActive) return
            runCatching {
                if (ringtone?.isPlaying == false) {
                    ringtone?.play()
                }
            }
            mainHandler.postDelayed(this, RING_LOOP_POLL_MS)
        }
    }

    @Synchronized
    fun startOutgoingRingback(context: Context) {
        stopIncomingRing()
        if (isRingbackActive) return
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(AudioManager::class.java) ?: return

        acquireVoiceFocus(am)
        runCatching { am.mode = AudioManager.MODE_IN_COMMUNICATION }

        runCatching {
            val tg = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 80)
            tg.startTone(ToneGenerator.TONE_SUP_RINGTONE)
            toneGenerator = tg
            isRingbackActive = true
            mainHandler.removeCallbacks(ringbackTimeoutRunnable)
            mainHandler.postDelayed(ringbackTimeoutRunnable, RINGBACK_SAFETY_TIMEOUT_MS)
        }
    }

    @Synchronized
    fun stopRingback() {
        mainHandler.removeCallbacks(ringbackTimeoutRunnable)
        isRingbackActive = false
        runCatching {
            toneGenerator?.stopTone()
            toneGenerator?.release()
        }
        toneGenerator = null
    }

    @Synchronized
    fun startIncomingRing(context: Context) {
        stopRingback()
        if (isIncomingRingActive) return
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(AudioManager::class.java) ?: return
        isIncomingRingActive = true

        val ringerMode = am.ringerMode
        if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
            runCatching {
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val rt = RingtoneManager.getRingtone(appCtx, uri)
                if (rt != null) {
                    rt.audioAttributes = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        rt.isLooping = true
                    } else {
                        mainHandler.postDelayed(legacyRingLoopRunnable, RING_LOOP_POLL_MS)
                    }
                    rt.play()
                    ringtone = rt
                }
            }
        }

        if (ringerMode == AudioManager.RINGER_MODE_NORMAL || ringerMode == AudioManager.RINGER_MODE_VIBRATE) {
            runCatching {
                val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    appCtx.getSystemService(VibratorManager::class.java)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    appCtx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                vibrator = vib
                val pattern = longArrayOf(0, 800, 600)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vib?.vibrate(VibrationEffect.createWaveform(pattern, 0))
                } else {
                    @Suppress("DEPRECATION")
                    vib?.vibrate(pattern, 0)
                }
            }
        }
    }

    @Synchronized
    fun stopIncomingRing() {
        isIncomingRingActive = false
        mainHandler.removeCallbacks(legacyRingLoopRunnable)
        runCatching { ringtone?.stop() }
        ringtone = null
        runCatching { vibrator?.cancel() }
        vibrator = null
    }

    @Synchronized
    fun stopAll(context: Context, resetAudioMode: Boolean = true) {
        stopRingback()
        stopIncomingRing()
        if (resetAudioMode) {
            val am = context.applicationContext.getSystemService(AudioManager::class.java)
            if (am != null) {
                abandonVoiceFocus(am)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    runCatching { am.clearCommunicationDevice() }
                } else {
                    @Suppress("DEPRECATION")
                    runCatching { am.isSpeakerphoneOn = false }
                }
                runCatching { am.isMicrophoneMute = false }
                runCatching { am.mode = AudioManager.MODE_NORMAL }
            }
        }
    }

    fun setMuted(context: Context, muted: Boolean) {
        val am = context.applicationContext.getSystemService(AudioManager::class.java) ?: return
        runCatching { am.isMicrophoneMute = muted }
    }

    fun setSpeaker(context: Context, speaker: Boolean) {
        val am = context.applicationContext.getSystemService(AudioManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching {
                if (speaker) {
                    val spk = am.availableCommunicationDevices.firstOrNull {
                        it.type == android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                    }
                    if (spk != null) {
                        am.setCommunicationDevice(spk)
                    }
                    Unit
                } else {
                    val ear = am.availableCommunicationDevices.firstOrNull {
                        it.type == android.media.AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                    }
                    if (ear != null) {
                        am.setCommunicationDevice(ear)
                    } else {
                        am.clearCommunicationDevice()
                    }
                    Unit
                }
            }
        } else {
            @Suppress("DEPRECATION")
            runCatching { am.isSpeakerphoneOn = speaker }
        }
    }

    fun playDtmf(digit: Char) {
        val tone = when (digit) {
            '0' -> ToneGenerator.TONE_DTMF_0
            '1' -> ToneGenerator.TONE_DTMF_1
            '2' -> ToneGenerator.TONE_DTMF_2
            '3' -> ToneGenerator.TONE_DTMF_3
            '4' -> ToneGenerator.TONE_DTMF_4
            '5' -> ToneGenerator.TONE_DTMF_5
            '6' -> ToneGenerator.TONE_DTMF_6
            '7' -> ToneGenerator.TONE_DTMF_7
            '8' -> ToneGenerator.TONE_DTMF_8
            '9' -> ToneGenerator.TONE_DTMF_9
            '*' -> ToneGenerator.TONE_DTMF_S
            '#' -> ToneGenerator.TONE_DTMF_P
            else -> return
        }
        runCatching {
            val tg = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70)
            tg.startTone(tone, 140)
            mainHandler.postDelayed({ runCatching { tg.release() } }, 220L)
        }
    }

    /** Short native notification chime for high-priority `ORG_BROADCAST` alerts. */
    fun playAlertChime() {
        runCatching {
            val tg = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 85)
            tg.startTone(ToneGenerator.TONE_PROP_BEEP2, 280)
            mainHandler.postDelayed({ runCatching { tg.release() } }, 400L)
        }
    }

    private fun acquireVoiceFocus(am: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setOnAudioFocusChangeListener { }
                .build()
            focusRequest = req
            runCatching { am.requestAudioFocus(req) }
        } else {
            @Suppress("DEPRECATION")
            runCatching {
                am.requestAudioFocus(
                    null,
                    AudioManager.STREAM_VOICE_CALL,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                )
            }
        }
    }

    private fun abandonVoiceFocus(am: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { req ->
                runCatching { am.abandonAudioFocusRequest(req) }
            }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            runCatching { am.abandonAudioFocus(null) }
        }
    }
}
