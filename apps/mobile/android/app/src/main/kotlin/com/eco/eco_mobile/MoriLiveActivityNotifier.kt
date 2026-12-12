package com.eco.eco_mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

internal object MoriLiveActivityNotifier {
    const val CHANNEL_ONGOING = "mori_live_activity_ongoing"
    const val CHANNEL_ALERTS = "mori_live_activity_alerts"

    const val ONGOING_NOTIFICATION_ID = 4201
    const val ALERT_NOTIFICATION_ID = 4202
    const val TERMINAL_NOTIFICATION_ID = 4203

    const val ACTION_OPEN_THREAD = "com.eco.eco_mobile.action.OPEN_LIVE_ACTIVITY_THREAD"
    const val EXTRA_THREAD_ID = "mori_thread_id"
    const val EXTRA_DESKTOP_ID = "mori_desktop_id"

    enum class Phase(val wire: String) {
        RUNNING("running"),
        WAITING("waiting"),
        COMPLETED("completed"),
        INTERRUPTED("interrupted");

        val isTerminal: Boolean
            get() = this == COMPLETED || this == INTERRUPTED

        companion object {
            fun fromWire(value: String?): Phase? = entries.firstOrNull { it.wire == value }
        }
    }

    enum class Harness(
        val wire: String,
        val displayName: String,
        val drawableRes: Int,
        val needsLightPlate: Boolean,
    ) {
        CLAUDE("claude", "Claude Code", R.drawable.harness_claude, false),
        CODEX("codex", "Codex", R.drawable.harness_codex, true),
        PI("pi", "π", R.drawable.harness_pi, false),
        CURSOR("cursor", "Cursor", R.drawable.harness_cursor, false),
        ANTIGRAVITY("antigravity", "Antigravity", R.drawable.harness_antigravity, false);

        companion object {
            fun fromWire(value: String?): Harness? = entries.firstOrNull { it.wire == value }
        }
    }

    data class Payload(
        val threadId: String,
        val desktopId: String,
        val phase: Phase,
        val language: String,
        val title: String?,
        val preview: String?,
        val harness: Harness?,
        val startedAtSec: Long?,
        val pendingId: String?,
        val notifyCompletion: Boolean,
    ) {
        val isZh: Boolean get() = language == "zh"
    }

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return

        val ongoing = NotificationChannel(
            CHANNEL_ONGOING,
            "Live task updates",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Ongoing task progress and Android Live Updates for Mori conversations."
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        val alerts = NotificationChannel(
            CHANNEL_ALERTS,
            "Task alerts",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Alerts when a Mori task needs confirmation, is interrupted, or completes."
            setShowBadge(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        manager.createNotificationChannel(ongoing)
        manager.createNotificationChannel(alerts)
    }

    fun hasNotificationPermission(context: Context): Boolean {
        val runtimeGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        return runtimeGranted && NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun canPostPromotedNotifications(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 36) return false
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        return manager.canPostPromotedNotifications()
    }

    fun buildOngoingNotification(context: Context, payload: Payload): Notification {
        ensureChannels(context)
        val title = resolveTitle(payload)
        val body = resolveOngoingBody(payload)
        val builder = NotificationCompat.Builder(context, CHANNEL_ONGOING)
            .setSmallIcon(R.drawable.ic_stat_mori)
            .setLargeIcon(renderLargeIcon(context, payload.harness))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(createOpenThreadIntent(context, payload.desktopId, payload.threadId, requestCode = 1))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setRequestPromotedOngoing(true)

        payload.harness?.let { builder.setSubText(it.displayName) }

        if (payload.phase == Phase.RUNNING) {
            val startMs = (payload.startedAtSec ?: (System.currentTimeMillis() / 1000L)) * 1000L
            builder
                .setWhen(startMs)
                .setShowWhen(true)
                .setUsesChronometer(true)
        } else {
            builder
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setUsesChronometer(false)
                .setShortCriticalText(if (payload.isZh) "待确认" else "Review")
        }

        return builder.build()
    }

    fun postWaitingAlert(context: Context, payload: Payload) {
        if (!hasNotificationPermission(context)) return
        ensureChannels(context)
        val title = resolveTitle(payload)
        val body = if (payload.isZh) "有一项操作需要确认" else "Your input is needed"
        val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_mori)
            .setLargeIcon(renderLargeIcon(context, payload.harness))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(createOpenThreadIntent(context, payload.desktopId, payload.threadId, requestCode = 2))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_HIGH)

        payload.harness?.let { builder.setSubText(it.displayName) }
        notifySafely(context, ALERT_NOTIFICATION_ID, builder.build())
    }

