package com.eco.eco_mobile

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.UUID

class MoriLiveActivityService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForegroundAndClear()
            stopSelf()
            return START_NOT_STICKY
        }

        val payload = latestPayload
        if (payload == null || payload.phase.isTerminal) {
            stopForegroundAndClear()
            stopSelf()
            return START_NOT_STICKY
        }

        instance = this
        val notification = MoriLiveActivityNotifier.buildOngoingNotification(this, payload)
        val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        } else {
            0
        }
        try {
            ServiceCompat.startForeground(
                this,
                MoriLiveActivityNotifier.ONGOING_NOTIFICATION_ID,
                notification,
                serviceType,
            )
        } catch (_: Exception) {
            stopForegroundAndClear()
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (instance === this) {
            instance = null
        }
        val hadActive = activeSession != null
        activeSession = null
        latestPayload = null
        if (hadActive) {
            onSessionStopped?.invoke()
        }
        super.onDestroy()
    }

    private fun stopForegroundAndClear() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }

    internal data class ActiveSession(
        val id: String,
        val threadId: String,
        val desktopId: String,
        val startedAtSec: Long,
        var lastAlertKey: String? = null,
    )

    companion object {
        private const val ACTION_START = "com.eco.eco_mobile.action.LIVE_ACTIVITY_START"
        private const val ACTION_STOP = "com.eco.eco_mobile.action.LIVE_ACTIVITY_STOP"

        @Volatile
        private var instance: MoriLiveActivityService? = null

        @Volatile
        internal var activeSession: ActiveSession? = null
            private set

        @Volatile
        private var latestPayload: MoriLiveActivityNotifier.Payload? = null

        @Volatile
        internal var onSessionStopped: (() -> Unit)? = null

        internal fun start(context: Context, payload: MoriLiveActivityNotifier.Payload): ActiveSession {
            val startedAtSec = payload.startedAtSec ?: (System.currentTimeMillis() / 1000L)
            val session = ActiveSession(
                id = UUID.randomUUID().toString(),
                threadId = payload.threadId,
                desktopId = payload.desktopId,
                startedAtSec = startedAtSec,
            )
            val normalizedPayload = payload.copy(startedAtSec = startedAtSec)
            latestPayload = normalizedPayload
            activeSession = session

            val running = instance
            if (running != null) {
                val notification = MoriLiveActivityNotifier.buildOngoingNotification(running, normalizedPayload)
                MoriLiveActivityNotifier.notifyOngoing(running, notification)
                return session
            }

            val intent = Intent(context, MoriLiveActivityService::class.java).apply {
                action = ACTION_START
            }
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (error: Exception) {
                activeSession = null
                latestPayload = null
                throw error
            }
            return session
        }

        internal fun update(context: Context, payload: MoriLiveActivityNotifier.Payload): ActiveSession? {
            val session = activeSession ?: return null
            if (session.threadId != payload.threadId || session.desktopId != payload.desktopId) {
                return null
            }
            val normalizedPayload = payload.copy(startedAtSec = session.startedAtSec)
            latestPayload = normalizedPayload
            val notification = MoriLiveActivityNotifier.buildOngoingNotification(context, normalizedPayload)
            MoriLiveActivityNotifier.notifyOngoing(context, notification)
            return session
        }

        internal fun stop(context: Context) {
            val hadActive = activeSession != null
            activeSession = null
            latestPayload = null
            val running = instance
            if (running != null) {
                running.stopForegroundAndClear()
                running.stopSelf()
            } else {
                context.stopService(Intent(context, MoriLiveActivityService::class.java))
            }
            if (hadActive) {
                onSessionStopped?.invoke()
            }
        }
    }
}
