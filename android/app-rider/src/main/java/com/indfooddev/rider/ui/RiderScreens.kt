package com.indfooddev.rider.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Wallet
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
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
import androidx.compose.ui.unit.dp
import com.indfooddev.rider.R
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.fetchOsrmRoutePoints
import com.indfooddev.core.network.asTextOrNull
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.components.rememberBase64ImagePicker
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import com.indfooddev.rider.tracking.TrackingStarter
import kotlinx.coroutines.delay

fun formatRs(amount: Double): String =
    if (amount % 1.0 == 0.0) "₹${amount.toLong()}" else "₹%.2f".format(amount)

fun openDirections(context: Context, lat: Double?, lng: Double?, label: String) {
    val url = if (lat != null && lng != null) {
        "https://www.google.com/maps/dir/?api=1&destination=$lat,$lng"
    } else {
        "https://www.google.com/maps/dir/?api=1&destination=${Uri.encode(label)}"
    }
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
}

private enum class RiderTab { HOME, ORDERS, EARNINGS, SHIFTS, PROFILE }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RiderShellScreen(viewModel: RiderViewModel, state: RiderUiState) {
    val context = LocalContext.current
    var tab by remember { mutableStateOf(RiderTab.HOME) }
    val session = state.session

    // Live trips refresh while on duty (15s). Socket.IO ki jagah polling —
    // backend flow bilkul same rehta hai, sirf realtime push polling mein badla hai.
    LaunchedEffect(Unit) {
        viewModel.loadTrips()
        viewModel.loadStats()
        while (true) {
            delay(15_000)
            if (viewModel.state.dutyOn) {
                viewModel.loadTrips()
                viewModel.loadStats()
            }
        }
    }

    // Tracking service duty/active-order ke saath sync
    LaunchedEffect(state.dutyOn, state.activeOrder?.orderId, session?.token) {
        val token = session?.token
        if (state.dutyOn && !token.isNullOrBlank()) {
            TrackingStarter.start(
                context = context,
                riderId = state.effectiveRiderId,
                token = token,
                orderId = state.activeOrder?.orderId
            )
        } else if (!state.dutyOn) {
            TrackingStarter.stop(context)
        }
    }

    // Naya available order aaye to vibration
    val availableIds = state.availableOrders.mapNotNull { it.orderId }.toSet()
    var seenAvailable by remember { mutableStateOf<Set<String>?>(null) }
    LaunchedEffect(availableIds) {
        val prev = seenAvailable
        if (prev != null && availableIds.isNotEmpty() && (availableIds - prev).isNotEmpty()) {
            runCatching {
                val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                vibrator?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 300, 150, 300), -1))
            }
        }
        seenAvailable = availableIds
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("INDfood Partner") },
                actions = {
                    IconButton(onClick = { viewModel.loadTrips(); viewModel.loadStats() }) {
                        Icon(Icons.Filled.Refresh, "Refresh")
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == RiderTab.HOME,
                    onClick = { tab = RiderTab.HOME },
                    icon = { Icon(Icons.Filled.Home, "Home") },
                    label = { Text(stringResource(R.string.nav_home)) }
                )
                NavigationBarItem(
                    selected = tab == RiderTab.ORDERS,
                    onClick = { tab = RiderTab.ORDERS },
                    icon = { Icon(Icons.Filled.LocalShipping, "Orders") },
                    label = { Text(stringResource(R.string.nav_orders)) }
                )
                NavigationBarItem(
                    selected = tab == RiderTab.EARNINGS,
                    onClick = { tab = RiderTab.EARNINGS },
                    icon = { Icon(Icons.Filled.Wallet, "Earnings") },
                    label = { Text(stringResource(R.string.nav_earnings)) }
                )
                NavigationBarItem(
                    selected = tab == RiderTab.SHIFTS,
                    onClick = { tab = RiderTab.SHIFTS },
                    icon = { Icon(Icons.Filled.Schedule, "Shifts") },
                    label = { Text(stringResource(R.string.nav_shifts)) }
                )
                NavigationBarItem(
                    selected = tab == RiderTab.PROFILE,
                    onClick = { tab = RiderTab.PROFILE },
                    icon = { Icon(Icons.Filled.Person, "Profile") },
                    label = { Text(stringResource(R.string.nav_profile)) }
                )
            }
        }
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            when (tab) {
                RiderTab.HOME -> RiderHomeTab(viewModel, state)
                RiderTab.ORDERS -> RiderOrdersTab(viewModel, state)
                RiderTab.EARNINGS -> RiderEarningsTab(viewModel, state)
                RiderTab.SHIFTS -> RiderShiftsTab(viewModel, state)
                RiderTab.PROFILE -> RiderProfileTab(viewModel, state)
            }
        }
    }
}

