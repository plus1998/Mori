package com.eco.eco_mobile

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

// Only the private cache subdirectory `app_updates/` is exposed by this provider
// when handing a verified APK to Android's package installer.
class AppUpdateFileProvider : FileProvider()

internal class AndroidAppUpdater(context: Context, messenger: BinaryMessenger) {
    private val app = context.applicationContext
    private val channel = MethodChannel(messenger, "eco_mobile/app_updater")
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    init {
        channel.setMethodCallHandler(::onMethodCall)
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        worker.shutdown()
    }

    private fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getInstalledAppInfo" -> handleGetInstalledAppInfo(result)
            "computeFileSha256" -> handleComputeFileSha256(call, result)
            "applyBsPatch" -> handleApplyBsPatch(call, result)
            "canRequestPackageInstalls" -> result.success(canRequestPackageInstalls())
            "openInstallPermissionSettings" -> handleOpenInstallPermissionSettings(result)
            "installApk" -> handleInstallApk(call, result)
            else -> result.notImplemented()
        }
    }

    private fun handleGetInstalledAppInfo(result: MethodChannel.Result) {
        worker.execute {
            try {
                val packageInfo = readPackageInfo()
                val versionName = packageInfo.versionName ?: "0.0.0"
                val buildNumber = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    packageInfo.longVersionCode
                } else {
                    @Suppress("DEPRECATION")
                    packageInfo.versionCode.toLong()
                }
                val sourceDir = app.applicationInfo.sourceDir
                val sourceFile = File(sourceDir)
                if (!sourceFile.isFile) {
                    throw IOException("Installed APK is unreadable: $sourceDir")
                }
                val sourceSha256 = BsPatch.computeSha256(sourceFile)
                val supportedAbis = Build.SUPPORTED_ABIS.toList()
                val primaryAbi = resolvePrimaryAbi(supportedAbis, app.applicationInfo.nativeLibraryDir)
                val isSplitApk = !app.applicationInfo.splitSourceDirs.isNullOrEmpty()
                val updatesDir = File(app.cacheDir, "app_updates").apply {
                    if (!isDirectory) mkdirs()
                }

                val payload = mapOf(
                    "versionName" to versionName,
                    "buildNumber" to buildNumber,
                    "packageName" to app.packageName,
                    "sourceApkPath" to sourceDir,
                    "sourceApkSha256" to sourceSha256,
                    "supportedAbis" to supportedAbis,
                    "primaryAbi" to primaryAbi,
                    "isSplitApk" to isSplitApk,
                    "updatesCacheDir" to updatesDir.absolutePath,
                )
                main.post { result.success(payload) }
            } catch (error: Exception) {
                main.post {
                    result.error("installed_info_failed", error.message ?: "Failed to read installed APK info.", null)
                }
            }
        }
    }

    private fun handleComputeFileSha256(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")?.trim()
        if (path.isNullOrEmpty()) {
            result.error("invalid_argument", "File path is required.", null)
            return
        }
        worker.execute {
            try {
                val file = File(path)
                if (!file.isFile) {
                    throw IOException("File does not exist: $path")
                }
                val sha256 = BsPatch.computeSha256(file)
                main.post { result.success(sha256) }
            } catch (error: Exception) {
                main.post {
                    result.error("sha256_failed", error.message ?: "Failed to compute SHA-256.", null)
                }
            }
        }
    }

    private fun handleApplyBsPatch(call: MethodCall, result: MethodChannel.Result) {
        val oldPath = call.argument<String>("oldPath")?.trim()
        val patchPath = call.argument<String>("patchPath")?.trim()
        val outputPath = call.argument<String>("outputPath")?.trim()
        if (oldPath.isNullOrEmpty() || patchPath.isNullOrEmpty() || outputPath.isNullOrEmpty()) {
            result.error("invalid_argument", "oldPath, patchPath, and outputPath are required.", null)
            return
        }

        worker.execute {
            try {
                val patchResult = BsPatch.apply(
                    oldFile = File(oldPath),
                    patchFile = File(patchPath),
                    outputFile = File(outputPath),
                )
                val payload = mapOf(
                    "sha256" to patchResult.sha256,
                    "size" to patchResult.size,
                )
                main.post { result.success(payload) }
            } catch (error: Exception) {
                main.post {
                    result.error("bspatch_failed", error.message ?: "Failed to apply bsdiff patch.", null)
                }
            }
        }
    }

    private fun canRequestPackageInstalls(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            app.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    private fun handleOpenInstallPermissionSettings(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            result.success(true)
            return
        }
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${app.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            app.startActivity(intent)
            result.success(true)
        } catch (error: Exception) {
            result.error("open_settings_failed", error.message ?: "Failed to open install permission settings.", null)
        }
    }

    private fun handleInstallApk(call: MethodCall, result: MethodChannel.Result) {
        val apkPath = call.argument<String>("apkPath")?.trim()
        if (apkPath.isNullOrEmpty()) {
            result.error("invalid_argument", "apkPath is required.", null)
            return
        }
        if (!canRequestPackageInstalls()) {
            result.error(
                "install_permission_required",
                "Allow installing unknown apps for Mori before installing the update.",
                null,
            )
            return
        }
        val apkFile = File(apkPath)
        if (!apkFile.isFile) {
            result.error("apk_not_found", "APK file not found: $apkPath", null)
            return
        }
        try {
            val authority = "${app.packageName}.app_updater"
            val contentUri = FileProvider.getUriForFile(app, authority, apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            app.startActivity(intent)
            result.success(true)
        } catch (error: Exception) {
            result.error("install_failed", error.message ?: "Failed to launch Android package installer.", null)
        }
    }

    private fun readPackageInfo(): PackageInfo {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            app.packageManager.getPackageInfo(
                app.packageName,
                PackageManager.PackageInfoFlags.of(0),
            )
        } else {
            @Suppress("DEPRECATION")
            app.packageManager.getPackageInfo(app.packageName, 0)
        }
    }

    private fun resolvePrimaryAbi(supportedAbis: List<String>, nativeLibDir: String?): String {
        val normalizedDir = nativeLibDir?.lowercase() ?: ""
        when {
            normalizedDir.endsWith("/arm64") -> return "arm64-v8a"
            normalizedDir.endsWith("/arm") -> return "armeabi-v7a"
            normalizedDir.endsWith("/x86_64") -> return "x86_64"
            normalizedDir.endsWith("/x86") -> return "x86"
        }
        return supportedAbis.firstOrNull() ?: "arm64-v8a"
    }
}