    fun postTerminalNotification(context: Context, payload: Payload, alert: Boolean) {
        if (!hasNotificationPermission(context)) return
        ensureChannels(context)
        val channelId = if (alert) CHANNEL_ALERTS else CHANNEL_ONGOING
        val title = resolveTitle(payload)
        val body = resolveTerminalBody(payload)
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_mori)
            .setLargeIcon(renderLargeIcon(context, payload.harness))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(createOpenThreadIntent(context, payload.desktopId, payload.threadId, requestCode = 3))
            .setOngoing(false)
            .setAutoCancel(true)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
            .setUsesChronometer(false)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(
                if (alert) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT,
            )

        if (!alert) {
            builder.setSilent(true)
        }
        payload.harness?.let { builder.setSubText(it.displayName) }
        notifySafely(context, TERMINAL_NOTIFICATION_ID, builder.build())
    }

    fun cancelAlert(context: Context) {
        NotificationManagerCompat.from(context).cancel(ALERT_NOTIFICATION_ID)
    }

    fun cancelTerminal(context: Context) {
        NotificationManagerCompat.from(context).cancel(TERMINAL_NOTIFICATION_ID)
    }

    fun cancelAll(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        manager.cancel(ONGOING_NOTIFICATION_ID)
        manager.cancel(ALERT_NOTIFICATION_ID)
        manager.cancel(TERMINAL_NOTIFICATION_ID)
    }

    fun notifyOngoing(context: Context, notification: Notification) {
        if (!hasNotificationPermission(context)) return
        notifySafely(context, ONGOING_NOTIFICATION_ID, notification)
    }

    private fun notifySafely(context: Context, id: Int, notification: Notification) {
        try {
            NotificationManagerCompat.from(context).notify(id, notification)
        } catch (_: SecurityException) {
            // Permission was revoked concurrently; caller checks permission explicitly.
        }
    }

    private fun createOpenThreadIntent(
        context: Context,
        desktopId: String,
        threadId: String,
        requestCode: Int,
    ): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_OPEN_THREAD
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_DESKTOP_ID, desktopId)
            putExtra(EXTRA_THREAD_ID, threadId)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, requestCode, intent, flags)
    }

    private fun resolveTitle(payload: Payload): String {
        val custom = payload.title?.trim()
        if (!custom.isNullOrEmpty()) return custom
        return when (payload.phase) {
            Phase.RUNNING -> if (payload.isZh) "任务正在运行" else "Task in progress"
            Phase.WAITING -> if (payload.isZh) "有一项操作需要确认" else "Your input is needed"
            Phase.COMPLETED -> if (payload.isZh) "任务已完成" else "Task complete"
            Phase.INTERRUPTED -> if (payload.isZh) "任务运行中断" else "Task interrupted"
        }
    }

    private fun resolveOngoingBody(payload: Payload): String {
        return when (payload.phase) {
            Phase.RUNNING -> if (payload.isZh) "运行中" else "Running"
            Phase.WAITING -> if (payload.isZh) "待确认 · 需要你的操作" else "Waiting · Your input is needed"
            Phase.COMPLETED -> if (payload.isZh) "任务已完成" else "Task complete"
            Phase.INTERRUPTED -> if (payload.isZh) "任务运行中断" else "Task interrupted"
        }
    }

    private fun resolveTerminalBody(payload: Payload): String {
        if (payload.phase == Phase.COMPLETED) {
            val preview = payload.preview?.trim()
            if (!preview.isNullOrEmpty()) return preview
            return if (payload.isZh) "任务已完成" else "Task complete"
        }
        return if (payload.isZh) "任务运行中断" else "Task interrupted"
    }

    private fun renderLargeIcon(context: Context, harness: Harness?): Bitmap? {
        val resId = harness?.drawableRes ?: R.drawable.mori_mark
        val source = BitmapFactory.decodeResource(context.resources, resId) ?: return null
        val size = 128
        val output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val radius = size * 0.24f
        val bounds = RectF(0f, 0f, size.toFloat(), size.toFloat())
        val clipPath = Path().apply { addRoundRect(bounds, radius, radius, Path.Direction.CW) }
        canvas.clipPath(clipPath)

        if (harness?.needsLightPlate == true) {
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(245, 245, 247)
            }
            canvas.drawRoundRect(bounds, radius, radius, bgPaint)
            val inset = size * 0.16f
            val target = RectF(inset, inset, size - inset, size - inset)
            canvas.drawBitmap(source, null, target, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
        } else {
            canvas.drawBitmap(source, null, bounds, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
        }
        return output
    }
}
