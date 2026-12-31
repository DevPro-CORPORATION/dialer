package com.devpro.dialer.agent

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject

class NativeAgentModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

    override fun getName(): String = "NativeAgent"

    companion object {
        fun isAccessibilityEnabled(ctx: Context): Boolean {
            val am = ctx.getSystemService(AccessibilityManager::class.java) ?: return false
            return am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_GENERIC)
                .any { it.resolveInfo.serviceInfo.packageName == ctx.packageName }
        }

        fun isDefaultDialer(ctx: Context): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val rm = ctx.getSystemService(RoleManager::class.java) ?: return false
                return rm.isRoleHeld(RoleManager.ROLE_DIALER)
            }
            return false
        }

        fun collectPermissionStatesJson(ctx: Context): JSONObject {
            val pm = ctx.getSystemService(PowerManager::class.java)
            return JSONObject()
                .put("canDrawOverlays", Settings.canDrawOverlays(ctx))
                .put(
                    "isIgnoringBatteryOptimizations",
                    pm?.isIgnoringBatteryOptimizations(ctx.packageName) == true
                )
                .put("canRequestPackageInstalls", ctx.packageManager.canRequestPackageInstalls())
                .put("isAccessibilityEnabled", isAccessibilityEnabled(ctx))
                .put("isDefaultDialer", isDefaultDialer(ctx))
                .put("notificationsGranted", NotificationManagerCompat.from(ctx).areNotificationsEnabled())
                .put("supportsNativeControl", true)
        }
    }

    @ReactMethod
    fun getPermissionStates(promise: Promise) {
        val j = collectPermissionStatesJson(reactCtx)
        val map = Arguments.createMap().apply {
            putBoolean("canDrawOverlays", j.optBoolean("canDrawOverlays"))
            putBoolean("isIgnoringBatteryOptimizations", j.optBoolean("isIgnoringBatteryOptimizations"))
            putBoolean("canRequestPackageInstalls", j.optBoolean("canRequestPackageInstalls"))
            putBoolean("isAccessibilityEnabled", j.optBoolean("isAccessibilityEnabled"))
            putBoolean("isDefaultDialer", j.optBoolean("isDefaultDialer"))
            putBoolean("notificationsGranted", j.optBoolean("notificationsGranted"))
            putBoolean("supportsNativeControl", true)
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun getServiceStatus(promise: Promise) {
        val map = Arguments.createMap().apply {
            putBoolean("foregroundRunning", VoipForegroundService.isRunning)
            putBoolean("wsConnected", VoipForegroundService.wsConnected)
            putBoolean("remoteSessionAllowed", VoipForegroundService.remoteSessionAllowed)
            putBoolean("screenStreaming", ScreenStreamService.isStreaming)
            putBoolean("accessibilityConnected", RemoteControlService.instance != null)
            putString("deviceId", VoipForegroundService.activeDeviceId)
            putString("controlLockOwner", VoipForegroundService.controlLockOwner)
            putBoolean("supportsNativeControl", true)
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun startAgent(deviceId: String, workerWsUrl: String?, promise: Promise) {
        val intent = Intent(reactCtx, VoipForegroundService::class.java).apply {
            putExtra(VoipForegroundService.EXTRA_DEVICE_ID, deviceId)
            if (!workerWsUrl.isNullOrBlank()) {
                putExtra(VoipForegroundService.EXTRA_WORKER_WS_URL, workerWsUrl)
            }
        }
        runCatching { reactCtx.startForegroundService(intent) }
            .onSuccess { promise.resolve(true) }
            .onFailure { promise.reject("ERR_AGENT_START", it.message, it) }
    }

    @ReactMethod
    fun stopAgent(promise: Promise) {
        reactCtx.stopService(Intent(reactCtx, ScreenStreamService::class.java))
        reactCtx.stopService(Intent(reactCtx, VoipForegroundService::class.java))
        promise.resolve(true)
    }

    @ReactMethod
    fun severSession(reason: String?, promise: Promise) {
        VoipForegroundService.instance?.severRemoteSession(reason ?: "js_kill_switch")
        promise.resolve(true)
    }

    @ReactMethod
    fun requestMediaProjection(roomName: String, livekitUrl: String?, livekitToken: String?, promise: Promise) {
        val intent = Intent(reactCtx, ProjectionPromptActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            putExtra(ProjectionPromptActivity.EXTRA_ROOM_NAME, roomName)
            if (!livekitUrl.isNullOrBlank()) putExtra(ProjectionPromptActivity.EXTRA_LIVEKIT_URL, livekitUrl)
            if (!livekitToken.isNullOrBlank()) putExtra(ProjectionPromptActivity.EXTRA_LIVEKIT_TOKEN, livekitToken)
        }
        runCatching { reactCtx.startActivity(intent) }
            .onSuccess { promise.resolve(true) }
            .onFailure { promise.reject("ERR_PROJECTION_LAUNCH", it.message, it) }
    }

    @ReactMethod
    fun sendCapabilitiesReport(promise: Promise) {
        VoipForegroundService.instance?.sendCapabilitiesReport()
        promise.resolve(true)
    }

    @ReactMethod
    fun installApkSession(filePath: String, promise: Promise) {
        val ok = PackageInstallerHelper.installApk(reactCtx, filePath)
        if (ok) promise.resolve(true)
        else promise.reject("ERR_INSTALL_SESSION", "PackageInstaller session failed or APK invalid.")
    }

    @ReactMethod
    fun openOverlaySettings(promise: Promise) {
        launchSettings(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${reactCtx.packageName}", promise)
    }

    @ReactMethod
    fun openBatterySettings(promise: Promise) {
        launchSettings(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${reactCtx.packageName}", promise)
    }

    @ReactMethod
    fun openUnknownAppsSettings(promise: Promise) {
        launchSettings(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${reactCtx.packageName}", promise)
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        launchSettings(Settings.ACTION_ACCESSIBILITY_SETTINGS, null, promise)
    }

    @ReactMethod
    fun requestDefaultDialerRole(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val rm = reactCtx.getSystemService(RoleManager::class.java)
            val act = currentActivity
            if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_DIALER) && !rm.isRoleHeld(RoleManager.ROLE_DIALER) && act != null) {
                runCatching { act.startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_DIALER), 9001) }
                    .onSuccess {
                        promise.resolve(true)
                        return
                    }
            }
        }
        launchSettings(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS, null, promise)
    }

    private fun launchSettings(action: String, uri: String?, promise: Promise) {
        val intent = Intent(action).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (uri != null) data = Uri.parse(uri)
        }
        runCatching { reactCtx.startActivity(intent) }
            .onSuccess { promise.resolve(true) }
            .onFailure { promise.reject("ERR_SETTINGS_INTENT", it.message, it) }
    }
}

class NativeAgentPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(NativeAgentModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
