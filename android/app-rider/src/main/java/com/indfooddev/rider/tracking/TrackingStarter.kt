package com.indfooddev.rider.tracking

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.indfooddev.rider.BuildConfig

/** Starts/stops [RiderTrackingService] — native replacement of the old INDFoodBridge.startTrackingService calls. */
object TrackingStarter {

    fun start(context: Context, riderId: String, token: String, orderId: String?) {
        val intent = Intent(context, RiderTrackingService::class.java).apply {
            putExtra(RiderTrackingService.EXTRA_RIDER_ID, riderId)
            putExtra(RiderTrackingService.EXTRA_API_BASE, BuildConfig.API_BASE_URL)
            putExtra(RiderTrackingService.EXTRA_TOKEN, token)
            putExtra(RiderTrackingService.EXTRA_ORDER_ID, orderId)
        }
        runCatching { ContextCompat.startForegroundService(context, intent) }
    }

    fun setOrder(context: Context, riderId: String, token: String, orderId: String?) {
        val intent = Intent(context, RiderTrackingService::class.java).apply {
            action = RiderTrackingService.ACTION_SET_ORDER
            putExtra(RiderTrackingService.EXTRA_RIDER_ID, riderId)
            putExtra(RiderTrackingService.EXTRA_API_BASE, BuildConfig.API_BASE_URL)
            putExtra(RiderTrackingService.EXTRA_TOKEN, token)
            putExtra(RiderTrackingService.EXTRA_ORDER_ID, orderId)
        }
        runCatching { ContextCompat.startForegroundService(context, intent) }
    }

    fun stop(context: Context) {
        val intent = Intent(context, RiderTrackingService::class.java).apply {
            action = RiderTrackingService.ACTION_STOP
        }
        runCatching { context.startService(intent) }
        RiderTrackingService.orderId = null
    }
}
