package com.indfooddev.customer.ui

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.viewmodel.compose.viewModel
import com.indfooddev.core.language.LocaleManager
import com.indfooddev.core.ui.components.IndFoodSplash
import com.indfooddev.core.ui.components.LanguageSelectionScreen
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.customer.R
import com.indfooddev.customer.data.AppContainer

private enum class CustomerTab { HOME, SEARCH, ORDERS, OFFERS, PROFILE }

private sealed interface CustomerRoute {
    data object Shell : CustomerRoute
    data class Menu(val restaurantId: String) : CustomerRoute
    data object Checkout : CustomerRoute
    data object Success : CustomerRoute
    data class Tracking(val orderId: String) : CustomerRoute
}

/**
 * Customer root navigation (ApnaMilk AppRoot pattern):
 * optional login overlay + shell tabs + full-screen menu/checkout/tracking routes.
 * Browsing restaurants is allowed without login; ordering requires a session.
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun AppRoot() {
    val context = LocalContext.current
    val container = remember { AppContainer(context) }
    val viewModel: CustomerViewModel = viewModel(factory = CustomerViewModel.Factory(container))
    val state = viewModel.state

    // Purane app jaisa brand splash pehle, phir language, phir app.
    var splashDone by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(1700)
        splashDone = true
    }
    if (!splashDone) {
        IndFoodSplash(
            title = "INDfood",
            subtitle = "Order • Enjoy • Smile",
            logoRes = R.drawable.logo
        )
        return
    }

    // ApnaMilk jaisa pehla screen: language choose karo (English / हिन्दी).
    // Choice save hote hi activity recreate hoti hai aur app usi language mein khulta hai.
    var needsLanguage by remember { mutableStateOf(!LocaleManager.hasSavedLanguage(context)) }
    if (needsLanguage) {
        LanguageSelectionScreen(currentLanguage = LocaleManager.savedLanguage(context)) { code ->
            LocaleManager.setLanguage(context, code)
            (context as? android.app.Activity)?.recreate()
        }
        return
    }

    var tab by remember { mutableStateOf(CustomerTab.HOME) }
    var route by remember { mutableStateOf<CustomerRoute>(CustomerRoute.Shell) }
    // Login system hata diya gaya hai — app seedha khulta hai, order guest mode mein jata hai.

    LaunchedEffect(state.error, state.info) {
        val msg = state.error ?: state.info
        if (!msg.isNullOrBlank()) {
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            viewModel.clearMessages()
        }
    }

    BackHandler(enabled = route != CustomerRoute.Shell) {
        route = CustomerRoute.Shell
    }

    if (state.initialLoading) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingBox("INDfood khul raha hai…") }
        return
    }

    when (val current = route) {
        is CustomerRoute.Menu -> RestaurantMenuScreen(
            viewModel = viewModel,
            state = state,
            restaurantId = current.restaurantId,
            onBack = { route = CustomerRoute.Shell },
            onCheckout = {
                route = CustomerRoute.Checkout
            }
        )

        CustomerRoute.Checkout -> CheckoutScreen(
            viewModel = viewModel,
            state = state,
            onBack = { route = CustomerRoute.Shell },
            onSuccess = { route = CustomerRoute.Success },
            onLoginRequired = {}
        )

        CustomerRoute.Success -> {
            val order = state.lastOrder
            if (order != null) {
                OrderSuccessScreen(
                    order = order,
                    onTrack = { order.orderId?.let { route = CustomerRoute.Tracking(it) } },
                    onHome = {
                        route = CustomerRoute.Shell
                        tab = CustomerTab.HOME
                    }
                )
            } else {
                route = CustomerRoute.Shell
            }
        }

        is CustomerRoute.Tracking -> TrackingScreen(
            viewModel = viewModel,
            state = state,
            orderId = current.orderId,
            onBack = {
                route = CustomerRoute.Shell
                tab = CustomerTab.ORDERS
            }
        )

        CustomerRoute.Shell -> {
            Scaffold(
                bottomBar = {
                    NavigationBar {
                        NavigationBarItem(
                            selected = tab == CustomerTab.HOME,
                            onClick = { tab = CustomerTab.HOME },
                            icon = { Icon(Icons.Filled.Home, "Home") },
                            label = { Text(stringResource(R.string.nav_home)) }
                        )
                        NavigationBarItem(
                            selected = tab == CustomerTab.SEARCH,
                            onClick = { tab = CustomerTab.SEARCH },
                            icon = { Icon(Icons.Filled.Search, "Search") },
                            label = { Text(stringResource(R.string.nav_search)) }
                        )
                        NavigationBarItem(
                            selected = tab == CustomerTab.ORDERS,
                            onClick = { tab = CustomerTab.ORDERS },
                            icon = {
                                val activeCount = state.orders.count { !isTerminalOrder(it) }
                                if (activeCount > 0) {
                                    BadgedBox(badge = { Badge { Text("$activeCount") } }) {
                                        Icon(Icons.Filled.ShoppingBag, "Orders")
                                    }
                                } else {
                                    Icon(Icons.Filled.ShoppingBag, "Orders")
                                }
                            },
                            label = { Text(stringResource(R.string.nav_orders)) }
                        )
                        NavigationBarItem(
                            selected = tab == CustomerTab.OFFERS,
                            onClick = { tab = CustomerTab.OFFERS },
                            icon = { Icon(Icons.Filled.LocalOffer, "Offers") },
                            label = { Text(stringResource(R.string.nav_offers)) }
                        )
                        NavigationBarItem(
                            selected = tab == CustomerTab.PROFILE,
                            onClick = { tab = CustomerTab.PROFILE },
                            icon = { Icon(Icons.Filled.Person, "Profile") },
                            label = { Text(stringResource(R.string.nav_profile)) }
                        )
                    }
                }
            ) { padding ->
                Box(Modifier.padding(padding)) {
                    when (tab) {
                        CustomerTab.HOME -> CustomerHomeScreenV2(
                            viewModel = viewModel,
                            state = state,
                            onOpenRestaurant = { id -> route = CustomerRoute.Menu(id) },
                            onLocationClick = { tab = CustomerTab.PROFILE },
                            onOffersClick = { tab = CustomerTab.OFFERS }
                        )
                        CustomerTab.SEARCH -> CustomerSearchScreen(viewModel, state) { id ->
                            route = CustomerRoute.Menu(id)
                        }
                        CustomerTab.ORDERS -> OrdersScreen(
                            viewModel, state,
                            onTrack = { route = CustomerRoute.Tracking(it) },
                            onLoginClick = {},
                            onReordered = { route = CustomerRoute.Shell; tab = CustomerTab.HOME }
                        )
                        CustomerTab.OFFERS -> OffersScreen(viewModel, state) {
                            route = CustomerRoute.Checkout
                        }
                        CustomerTab.PROFILE -> ProfileScreen(
                            viewModel, state,
                            onOrders = { tab = CustomerTab.ORDERS },
                            onOffers = { tab = CustomerTab.OFFERS },
                            onLoginClick = {}
                        )
                    }
                }
            }
        }
    }
}
