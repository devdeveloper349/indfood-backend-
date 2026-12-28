package com.indfooddev.core.location

import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper

/**
 * Framework LocationManager based GPS helpers (no Play Services dependency).
 * Callers must ensure location permission is granted first.
 */
object LocationHelper {

    private fun bestOf(a: Location?, b: Location?): Location? = when {
        a == null -> b
        b == null -> a
        a.time >= b.time -> a
        else -> b
    }

    fun lastKnown(context: Context): Pair<Double, Double>? {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        var best: Location? = null
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                best = bestOf(best, lm.getLastKnownLocation(LocationManager.GPS_PROVIDER))
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                best = bestOf(best, lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER))
            }
        } catch (e: SecurityException) {
            return null
        }
        val loc = best ?: return null
        return loc.latitude to loc.longitude
    }

    /** One-shot live fix (removes itself after first fix or 10s timeout). */
    fun requestSingle(context: Context, onResult: (Pair<Double, Double>?) -> Unit) {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null) {
            onResult(null)
            return
        }
        val handler = Handler(Looper.getMainLooper())
        var done = false
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (done) return
                done = true
                runCatching { lm.removeUpdates(this) }
                onResult(location.latitude to location.longitude)
            }

            override fun onProviderDisabled(provider: String) = Unit

            override fun onProviderEnabled(provider: String) = Unit

            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        }
        try {
            val provider = when {
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                else -> {
                    onResult(lastKnown(context))
                    return
                }
            }
            // Immediate cached fix first (fast path), then refresh in background.
            lastKnown(context)?.let { cached ->
                if (!done) {
                    done = true
                    runCatching { lm.removeUpdates(listener) }
                    onResult(cached)
                    return
                }
            }
            lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
            handler.postDelayed({
                if (!done) {
                    done = true
                    runCatching { lm.removeUpdates(listener) }
                    onResult(lastKnown(context))
                }
            }, 10_000L)
        } catch (e: SecurityException) {
            onResult(null)
        } catch (e: Exception) {
            onResult(lastKnown(context))
        }
    }
}
