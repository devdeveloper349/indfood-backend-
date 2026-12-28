package com.indfooddev.admin.ui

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
import com.indfooddev.admin.R
import com.indfooddev.admin.data.AppContainer
import com.indfooddev.core.ui.components.IndFoodSplash
import com.indfooddev.core.ui.components.LoadingBox

/**
 * Admin root flow: LoggedOut (username/password) -> Owner shell.
 * Admin credentials live only on the server (env) — never in the app.
 */
@Composable
fun AppRoot() {
    val context = LocalContext.current
    val container = remember { AppContainer(context) }
    val viewModel: AdminViewModel = viewModel(factory = AdminViewModel.Factory(container))
    val state = viewModel.state

    LaunchedEffect(state.error, state.info) {
        val msg = state.error ?: state.info
        if (!msg.isNullOrBlank()) {
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            viewModel.clearMessages()
        }
    }

    // Brand splash pehle (purane app jaisa look), phir login/shell.
    var splashDone by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(1400)
        splashDone = true
    }
    if (!splashDone) {
        IndFoodSplash(
            title = "INDfood Super Admin",
            subtitle = "Master Owner Control Center",
            logoRes = R.drawable.logo
        )
        return
    }

    if (state.initialLoading) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingBox("INDfood Admin khul raha hai…") }
        return
    }

    if (state.session == null) {
        AdminLoginScreenV2(viewModel, state)
    } else {
        AdminShellScreen(viewModel, state)
    }
}