@Composable
private fun RiderHomeTab(viewModel: RiderViewModel, state: RiderUiState) {
    val context = LocalContext.current
    val rider = state.rider

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.lastKnown(context)?.let { viewModel.setLastKnown(it.first, it.second) }
            viewModel.toggleDuty(true)
        }
    }
    val notificationLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* granted or not, duty flow continues */ }

    fun turnDutyOn() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        val hasLocation = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (hasLocation) {
            LocationHelper.lastKnown(context)?.let { viewModel.setLastKnown(it.first, it.second) }
            viewModel.toggleDuty(true)
        } else {
            locationPermissionLauncher.launch(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            )
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            // Purane rider dashboard jaisa gradient header: naam + duty ek hi nazar mein.
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp))
                    .background(com.indfooddev.core.ui.theme.BrandGradient)
                    .padding(AppSpacing.md)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            state.session?.name ?: rider?.name.orEmpty(),
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.titleLarge,
                            color = androidx.compose.ui.graphics.Color.White
                        )
                        Text(
                            state.effectiveRiderId.ifBlank { "Partner" },
                            color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.85f)
                        )
                        Spacer(Modifier.height(AppSpacing.xs))
                        Text(
                            "KYC: ${rider?.kycStatus ?: "APPROVED"}",
                            color = androidx.compose.ui.graphics.Color.White,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Switch(
                            checked = state.dutyOn,
                            onCheckedChange = { target -> if (target) turnDutyOn() else viewModel.toggleDuty(false) },
                            enabled = !state.actionBusy
                        )
                        Text(
                            if (state.dutyOn) "ONLINE" else "OFFLINE",
                            fontWeight = FontWeight.Bold,
                            color = if (state.dutyOn) androidx.compose.ui.graphics.Color(0xFF6EE7B7) else androidx.compose.ui.graphics.Color.White.copy(alpha = 0.75f)
                        )
                    }
                }
            }
            ErrorText(state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = SuccessGreen)
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                StatCard("Today Earnings", formatRs(state.metrics?.todayEarnings?.amount ?: 0.0), Modifier.weight(1f))
                StatCard("Completed", "${state.metrics?.completedOrders?.count ?: rider?.completedTrips ?: 0}", Modifier.weight(1f))
                StatCard("Week Distance", "${"%.1f".format(state.metrics?.thisWeekDistance?.distanceKm ?: 0.0)} km", Modifier.weight(1f))
            }
        }
        item {
            // Purane dashboard jaisa asal OpenStreetMap (rider + restaurant nishaan)
            PremiumCard {
                Text("Live Map", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                RiderOsmMap(state)
            }
        }
        item {
            if (!state.dutyOn) {
                PremiumCard {
                    Text("Duty OFF hai — available orders dekhne ke liye upar switch ON karo.", fontWeight = FontWeight.SemiBold)
                    Text("Duty ON hote hi live location tracking service shuru ho jayegi.", color = MutedText)
                }
            }
        }
        state.activeOrder?.let { active ->
            item { ActiveTripCard(viewModel, state, active) }
        }
        if (state.dutyOn) {
            item { Text("Available Trips (${state.availableOrders.size})", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium) }
            if (state.availableOrders.isEmpty() && state.activeOrder == null) {
                item { EmptyText("Radar active hai — naya order aate hi yahan dikhega.") }
            } else {
                items(state.availableOrders, key = { it.orderId.orEmpty() }) { order ->
                    AvailableTripCard(viewModel, state, order)
                }
            }
        }
        item { Spacer(Modifier.height(AppSpacing.lg)) }
    }
}

