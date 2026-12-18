package com.eco.eco_mobile

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private var imageClipboard: ImageClipboard? = null
    private var liveActivityBridge: MoriLiveActivityBridge? = null
    private var appUpdater: AndroidAppUpdater? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger
        imageClipboard = ImageClipboard(applicationContext, messenger)
        liveActivityBridge = MoriLiveActivityBridge(this, messenger)
        appUpdater = AndroidAppUpdater(applicationContext, messenger)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        liveActivityBridge?.handleIntent(intent)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        if (liveActivityBridge?.onRequestPermissionsResult(requestCode, permissions, grantResults) == true) {
            return
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        appUpdater?.dispose()
        appUpdater = null
        liveActivityBridge?.dispose()
        liveActivityBridge = null
        imageClipboard?.dispose()
        imageClipboard = null
        super.cleanUpFlutterEngine(flutterEngine)
    }
}
