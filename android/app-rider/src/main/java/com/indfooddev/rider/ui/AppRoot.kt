package com.indfooddev.rider.ui

import android.widget.Toast
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import com.indfooddev.core.language.LocaleManager
import com.indfooddev.core.ui.components.IndFoodSplash
import com.indfooddev.core.ui.components.LanguageSelectionScreen
import com.indfooddev.rider.R
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.rider.data.AppContainer
import com.indfooddev.rider.tracking.TrackingStarter

/**
 * Rider root flow (ApnaMilk AppRoot pattern):
 * LoggedOut (auth) -> KYC resolve -> Wizard / Pending / Rejected -> Approved shell.
 */
@Composable
fun AppRoot() {
    val context = LocalContext.current
    val container = remember { AppContainer(context) }
    val viewModel: RiderViewModel = viewModel(factory = RiderViewModel.Factory(container))
    val state = viewModel.state

    // Purane rider app jaisa splash: poori screen rider wali tasveer, phir language/login.
    var splashDone by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(2000)
        splashDone = true
    }
    if (!splashDone) {
        IndFoodSplash(
            title = "INDfood Delivery Partner",
            subtitle = "Duty • Deliver • Earn",
            backgroundImageRes = R.drawable.rider_splash
        )
        return
    }

    // ApnaMilk jaisa pehla screen: language choose karo (English / हिन्दी).
    var needsLanguage by remember { mutableStateOf(!LocaleManager.hasSavedLanguage(context)) }
    if (needsLanguage) {
        LanguageSelectionScreen(currentLanguage = LocaleManager.savedLanguage(context)) { code ->
            LocaleManager.setLanguage(context, code)
            (context as? android.app.Activity)?.recreate()
        }
        return
    }

    LaunchedEffect(state.error, state.info) {
        val msg = state.error ?: state.info
        if (!msg.isNullOrBlank()) {
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            viewModel.clearMessages()
        }
    }

    // Logout / session end par tracking service hamesha band
    LaunchedEffect(state.session) {
        if (state.session == null) TrackingStarter.stop(context)
    }

    if (state.initialLoading) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingBox("INDfood Partner khul raha hai…") }
        return
    }

    // Login hata diya gaya hai — seedha KYC status/wizard aata hai.
    when {
        !state.kycResolved -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            LoadingBox("Tumhara KYC status check ho raha hai…")
        }

        state.kycStatus == "APPROVED" -> RiderShellScreen(viewModel, state)

        state.kycStatus == "PENDING" || state.kycStatus == "SUBMITTED" -> KycPendingScreen(viewModel, state)

        state.kycStatus == "REJECTED" -> KycRejectedScreen(viewModel, state)

        else -> KycWizardScreen(viewModel, state)
    }
}