@Composable
private fun StatCard(label: String, value: String, modifier: Modifier) {
    PremiumCard(modifier = modifier) {
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text(label, color = MutedText, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun AvailableTripCard(viewModel: RiderViewModel, state: RiderUiState, order: OrderDto) {
    PremiumCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            StatusChip(order.status())
        }
        Text(order.restaurantName.orEmpty(), fontWeight = FontWeight.SemiBold)
        Text(order.restaurantAddress.orEmpty(), color = MutedText)
        Text("Customer: ${order.deliveryAddress.orEmpty()}", color = MutedText)
        val dist = order.financials?.pickupDistanceKm
        if (dist != null) Text("Pickup distance: ${"%.1f".format(dist)} km", color = MutedText)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(formatRs(order.payable()), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Text("Payout: ${formatRs(order.financials?.riderPayout ?: 0.0)}", color = SuccessGreen)
        }
        Spacer(Modifier.height(AppSpacing.sm))
        Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
            Button(onClick = { viewModel.acceptTrip(order) }, enabled = !state.actionBusy, modifier = Modifier.weight(1f)) { Text("Accept Karo") }
            SecondaryButton("Reject", onClick = { viewModel.rejectTrip(order) }, modifier = Modifier.weight(1f), enabled = !state.actionBusy)
        }
    }
}

@Composable
private fun ActiveTripCard(viewModel: RiderViewModel, state: RiderUiState, order: OrderDto) {
    val context = LocalContext.current
    PremiumCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Active Trip • ${order.displayId()}", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            StatusChip(order.status())
        }
        Spacer(Modifier.height(AppSpacing.xs))
        Text(order.restaurantName.orEmpty(), fontWeight = FontWeight.SemiBold)
        Text(order.restaurantAddress.orEmpty(), color = MutedText)
        order.items.orEmpty().forEach { item ->
            Text("• ${item.name.orEmpty()} × ${item.quantity ?: 1}")
        }
        val pickupToken = order.pickupCode?.asTextOrNull()
        if (!pickupToken.isNullOrBlank()) {
            Text("Pickup Code (restaurant ko dikhana): $pickupToken", color = BrandOrange, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(AppSpacing.sm))
        SecondaryButton("Restaurant tak navigate karo") {
            openDirections(context, order.restaurantLat, order.restaurantLng, order.restaurantAddress.orEmpty())
        }
        Spacer(Modifier.height(AppSpacing.sm))
        when (order.status()) {
            "RIDER_ASSIGNED", "ACCEPTED_BY_RIDER" -> {
                PrimaryButton(
                    "Shop Par Pahunch Gaya (Arrived)",
                    loading = state.actionBusy,
                    onClick = { order.orderId?.let { viewModel.arriveAtShop(it) } }
                )
            }
            "RIDER_ARRIVED", "AT_RESTAURANT" -> {
                PrimaryButton(
                    "Order Picked Up",
                    loading = state.actionBusy,
                    onClick = { order.orderId?.let { viewModel.pickupOrder(it) } }
                )
            }
            "HANDED_OVER", "OUT_FOR_DELIVERY", "ON_THE_WAY", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP" -> {
                Text("Customer: ${order.deliveryAddress.orEmpty()}", color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton("Customer tak navigate karo") {
                    openDirections(context, order.customerLat, order.customerLng, order.deliveryAddress.orEmpty())
                }
                Spacer(Modifier.height(AppSpacing.md))
                DeliverSection(viewModel, state, order)
            }
            else -> Text("Status: ${order.status()} — agla step server se aayega, refresh karo.", color = MutedText)
        }
    }
}

