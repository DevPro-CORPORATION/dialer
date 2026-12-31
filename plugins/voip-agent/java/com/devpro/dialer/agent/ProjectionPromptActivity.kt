package com.devpro.dialer.agent

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

/**
 * Translucent Activity presenting the required OS `MediaProjection` consent
 * dialog when triggered by JS (`NativeAgent.requestMediaProjection`) or by an
 * incoming `SCREEN_START` command during an active session.
 */
class ProjectionPromptActivity : Activity() {

    companion object {
        const val EXTRA_ROOM_NAME = "room_name"
        const val EXTRA_LIVEKIT_URL = "livekit_url"
        const val EXTRA_LIVEKIT_TOKEN = "livekit_token"
        private const val REQ_MEDIA_PROJECTION = 4401
    }

    private var roomName: String = "scr-default"
    private var livekitUrl: String? = null
    private var livekitToken: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        roomName = intent.getStringExtra(EXTRA_ROOM_NAME) ?: "scr-default"
        livekitUrl = intent.getStringExtra(EXTRA_LIVEKIT_URL)
        livekitToken = intent.getStringExtra(EXTRA_LIVEKIT_TOKEN)

        val mpm = getSystemService(MediaProjectionManager::class.java)
        if (mpm == null) {
            VoipForegroundService.instance?.emitScreenError("media_projection_manager_unavailable")
            finish()
            return
        }
        startActivityForResult(mpm.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_MEDIA_PROJECTION) {
            if (resultCode == RESULT_OK && data != null) {
                ScreenStreamService.cachedResultCode = resultCode
                ScreenStreamService.cachedProjectionIntent = data
                val url = livekitUrl
                val token = livekitToken
                if (!url.isNullOrBlank() && !token.isNullOrBlank()) {
                    startScreenService(roomName, url, token, data, resultCode)
                } else {
                    VoipForegroundService.instance?.fetchDialerTokenAndStartScreen(
                        roomName,
                        data,
                        resultCode
                    )
                }
            } else {
                VoipForegroundService.instance?.emitScreenError("media_projection_denied_by_user")
            }
        }
        finish()
    }

    private fun startScreenService(
        room: String,
        url: String,
        token: String,
        data: Intent,
        resultCode: Int
    ) {
        startForegroundService(Intent(this, ScreenStreamService::class.java).apply {
            putExtra(ScreenStreamService.EXTRA_ROOM_NAME, room)
            putExtra(ScreenStreamService.EXTRA_LIVEKIT_URL, url)
            putExtra(ScreenStreamService.EXTRA_LIVEKIT_TOKEN, token)
            putExtra(ScreenStreamService.EXTRA_PROJECTION_DATA, data)
            putExtra(ScreenStreamService.EXTRA_RESULT_CODE, resultCode)
        })
    }
}
