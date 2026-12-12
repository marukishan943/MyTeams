package com.myteams.geo_rnd

import android.app.AppOpsManager
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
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
            "mockApp" to mockLocationApp(),
        )
    }

    /**
     * Developer options → "Select mock location app": the name of the app chosen there,
     * "" when none is chosen, null when the phone can't tell (the check is then skipped).
     * Android keeps the choice as the "mock location" app-op of that app, so every installed app
     * that asks for ACCESS_MOCK_LOCATION is checked (needs QUERY_ALL_PACKAGES to see them).
     */
    @Suppress("DEPRECATION") // old APIs are only used on the old Android versions they belong to
    private fun mockLocationApp(): String? =
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                // Android 5: one on/off switch "Allow mock locations"
                if (Settings.Secure.getString(contentResolver, Settings.Secure.ALLOW_MOCK_LOCATION) == "1") "Mock locations allowed" else ""
            } else {
                val ops = getSystemService(APP_OPS_SERVICE) as AppOpsManager
                val pkgs: List<PackageInfo> =
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                        packageManager.getInstalledPackages(PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()))
                    else packageManager.getInstalledPackages(PackageManager.GET_PERMISSIONS)
                var found = ""
                for (p in pkgs) {
                    if (p.packageName == packageName) continue
                    if (p.requestedPermissions?.contains("android.permission.ACCESS_MOCK_LOCATION") != true) continue
                    val app = p.applicationInfo ?: continue
                    val mode =
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                            ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_MOCK_LOCATION, app.uid, p.packageName)
                        else ops.checkOpNoThrow(AppOpsManager.OPSTR_MOCK_LOCATION, app.uid, p.packageName)
                    if (mode == AppOpsManager.MODE_ALLOWED) {
                        found = app.loadLabel(packageManager).toString().ifBlank { p.packageName }
                        break
                    }
                }
                found
            }
        } catch (e: Exception) {
            null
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
