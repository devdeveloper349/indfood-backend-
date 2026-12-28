package com.indfooddev.customer.data

/**
 * Razorpay SDK (1.6.34) result is delivered to the host Activity
 * (MainActivity implements PaymentResultWithDataListener and forwards
 * onActivityResult into Checkout.handleActivityResult). This bridge
 * carries the pending checkout callbacks from the UI to the Activity.
 */
object RazorpayBridge {
    @Volatile var onSuccess: ((paymentId: String, signature: String) -> Unit)? = null
    @Volatile var onDismiss: (() -> Unit)? = null

    fun clear() {
        onSuccess = null
        onDismiss = null
    }
}
