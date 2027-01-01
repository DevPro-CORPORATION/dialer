package com.devpro.dialer.agent

import android.telecom.Call
import android.telecom.CallAudioState
import android.telecom.InCallService

/**
 * Native Android `InCallService` binding `com.devpro.dialer` to the Telecom
 * subsystem for real physical SIM / cellular calls (requires `ROLE_DIALER`).
 * Works independently of React Native / WebView lifecycle.
 */
class DevProInCallService : InCallService() {

    companion object {
        @Volatile
        var instance: DevProInCallService? = null
            private set
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        ActiveCallManager.bindContext(applicationContext)
    }

    override fun onCallAdded(call: Call) {
        super.onCallAdded(call)
        ActiveCallManager.onTelecomCallAdded(applicationContext, call)
    }

    override fun onCallRemoved(call: Call) {
        super.onCallRemoved(call)
        ActiveCallManager.onTelecomCallRemoved(applicationContext, call)
    }

    @Deprecated("Deprecated in Java")
    override fun onCallAudioStateChanged(audioState: CallAudioState) {
        @Suppress("DEPRECATION")
        super.onCallAudioStateChanged(audioState)
        ActiveCallManager.onAudioStateChanged(audioState)
    }

    override fun onDestroy() {
        if (instance == this) instance = null
        super.onDestroy()
    }
}