@Composable
private fun DeliverSection(viewModel: RiderViewModel, state: RiderUiState, order: OrderDto) {
    val context = LocalContext.current
    val isOnlineOrder = order.paymentMethod.equals("ONLINE", ignoreCase = true)
    var paymentType by remember(order.orderId) { mutableStateOf(if (isOnlineOrder) "PREPAID" else "CASH") }
    var otp by remember(order.orderId) { mutableStateOf("") }
    var proofPhoto by remember(order.orderId) { mutableStateOf("") }
    var localError by remember(order.orderId) { mutableStateOf<String?>(null) }
    val proofPicker = rememberBase64ImagePicker { if (it != null) proofPhoto = it }

    Text("Delivery Complete Karo", fontWeight = FontWeight.Bold)
    if (isOnlineOrder) {
        Text("Online payment pehle hi ho chuka hai (PREPAID). Sirf customer OTP verify karo.", color = MutedText)
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
            FilterChip(selected = paymentType == "CASH", onClick = { paymentType = "CASH" }, label = { Text("CASH liya") })
            FilterChip(selected = paymentType == "ONLINE_QR", onClick = { paymentType = "ONLINE_QR" }, label = { Text("UPI/QR se liya") })
        }
        Spacer(Modifier.height(AppSpacing.sm))
        if (paymentType == "ONLINE_QR") {
            val qrInfo = state.codQrInfo?.takeIf { state.codQrOrderId == order.orderId }
            if (qrInfo == null) {
                SecondaryButton("COD QR banao (customer scan karega)") {
                    order.orderId?.let { viewModel.generateCodQr(it) }
                }
            } else {
                PremiumCard {
                    Text("Customer ko QR scan karne do:", fontWeight = FontWeight.SemiBold)
                    val link = qrInfo.paymentUrl ?: qrInfo.qrUrl
                    if (!link.isNullOrBlank()) {
                        Text(link, color = BrandOrange)
                        Spacer(Modifier.height(AppSpacing.sm))
                        SecondaryButton("QR payment link kholo") {
                            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }
                        }
                    } else {
                        Text("QR link server se nahi mila.", color = MutedText)
                    }
                    Spacer(Modifier.height(AppSpacing.sm))
                    PrimaryButton("Payment Check Karo", loading = state.actionBusy) {
                        order.orderId?.let { viewModel.checkCodQr(it) }
                    }
                    if (qrInfo.isPaid == true) {
                        Text("Payment mil gaya! Ab neeche OTP verify karo.", color = SuccessGreen, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(Modifier.height(AppSpacing.sm))
        }
    }
    AppTextField(
        value = otp,
        onValueChange = { v -> otp = v.filter { it.isDigit() }.take(4) },
        label = "Customer OTP (4 digit) *",
        keyboardType = androidx.compose.ui.text.input.KeyboardType.Number
    )
    Spacer(Modifier.height(AppSpacing.sm))
    SecondaryButton(if (proofPhoto.isBlank()) "Delivery proof photo (optional)" else "Proof photo select ho gayi — badlo") { proofPicker() }
    ErrorText(localError)
    Spacer(Modifier.height(AppSpacing.sm))
    PrimaryButton(
        "VERIFY OTP & DELIVER",
        loading = state.actionBusy,
        onClick = {
            if (otp.length != 4) {
                localError = "Sahi 4-digit OTP daalo — customer se poochho."
            } else {
                localError = null
                order.orderId?.let { id ->
                    viewModel.verifyDelivery(id, otp, paymentType, proofPhoto.ifBlank { null })
                }
            }
        }
    )
}

@Composable
private fun RiderOrdersTab(viewModel: RiderViewModel, state: RiderUiState) {
    LaunchedEffect(Unit) { viewModel.loadMyOrders() }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Your Deliveries", "Tumhare saare trips") }
        if (state.myOrders.isEmpty()) {
            item { EmptyText("Abhi koi delivery history nahi hai.") }
        } else {
            items(state.myOrders, key = { it.orderId.orEmpty() }) { order ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        StatusChip(order.status())
                    }
                    Text(order.restaurantName.orEmpty(), color = MutedText)
                    Text("Payout: ${formatRs(order.financials?.riderPayout ?: 0.0)} • Total: ${formatRs(order.payable())}", color = MutedText)
                    Text(order.createdAt.orEmpty(), color = MutedText)
                }
            }
        }
    }
}

