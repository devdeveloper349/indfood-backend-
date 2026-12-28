package com.indfooddev.customer

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.indfooddev.core.language.LocaleManager
import com.indfooddev.core.ui.theme.IndFoodTheme
import com.indfooddev.customer.data.RazorpayBridge
import com.indfooddev.customer.ui.AppRoot
import com.razorpay.Checkout
import com.razorpay.PaymentData
import com.razorpay.PaymentResultWithDataListener

/**
 * Razorpay SDK 1.6.34 host activity: payment result yahin milta hai
 * (onActivityResult -> Checkout.handleActivityResult with this listener),
 * phir CheckoutBridge se pending checkout callback ko bhej diya jata hai.
 */
class MainActivity : ComponentActivity(), PaymentResultWithDataListener {

    // ApnaMilk ki tarah: saved language (English/Hindi) se hi app khulta hai.
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LocaleManager.wrap(newBase))
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        Checkout.handleActivityResult(this, requestCode, resultCode, data, this, null)
    }

    override fun onPaymentSuccess(paymentId: String?, data: PaymentData?) {
        val pid = paymentId ?: data?.paymentId.orEmpty()
        val signature = data?.signature.orEmpty()
        val callback = RazorpayBridge.onSuccess
        RazorpayBridge.clear()
        if (pid.isNotBlank()) callback?.invoke(pid, signature)
    }

    override fun onPaymentError(errorCode: Int, response: String?, data: PaymentData?) {
        val callback = RazorpayBridge.onDismiss
        RazorpayBridge.clear()
        callback?.invoke()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // OpenStreetMap tile server ke liye apna user-agent (lazmi hai)
        org.osmdroid.config.Configuration.getInstance().userAgentValue = packageName
        enableEdgeToEdge()
        setContent {
            IndFoodTheme {
                AppRoot()
            }
        }
    }
}
