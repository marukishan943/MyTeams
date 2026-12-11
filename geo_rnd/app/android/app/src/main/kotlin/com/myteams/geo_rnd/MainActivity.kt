package com.myteams.geo_rnd

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Phone settings that make tracking incomplete or untrustworthy, for the "Check settings" list
 * (lib/device_settings.dart). Read-only checks plus opening the right settings page – nothing is
 * changed without the person doing it.
 */
class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "myteams.geo/device").setMethodCallHandler { call, result ->
            when (call.method) {
                "status" -> result.success(status())
                "open" -> result.success(open(call.argument<String>("what") ?: ""))
                else -> result.notImplemented()
            }
        }
    }

    /** 1 = on, 0 = off; [missing] when the phone has never stored it; null = unknown (check skipped) */
    private fun globalOn(name: String, missing: Int): Boolean? =
        try {
            when (Settings.Global.getInt(contentResolver, name, missing)) {
                1 -> true
                0 -> false
                else -> null
            }
        } catch (e: Exception) {
            null
        }

    private fun status(): Map<String, Any?> {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        // Android 11+: true when "Pause app activity if unused" / "Remove permissions if unused" is OFF for this app
        val unusedExempt: Boolean? =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) packageManager.isAutoRevokeWhitelisted else null
        return mapOf(
            // never switched on = not stored = off
            "devOptions" to globalOn(Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0),
            "autoTime" to globalOn(Settings.Global.AUTO_TIME, -1),
            "batterySaver" to pm.isPowerSaveMode,
            "unusedExempt" to unusedExempt,
        )
    }

    private fun open(what: String): Boolean {
        val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        val intent = when (what) {
            "developer" -> Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
            "date" -> Intent(Settings.ACTION_DATE_SETTINGS)
            "batterySaver" -> Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS)
            "unused" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                    Intent(Intent.ACTION_AUTO_REVOKE_PERMISSIONS, Uri.parse("package:$packageName"))
                else appDetails
            else -> return false
        }
        // some phone brands don't have every settings page: fall back to the app's own settings
        for (i in listOf(intent, appDetails)) {
            try {
                startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (e: Exception) {
                // try the next one
            }
        }
        return false
    }
}