@Composable
private fun RiderEarningsTab(viewModel: RiderViewModel, state: RiderUiState) {
    LaunchedEffect(Unit) { viewModel.loadStats(); viewModel.loadSettings() }
    val rider = state.rider
    val settings = state.settings
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        ScreenTitle("Earnings", "Wallet aur incentive")
        PremiumCard {
            Text("Wallet Balance", color = MutedText)
            Text(formatRs(rider?.walletBalance ?: 0.0), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("Total Earnings: ${formatRs(rider?.totalEarnings ?: 0.0)}", color = MutedText)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
            StatCard("Today", formatRs(state.metrics?.todayEarnings?.amount ?: 0.0), Modifier.weight(1f))
            StatCard("Trips Done", "${rider?.completedTrips ?: state.metrics?.completedOrders?.count ?: 0}", Modifier.weight(1f))
            StatCard("Incentive", formatRs(state.metrics?.incentiveBonus?.amount ?: (settings?.riderIncentiveBonus ?: 0.0)), Modifier.weight(1f))
        }
        PremiumCard {
            Text("Rate Card", fontWeight = FontWeight.Bold)
            Text("Per KM Rate: ${formatRs(settings?.riderPerKmRate ?: 0.0)}")
            Text("Incentive: ${if (settings?.riderIncentiveActive == true) "Active — ${formatRs(settings.riderIncentiveBonus ?: 0.0)}" else "Inactive"}")
            Text("Minimum base pay: ${formatRs(settings?.riderMinBasePay ?: 0.0)}")
        }
        PrimaryButton("Refresh", onClick = { viewModel.loadStats(); viewModel.loadSettings() })
    }
}

