package com.indfooddev.restaurant.ui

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
import com.indfooddev.restaurant.R
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.restaurant.data.AppContainer

/**
 * Restaurant root flow (ApnaMilk AppRoot pattern):
 * LoggedOut (auth) -> Resolving restaurant -> Onboarding (no restaurant)
 * -> Under Review (pending/rejected) -> Approved dashboard shell.
 */
@Composable
fun AppRoot() {
    val context = LocalContext.current
    val container = remember { AppContainer(context) }
    val viewModel: RestaurantViewModel = viewModel(factory = RestaurantViewModel.Factory(container))
    val state = viewModel.state

    // Purane app jaisa brand splash pehle.
    var splashDone by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(1500)
        splashDone = true
    }
    if (!splashDone) {
        IndFoodSplash(
            title = "INDfood Restaurant Partner",
            subtitle = "Partner dashboard",
            logoRes = R.drawable.logo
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

    if (state.initialLoading) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingBox("INDfood Restaurant khul raha hai…") }
        return
    }

    // Login hata diya gaya hai — seedha registration/KYC aati hai.
    when {
        !state.restaurantResolved -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            LoadingBox("Tumhara restaurant dhundha ja raha hai…")
        }

        state.restaurant == null -> RestaurantOnboardingScreen(viewModel, state)

        !state.isApproved -> RestaurantVerificationScreen(viewModel, state)

        else -> RestaurantShellScreen(viewModel, state)
    }
}
