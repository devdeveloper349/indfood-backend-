package com.indfooddev.rider.tracking

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.indfooddev.rider.R
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Native replacement of the old Java RiderTrackingService:
 * foreground service posting live GPS to POST /orders/rider-location
 * while the rider is on duty with an active order. Token/base URL are
 * passed via intent extras by TrackingStarter (same contract as before).
 */
class RiderTrackingService : Service() {

    companion object {
        const val ACTION_STOP = "com.indfooddev.rider.tracking.STOP"
        const val ACTION_SET_ORDER = "com.indfooddev.rider.tracking.SET_ORDER"
        const val EXTRA_RIDER_ID = "riderId"
        const val EXTRA_API_BASE = "apiBase"
        const val EXTRA_TOKEN = "authToken"
        const val EXTRA_ORDER_ID = "orderId"
        private const val CHANNEL_ID = "rider_duty_channel"
        private const val NOTIF_ID = 2001

        @Volatile var riderId: String = ""
        @Volatile var apiBase: String = ""
        @Volatile var authToken: String = ""
        @Volatile var orderId: String? = null
    }

    private var locationManager: LocationManager? = null
    private var updatesRegistered = false

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            postLocation(location.latitude, location.longitude)
        }

        override fun onProviderDisabled(provider: String) = Unit

        override fun onProviderEnabled(provider: String) = Unit

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        intent?.let { incoming ->
            if (incoming.hasExtra(EXTRA_RIDER_ID)) riderId = incoming.getStringExtra(EXTRA_RIDER_ID).orEmpty()
            if (incoming.hasExtra(EXTRA_API_BASE)) apiBase = incoming.getStringExtra(EXTRA_API_BASE).orEmpty()
            if (incoming.hasExtra(EXTRA_TOKEN)) authToken = incoming.getStringExtra(EXTRA_TOKEN).orEmpty()
            if (incoming.hasExtra(EXTRA_ORDER_ID)) orderId = incoming.getStringExtra(EXTRA_ORDER_ID)
            if (incoming.action == ACTION_SET_ORDER) orderId = incoming.getStringExtra(EXTRA_ORDER_ID)
        }

        startForegroundWithNotification()
        registerLocationUpdates()
        return START_STICKY
    }

    override fun onDestroy() {
        runCatching { locationManager?.removeUpdates(locationListener) }
        updatesRegistered = false
        super.onDestroy()
    }

    private fun startForegroundWithNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Rider Duty", NotificationManager.IMPORTANCE_LOW)
            channel.description = "INDFood Partner duty live location"
            nm.createNotificationChannel(channel)
        }
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("INDFood Partner • Duty Active")
            .setContentText("Live location chal rahi hai")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun registerLocationUpdates() {
        if (updatesRegistered) return
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        locationManager = lm
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 10_000L, 5f, locationListener)
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 12_000L, 5f, locationListener)
            }
            updatesRegistered = true
        } catch (e: SecurityException) {
            // Permission missing — service stays up, UI asks for permission.
        }
    }

    private fun postLocation(lat: Double, lng: Double) {
        val token = authToken
        val currentOrder = orderId
        val base = apiBase.trimEnd('/')
        if (token.isBlank() || currentOrder.isNullOrBlank() || base.isBlank()) return
        Thread {
            var connection: HttpURLConnection? = null
            try {
                val body = JSONObject()
                    .put("orderId", currentOrder)
                    .put("riderUserId", riderId)
                    .put("riderId", riderId)
                    .put("latitude", lat)
                    .put("longitude", lng)
                    .toString()
                connection = (URL("$base/orders/rider-location").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $token")
                    outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val code = connection.responseCode
                connection.inputStream?.bufferedReader()?.readText()
                when (code) {
                    401 -> authToken = ""
                    403, 404, 409 -> orderId = null
                }
            } catch (e: Exception) {
                // Network hiccup — next GPS fix will retry.
            } finally {
                connection?.disconnect()
            }
        }.start()
    }
}