@Composable
private fun RiderShiftsTab(viewModel: RiderViewModel, state: RiderUiState) {
    LaunchedEffect(Unit) { viewModel.loadShifts() }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Shifts", "Duty shifts book karo") }
        if (state.shifts.isEmpty()) {
            item { EmptyText("Abhi koi shift available nahi hai.") }
        } else {
            items(state.shifts, key = { it.id.orEmpty() }) { shift ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(shift.name.orEmpty(), fontWeight = FontWeight.Bold)
                            Text(shift.time.orEmpty(), color = MutedText)
                        }
                        if (shift.isBooked == true) {
                            SecondaryButton("Cancel", onClick = { shift.id?.let { viewModel.cancelShift(it) } }, enabled = !state.actionBusy)
                        } else {
                            Button(onClick = { shift.id?.let { viewModel.bookShift(it) } }, enabled = !state.actionBusy) { Text("Book") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RiderProfileTab(viewModel: RiderViewModel, state: RiderUiState) {
    val context = LocalContext.current
    val rider = state.rider
    val session = state.session
    val locationGranted = remember {
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    }
    val cameraGranted = remember {
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Profile") }
        item {
            PremiumCard {
                Text(session?.name ?: rider?.name.orEmpty(), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(session?.phone.orEmpty(), color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                InfoRow("Permanent Rider ID", state.effectiveRiderId.ifBlank { "—" })
                InfoRow("KYC Status", rider?.kycStatus ?: "—")
                InfoRow("Vehicle", "${rider?.vehicleType.orEmpty()} • ${rider?.bikeNumber.orEmpty()}")
                InfoRow("Wallet", formatRs(rider?.walletBalance ?: 0.0))
                InfoRow("Completed Trips", "${rider?.completedTrips ?: 0}")
                InfoRow("Location Permission", if (locationGranted) "Granted" else "Not granted")
                InfoRow("Camera Permission", if (cameraGranted) "Granted" else "Not granted")
            }
        }
        item {
            PremiumCard {
                Text("Referral Code", fontWeight = FontWeight.Bold)
                Text(state.effectiveRiderId.ifBlank { "—" }, color = BrandOrange, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton("WhatsApp par share karo") {
                    val text = "INDfood delivery partner bano! Mera code: ${state.effectiveRiderId}"
                    runCatching {
                        context.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/?text=${Uri.encode(text)}"))
                        )
                    }
                }
            }
        }
        item {
            PremiumCard {
                Text("Support: WhatsApp 919876543210 (purane app wala number)", color = MutedText)
            }
        }
        item {
            IconButton(onClick = { viewModel.logout() }) { Icon(Icons.Filled.Logout, "Logout") }
            PrimaryButton("Logout", onClick = { viewModel.logout() })
            Spacer(Modifier.height(AppSpacing.sm))
            Text("INDfood Rider Native v2.0.0 (com.indfooddev.rider)", color = MutedText)
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, color = MutedText, modifier = Modifier.weight(1f))
        Text(value.ifBlank { "—" }, fontWeight = FontWeight.Medium)
    }
}

/** Asal OpenStreetMap — purane Leaflet dashboard map ki jagah native map view. */
@Composable
private fun RiderOsmMap(state: RiderUiState) {
    val active = state.activeOrder
    val centerLat = state.lastKnownLat ?: active?.restaurantLat ?: 28.6139
    val centerLng = state.lastKnownLng ?: active?.restaurantLng ?: 77.2090

    // Purane app ki tarah asal sadak wala raasta: pehle restaurant tak,
    // order uthane ke baad customer tak.
    var routePoints by remember(active?.orderId, active?.status()) { mutableStateOf<List<Pair<Double, Double>>>(emptyList()) }
    LaunchedEffect(active?.orderId, active?.status(), state.lastKnownLat, state.lastKnownLng) {
        val picked = active?.status() in setOf("HANDED_OVER", "OUT_FOR_DELIVERY", "ON_THE_WAY")
        val fromLat = active?.riderLat ?: state.lastKnownLat
        val fromLng = active?.riderLng ?: state.lastKnownLng
        val toLat = if (picked) active?.customerLat else active?.restaurantLat
        val toLng = if (picked) active?.customerLng else active?.restaurantLng
        if (fromLat != null && fromLng != null && toLat != null && toLng != null) {
            routePoints = fetchOsrmRoutePoints(fromLat, fromLng, toLat, toLng)
        }
    }

    androidx.compose.runtime.key(state.lastKnownLat, state.lastKnownLng, active?.orderId, routePoints.size) {
        androidx.compose.ui.viewinterop.AndroidView(
            factory = { ctx ->
                org.osmdroid.views.MapView(ctx).apply {
                    minZoomLevel = 5.0
                    maxZoomLevel = 19.0
                    setTileSource(org.osmdroid.tileprovider.tilesource.TileSourceFactory.MAPNIK)
                    controller.setZoom(15.0)
                    controller.setCenter(org.osmdroid.util.GeoPoint(centerLat, centerLng))

                    fun marker(lat: Double, lng: Double, title: String, tint: Int) {
                        val m = org.osmdroid.views.overlay.Marker(this@apply).apply {
                            position = org.osmdroid.util.GeoPoint(lat, lng)
                            this.title = title
                            icon = androidx.core.content.ContextCompat.getDrawable(ctx, android.R.drawable.ic_menu_mylocation)
                                ?.mutate()
                                ?.apply { setTint(tint) }
                        }
                        overlays.add(m)
                    }
                    state.lastKnownLat?.let { lat ->
                        state.lastKnownLng?.let { lng ->
                            marker(lat, lng, "Tumhari location", android.graphics.Color.parseColor("#10B981"))
                        }
                    }
                    active?.restaurantLat?.let { lat ->
                        active.restaurantLng?.let { lng ->
                            marker(lat, lng, active.restaurantName.orEmpty(), android.graphics.Color.parseColor("#FA6204"))
                        }
                    }
                    if (routePoints.size >= 2) {
                        val line = org.osmdroid.views.overlay.Polyline(this@apply).apply {
                            setPoints(routePoints.map { org.osmdroid.util.GeoPoint(it.first, it.second) })
                            color = android.graphics.Color.parseColor("#FA6204")
                            width = 6f
                        }
                        overlays.add(line)
                    }
                    invalidate()
                }
            },
            modifier = Modifier
                .fillMaxWidth()
                .height(190.dp)
                .clip(RoundedCornerShape(18.dp))
        )
    }
}
