package com.eco.eco_mobile

import android.Manifest
import android.app.Activity
import android.app.ForegroundServiceStartNotAllowedException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.app.ActivityCompat
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

internal class MoriLiveActivityBridge(
    private val activity: Activity,
    messenger: BinaryMessenger,
) {
    private val app: Context = activity.applicationContext
    private val channel = MethodChannel(messenger, "eco_mobile/live_activity")
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingLink: Map<String, String>? = null
    private var pendingPermissionResult: MethodChannel.Result? = null

    init {
        MoriLiveActivityNotifier.ensureChannels(app)
        MoriLiveActivityService.onSessionStopped = {
            mainHandler.post {
                channel.invokeMethod("activityStopped", null)
            }
        }
        channel.setMethodCallHandler { call, result ->
            handle(call, result)
        }
        handleIntent(activity.intent)
    }

    fun handleIntent(intent: Intent?) {
        if (intent == null || intent.action != MoriLiveActivityNotifier.ACTION_OPEN_THREAD) return
        val threadId = intent.getStringExtra(MoriLiveActivityNotifier.EXTRA_THREAD_ID)?.trim()
        val desktopId = intent.getStringExtra(MoriLiveActivityNotifier.EXTRA_DESKTOP_ID)?.trim()
        if (threadId.isNullOrEmpty() || desktopId.isNullOrEmpty()) return
        pendingLink = mapOf(
            "threadId" to threadId,
            "desktopId" to desktopId,
        )
        // Consume extras so configuration changes do not replay the same deep link.
        intent.action = null
        intent.removeExtra(MoriLiveActivityNotifier.EXTRA_THREAD_ID)
        intent.removeExtra(MoriLiveActivityNotifier.EXTRA_DESKTOP_ID)
        channel.invokeMethod("linkAvailable", null)
    }

    fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ): Boolean {
        if (requestCode != REQUEST_CODE_NOTIFICATIONS) return false
        val callback = pendingPermissionResult
        pendingPermissionResult = null
        if (callback == null) return true
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED &&
            MoriLiveActivityNotifier.hasNotificationPermission(app)
        callback.success(granted)
        return true
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        MoriLiveActivityService.onSessionStopped = null
        pendingPermissionResult = null
    }

    private fun handle(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "takeLink" -> {
                val link = pendingLink
                pendingLink = null
                result.success(link)
            }
            "foregroundReady", "foregroundGone", "beginLocalRead", "endLocalRead" -> {
                result.success(null)
            }
            "available" -> {
                // APNs automatic push-to-start is iOS-only.
                result.success(false)
            }
            "localAvailable" -> {
                result.success(true)
            }
            "liveUpdateStatus" -> {
                result.success(
                    mapOf(
                        "notificationsGranted" to MoriLiveActivityNotifier.hasNotificationPermission(app),
                        "promotedSupported" to (Build.VERSION.SDK_INT >= 36),
                        "promotedGranted" to MoriLiveActivityNotifier.canPostPromotedNotifications(app),
                    ),
                )
            }
            "requestNotificationPermission" -> {
                requestNotificationPermission(result)
            }
            "openPromotionSettings" -> {
                openPromotionSettings()
                result.success(null)
            }
            "openNotificationSettings" -> {
                openNotificationSettings()
                result.success(null)
            }
            "current" -> {
                val session = MoriLiveActivityService.activeSession
                result.success(
                    session?.let {
                        mapOf(
                            "id" to it.id,
                            "threadId" to it.threadId,
                            "desktopId" to it.desktopId,
                            "kind" to "local",
                        )
                    },
                )
            }
            "stop" -> {
                val id = call.argument<String>("id")
                val active = MoriLiveActivityService.activeSession
                if (id == null || active == null || active.id == id) {
                    MoriLiveActivityService.stop(app)
                    MoriLiveActivityNotifier.cancelAlert(app)
                }
                result.success(null)
            }
            "clearRegistration" -> {
                MoriLiveActivityService.stop(app)
                MoriLiveActivityNotifier.cancelAll(app)
                result.success(null)
            }
            "syncLocal" -> {
                syncLocal(call, result)
            }
            else -> result.notImplemented()
        }
    }

    private fun requestNotificationPermission(result: MethodChannel.Result) {
        if (MoriLiveActivityNotifier.hasNotificationPermission(app)) {
            result.success(true)
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            result.success(false)
            return
        }
        if (pendingPermissionResult != null) {
            result.error("permission_in_progress", "Notification permission request already in progress.", null)
            return
        }
        pendingPermissionResult = result
        ActivityCompat.requestPermissions(
            activity,
            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            REQUEST_CODE_NOTIFICATIONS,
        )
    }

    private fun openPromotionSettings() {
        val intent = if (Build.VERSION.SDK_INT >= 36) {
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
            }
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
            }
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            activity.startActivity(intent)
        } catch (_: Exception) {
            openNotificationSettings()
        }
    }

    private fun openNotificationSettings() {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
            activity.startActivity(intent)
        } catch (_: Exception) {
            // No settings activity available on this device.
        }
    }

    private fun syncLocal(call: MethodCall, result: MethodChannel.Result) {
        val threadId = call.argument<String>("threadId")?.trim()
        val desktopId = call.argument<String>("desktopId")?.trim()
        val phase = MoriLiveActivityNotifier.Phase.fromWire(call.argument<String>("phase"))
        if (threadId.isNullOrEmpty() || desktopId.isNullOrEmpty() || phase == null) {
            result.success(null)
            return
        }

        val start = call.argument<Boolean>("start") == true
        if (!MoriLiveActivityNotifier.hasNotificationPermission(app)) {
            if (MoriLiveActivityService.activeSession != null) {
                MoriLiveActivityService.stop(app)
                MoriLiveActivityNotifier.cancelAlert(app)
            }
            if (start) {
                result.error(
                    "notifications_disabled",
                    "Notification permission is required for live task updates.",
                    null,
                )
            } else {
                result.success(null)
            }
            return
        }

        val payload = MoriLiveActivityNotifier.Payload(
            threadId = threadId,
            desktopId = desktopId,
            phase = phase,
            language = call.argument<String>("language") ?: "en",
            title = call.argument<String>("title")?.take(120),
            preview = if (phase == MoriLiveActivityNotifier.Phase.COMPLETED) {
                call.argument<String>("preview")?.take(161)
            } else {
                null
            },
            harness = MoriLiveActivityNotifier.Harness.fromWire(call.argument<String>("harness")),
            startedAtSec = (call.argument<Number>("startedAt"))?.toLong(),
            pendingId = call.argument<String>("pendingId")?.take(512),
            notifyCompletion = call.argument<Boolean>("notifyCompletion") == true,
        )

        val current = MoriLiveActivityService.activeSession
        if (current != null) {
            if (current.threadId != threadId || current.desktopId != desktopId) {
                result.success(null)
                return
            }
            if (phase.isTerminal) {
                MoriLiveActivityService.stop(app)
                MoriLiveActivityNotifier.cancelAlert(app)
                val shouldAlert = phase == MoriLiveActivityNotifier.Phase.INTERRUPTED ||
                    payload.notifyCompletion
                MoriLiveActivityNotifier.postTerminalNotification(app, payload, alert = shouldAlert)
                result.success(null)
                return
            }
            val updated = MoriLiveActivityService.update(app, payload)
            if (updated == null) {
                result.success(null)
                return
            }
            handleActivePhaseAlerts(updated, payload)
            result.success(updated.id)
            return
        }

        if (phase.isTerminal || !start) {
            result.success(null)
            return
        }

        MoriLiveActivityNotifier.cancelTerminal(app)
        try {
            val started = MoriLiveActivityService.start(app, payload)
            handleActivePhaseAlerts(started, payload)
            result.success(started.id)
        } catch (error: Exception) {
            val isNotAllowed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                error is ForegroundServiceStartNotAllowedException
            result.error(
                if (isNotAllowed) "foreground_service_not_allowed" else "local_activity_failed",
                error.message ?: "Failed to start Android live activity service.",
                null,
            )
        }
    }

    private fun handleActivePhaseAlerts(
        session: MoriLiveActivityService.ActiveSession,
        payload: MoriLiveActivityNotifier.Payload,
    ) {
        if (payload.phase == MoriLiveActivityNotifier.Phase.WAITING) {
            val alertKey = "waiting:${payload.pendingId ?: payload.threadId}"
            if (session.lastAlertKey != alertKey) {
                session.lastAlertKey = alertKey
                MoriLiveActivityNotifier.postWaitingAlert(app, payload)
            }
        } else {
            MoriLiveActivityNotifier.cancelAlert(app)
        }
    }

    companion object {
        private const val REQUEST_CODE_NOTIFICATIONS = 42010
    }
}
