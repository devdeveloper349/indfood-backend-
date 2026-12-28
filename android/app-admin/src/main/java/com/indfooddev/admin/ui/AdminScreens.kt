package com.indfooddev.admin.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.size
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.LocalOffer
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.MonetizationOn
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.AlertDialog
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
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import com.indfooddev.core.network.BroadcastPromoRequest
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.UpdateSettingsRequest
import com.indfooddev.core.network.asAssignedRider
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.BrandHeader
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.theme.AppSpacing
import androidx.compose.material3.Surface
import com.indfooddev.core.ui.components.ClayIconBadge
import com.indfooddev.core.ui.theme.AppShapes
import com.indfooddev.core.ui.theme.ClayPalette
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.InkNavy
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import kotlinx.coroutines.delay

fun formatRs(amount: Double): String =
    if (amount % 1.0 == 0.0) "₹${amount.toLong()}" else "₹%.2f".format(amount)

@Composable
fun AdminLoginScreen(viewModel: AdminViewModel, state: AdminUiState) {
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        BrandHeader(title = "Super Admin", subtitle = "INDfood Master Owner Control Center")
        Column(
            modifier = Modifier.padding(AppSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            ErrorText(state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = MutedText)
            Text("Admin login karo", fontWeight = FontWeight.Bold)
            Text("Username/password server par config hain (ADMIN_USERNAME). Credentials app mein hardcoded nahi hain.", color = MutedText)
            AppTextField(username, { username = it }, "Admin username")
            AppTextField(password, { password = it }, "Password", keyboardType = KeyboardType.Password, isPassword = true)
            PrimaryButton("LOGIN", onClick = { viewModel.login(username, password) }, loading = state.authBusy)
        }
    }
}

private enum class AdminTab { OVERVIEW, VERIFY, ORDERS, FINANCE, MANAGE }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminShellScreen(viewModel: AdminViewModel, state: AdminUiState) {
    var tab by remember { mutableStateOf(AdminTab.OVERVIEW) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(20_000)
            viewModel.loadDashboard()
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("INDfood Admin") },
                actions = {
                    IconButton(onClick = { viewModel.loadDashboard() }) { Icon(Icons.Filled.Refresh, "Refresh") }
                    TextButton(onClick = { viewModel.logout() }) { Text("Logout") }
                }
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == AdminTab.OVERVIEW, onClick = { tab = AdminTab.OVERVIEW },
                    icon = { Icon(Icons.Filled.Dashboard, "Overview") }, label = { Text("Overview") }
                )
                NavigationBarItem(
                    selected = tab == AdminTab.VERIFY, onClick = { tab = AdminTab.VERIFY },
                    icon = { Icon(Icons.Filled.VerifiedUser, "Verify") }, label = { Text("Verify") }
                )
                NavigationBarItem(
                    selected = tab == AdminTab.ORDERS, onClick = { tab = AdminTab.ORDERS },
                    icon = { Icon(Icons.Filled.ShoppingBag, "Orders") }, label = { Text("Orders") }
                )
                NavigationBarItem(
                    selected = tab == AdminTab.FINANCE, onClick = { tab = AdminTab.FINANCE },
                    icon = { Icon(Icons.Filled.MonetizationOn, "Finance") }, label = { Text("Finance") }
                )
                NavigationBarItem(
                    selected = tab == AdminTab.MANAGE, onClick = { tab = AdminTab.MANAGE },
                    icon = { Icon(Icons.Filled.AdminPanelSettings, "Manage") }, label = { Text("Manage") }
                )
            }
        }
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            when (tab) {
                AdminTab.OVERVIEW -> OverviewTab(viewModel, state, onGoTab = { tab = it }) { tab = AdminTab.VERIFY }
                AdminTab.VERIFY -> VerifyTab(viewModel, state)
                AdminTab.ORDERS -> AdminOrdersTab(viewModel, state)
                AdminTab.FINANCE -> FinanceTab(viewModel, state)
                AdminTab.MANAGE -> ManageTab(viewModel, state)
            }
        }
    }
}

@Composable
private fun OverviewTab(viewModel: AdminViewModel, state: AdminUiState, onGoTab: (AdminTab) -> Unit, onGoVerify: () -> Unit) {
    val stats = state.stats
    val wallet = stats?.wallet
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            ScreenTitle("Overview", "System ek nazar mein")
            ErrorText(state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = SuccessGreen)
            if (state.loading) LoadingBox()
        }
        item {
            // Purane admin jaisa gehra (dark navy) profit card — professional look.
            Surface(shape = AppShapes.card, color = InkNavy) {
                Column(modifier = Modifier.padding(AppSpacing.md)) {
                    Text("Net Profit", color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.75f))
                    Text(
                        formatRs(wallet?.netProfit ?: 0.0),
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Black,
                        color = androidx.compose.ui.graphics.Color.White
                    )
                    Text(
                        "Revenue ${formatRs(wallet?.totalRevenue ?: 0.0)} • Commission ${formatRs(wallet?.totalCommission ?: 0.0)}",
                        color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.85f)
                    )
                }
            }
        }
        item {
            // Purane dashboard jaisi shortcut goliyan — clay vector icons ke saath
            Text("Quick Actions", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(AppSpacing.sm))
            Column(verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                    AdminShortcutCard("Verification", "KYC + Restaurants", ClayPalette.mint, Icons.Filled.VerifiedUser, Modifier.weight(1f)) { onGoTab(AdminTab.VERIFY) }
                    AdminShortcutCard("Orders", "Saare orders", ClayPalette.peach, Icons.Filled.ShoppingBag, Modifier.weight(1f)) { onGoTab(AdminTab.ORDERS) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                    AdminShortcutCard("Finance", "Rates & commission", ClayPalette.amber, Icons.Filled.MonetizationOn, Modifier.weight(1f)) { onGoTab(AdminTab.FINANCE) }
                    AdminShortcutCard("Promotions", "Offers & codes", ClayPalette.lavender, Icons.Filled.LocalOffer, Modifier.weight(1f)) { onGoTab(AdminTab.MANAGE) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                    AdminShortcutCard("Investigation", "Rider lookup", ClayPalette.sky, Icons.Filled.Search, Modifier.weight(1f)) { onGoTab(AdminTab.MANAGE) }
                    AdminShortcutCard("Settings", "Updates & reset", ClayPalette.rose, Icons.Filled.Settings, Modifier.weight(1f)) { onGoTab(AdminTab.MANAGE) }
                }
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                StatCard("Total Orders", "${stats?.totalOrders ?: 0}", Modifier.weight(1f))
                StatCard("Active", "${stats?.activeOrders ?: 0}", Modifier.weight(1f))
                StatCard("Completed", "${stats?.completedOrders ?: 0}", Modifier.weight(1f))
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                StatCard("Restaurants", "${stats?.totalRestaurants ?: 0}", Modifier.weight(1f))
                StatCard("Riders OK", "${stats?.approvedRiders ?: 0}/${stats?.totalRiders ?: 0}", Modifier.weight(1f))
                StatCard("Pending KYC", "${stats?.pendingKycRiders ?: state.pendingKyc.size}", Modifier.weight(1f))
            }
        }
        item {
            PremiumCard {
                Text("Pending Verification", fontWeight = FontWeight.Bold)
                Text("Rider KYC: ${state.pendingKyc.size}  •  Restaurants pending: ${state.restaurants.count { it.verificationStatus?.uppercase() == "PENDING_APPROVAL" }}")
                Spacer(Modifier.height(AppSpacing.sm))
                PrimaryButton("Verify screen kholo", onClick = onGoVerify)
            }
        }
        item { Text("Recent Orders", fontWeight = FontWeight.Bold) }
        if (state.recentOrders.isEmpty()) {
            item { EmptyText("Koi recent order nahi mila.") }
        } else {
            items(state.recentOrders, key = { it.orderId.orEmpty() }) { order ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        StatusChip(order.status())
                    }
                    Text("${order.restaurantName.orEmpty()} • ${order.items.orEmpty().joinToString { it.name.orEmpty() }}", color = MutedText)
                    Text("Total: ${formatRs(order.payable())}", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun AdminShortcutCard(
    title: String,
    subtitle: String,
    clay: com.indfooddev.core.ui.theme.ClayColors,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    modifier: Modifier,
    onClick: () -> Unit
) {
    PremiumCard(modifier = modifier.clickable { onClick() }) {
        ClayIconBadge(containerColor = clay.container, badgeSize = 48.dp) {
            Icon(icon, null, tint = clay.tint, modifier = Modifier.size(24.dp))
        }
        Spacer(Modifier.height(AppSpacing.sm))
        Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
        Text(subtitle, color = MutedText, style = MaterialTheme.typography.bodySmall)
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
private fun VerifyTab(viewModel: AdminViewModel, state: AdminUiState) {
    var sub by remember { mutableStateOf("RIDER") }
    var restFilter by remember { mutableStateOf("ALL") }
    var rejectReasonFor by remember { mutableStateOf<Pair<String, String>?>(null) }
    var rejectText by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            ScreenTitle("Verification", "Rider KYC aur restaurant approvals")
            ErrorText(state.error)
            Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                FilterChip(selected = sub == "RIDER", onClick = { sub = "RIDER" }, label = { Text("Rider KYC (${state.pendingKyc.size})") })
                FilterChip(selected = sub == "RESTAURANT", onClick = { sub = "RESTAURANT" }, label = { Text("Restaurants") })
            }
        }
        if (sub == "RIDER") {
            item { SecondaryButton("Refresh KYC list", onClick = { viewModel.loadPendingKyc() }) }
            if (state.pendingKyc.isEmpty() && !state.loading) {
                item { EmptyText("Koi pending KYC nahi hai. Nayi application aate hi yahan dikhegi.") }
            }
            items(state.pendingKyc, key = { (it.userId ?: it.permanentRiderId ?: it.phone).orEmpty() }) { rider ->
                PremiumCard {
                    Text(rider.name.orEmpty(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text("Phone: ${rider.phone.orEmpty()}", color = MutedText)
                    Text("PAN: ${rider.panNumber.orEmpty()} • DL: ${rider.drivingLicense.orEmpty()}", color = MutedText)
                    Text("Vehicle: ${rider.vehicleType.orEmpty()} • ${rider.bikeNumber.orEmpty()}", color = MutedText)
                    Text("${rider.address.orEmpty()} ${rider.city.orEmpty()} ${rider.pincode.orEmpty()}", color = MutedText)
                    Text("Rider ID: ${rider.effectiveId()}", color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        PrimaryButton("Approve", onClick = { viewModel.approveKyc(rider) }, modifier = Modifier.weight(1f), loading = state.actionBusy)
                        SecondaryButton("Reject", onClick = {
                            rejectReasonFor = "KYC" to (rider.userId ?: rider.id.orEmpty())
                            rejectText = ""
                        }, modifier = Modifier.weight(1f))
                    }
                }
            }
        } else {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                    listOf("ALL", "PENDING", "APPROVED", "REJECTED").forEach { f ->
                        FilterChip(selected = restFilter == f, onClick = { restFilter = f }, label = { Text(f) })
                    }
                }
            }
            val filtered = state.restaurants.filter { r ->
                when (restFilter) {
                    "PENDING" -> r.verificationStatus?.uppercase() == "PENDING_APPROVAL"
                    "APPROVED" -> r.verificationStatus?.uppercase() == "APPROVED"
                    "REJECTED" -> r.verificationStatus?.uppercase() == "REJECTED"
                    else -> true
                }
            }
            if (filtered.isEmpty()) {
                item { EmptyText("Is filter mein koi restaurant nahi hai.") }
            }
            items(filtered, key = { it.id.orEmpty() }) { rest ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(rest.name.orEmpty(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        StatusChip(rest.verificationStatus ?: "—")
                    }
                    Text("Owner: ${rest.ownerName.orEmpty()} • ${rest.phone.orEmpty()}", color = MutedText)
                    Text("${rest.address.orEmpty()} ${rest.city.orEmpty()} ${rest.pincode.orEmpty()}", color = MutedText)
                    Text("FSSAI: ${rest.fssaiNumber.orEmpty()} • Commission: ${rest.commissionPercent ?: 0.0}% • Menu items: ${rest.menuItemCount ?: rest.menu?.size ?: 0}", color = MutedText)
                    if (!rest.rejectionReason.isNullOrBlank()) Text("Reject reason: ${rest.rejectionReason}", color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        PrimaryButton("Approve", onClick = { rest.id?.let { viewModel.approveRestaurant(it) } }, modifier = Modifier.weight(1f), loading = state.actionBusy)
                        SecondaryButton("Reject", onClick = {
                            rejectReasonFor = "RESTAURANT" to rest.id.orEmpty()
                            rejectText = ""
                        }, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }

    rejectReasonFor?.let { (kind, id) ->
        AlertDialog(
            onDismissRequest = { rejectReasonFor = null },
            title = { Text("Reject Reason") },
            text = {
                Column {
                    Text("Yeh reason owner/rider ko dikhega. Saaf likho.")
                    Spacer(Modifier.height(AppSpacing.sm))
                    AppTextField(rejectText, { rejectText = it }, "Reason")
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (kind == "KYC") {
                        val rider = state.pendingKyc.firstOrNull { (it.userId ?: it.id) == id }
                        if (rider != null) viewModel.rejectKyc(rider, rejectText)
                    } else {
                        viewModel.rejectRestaurant(id, rejectText)
                    }
                    rejectReasonFor = null
                }) { Text("Reject Confirm") }
            },
            dismissButton = { TextButton(onClick = { rejectReasonFor = null }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun AdminOrdersTab(viewModel: AdminViewModel, state: AdminUiState) {
    var expandedId by remember { mutableStateOf<String?>(null) }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) { ScreenTitle("All Orders", "${state.orders.size} orders") }
                IconButton(onClick = { viewModel.loadOrders() }) { Icon(Icons.Filled.Refresh, "Refresh") }
            }
        }
        if (state.orders.isEmpty() && !state.loading) {
            item { EmptyText("Koi order nahi mila.") }
        }
        items(state.orders, key = { it.orderId.orEmpty() }) { order ->
            val expanded = expandedId == order.orderId
            PremiumCard(modifier = Modifier.clickable { expandedId = if (expanded) null else order.orderId }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    StatusChip(order.status())
                }
                Text("${order.restaurantName.orEmpty()} → ${order.customerName.orEmpty()} (${order.customerPhone.orEmpty()})", color = MutedText)
                Text("Payment: ${order.paymentMethod.orEmpty()} • ${formatRs(order.payable())}", fontWeight = FontWeight.SemiBold)
                if (expanded) {
                    Spacer(Modifier.height(AppSpacing.sm))
                    order.items.orEmpty().forEach { item ->
                        Text("• ${item.name.orEmpty()} × ${item.quantity ?: 1} — ${formatRs((item.price ?: 0.0) * (item.quantity ?: 1))}", color = MutedText)
                    }
                    order.financials?.let { fin ->
                        Text("Food: ${formatRs(fin.foodTotal ?: 0.0)} • Delivery: ${formatRs(fin.deliveryFee ?: 0.0)} • Platform: ${formatRs(fin.platformFee ?: 0.0)}", color = MutedText)
                        Text("Owner commission: ${formatRs(fin.ownerCommission ?: 0.0)} • Rider payout: ${formatRs(fin.riderPayout ?: 0.0)} • Restaurant earning: ${formatRs(fin.restaurantEarning ?: 0.0)}", color = MutedText)
                    }
                    order.assignedRider.asAssignedRider()?.let { rider ->
                        Text("Rider: ${rider.name.orEmpty()} (${rider.phone.orEmpty()})", color = MutedText)
                    }
                    Text("Address: ${order.deliveryAddress.orEmpty()}", color = MutedText)
                    Text("Created: ${order.createdAt.orEmpty()}", color = MutedText)
                } else {
                    Text("Details dekhne ke liye tap karo", color = BrandOrange)
                }
            }
        }
    }
}

@Composable
private fun FinanceTab(viewModel: AdminViewModel, state: AdminUiState) {
    val s = state.settings
    // remember(settings) — server se nayi values aate hi fields refresh honge
    var perKm by remember(s) { mutableStateOf(s?.riderPerKmRate?.toString().orEmpty()) }
    var incentiveBonus by remember(s) { mutableStateOf(s?.riderIncentiveBonus?.toString().orEmpty()) }
    var incentiveActive by remember(s) { mutableStateOf(s?.riderIncentiveActive ?: false) }
    var minBase by remember(s) { mutableStateOf(s?.riderMinBasePay?.toString().orEmpty()) }
    var defaultCommission by remember(s) { mutableStateOf(s?.defaultRestaurantCommission?.toString().orEmpty()) }
    var platformFee by remember(s) { mutableStateOf(s?.defaultPlatformFee?.toString().orEmpty()) }
    var baseFee by remember(s) { mutableStateOf(s?.customerBaseDeliveryFee?.toString().orEmpty()) }
    var customerPerKm by remember(s) { mutableStateOf(s?.customerPerKmDeliveryFee?.toString().orEmpty()) }
    var businessName by remember(s) { mutableStateOf(s?.businessName.orEmpty()) }
    var businessUpi by remember(s) { mutableStateOf(s?.businessUpiId.orEmpty()) }
    var globalCommission by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            ScreenTitle("Finance & Settings", "Rates aur commission yahan se badlo")
            ErrorText(localError ?: state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = SuccessGreen)
        }
        item {
            PremiumCard {
                Text("Rider Pricing", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(perKm, { perKm = it }, "Rider per KM rate (₹)", keyboardType = KeyboardType.Number)
                AppTextField(minBase, { minBase = it }, "Rider minimum base pay (₹)", keyboardType = KeyboardType.Number)
                AppTextField(incentiveBonus, { incentiveBonus = it }, "Incentive bonus (₹)", keyboardType = KeyboardType.Number)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Incentive active", modifier = Modifier.weight(1f))
                    Switch(checked = incentiveActive, onCheckedChange = { incentiveActive = it })
                }
            }
        }
        item {
            PremiumCard {
                Text("Customer Fees & Platform", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(defaultCommission, { defaultCommission = it }, "Default restaurant commission (%)", keyboardType = KeyboardType.Number)
                AppTextField(platformFee, { platformFee = it }, "Platform fee (₹)", keyboardType = KeyboardType.Number)
                AppTextField(baseFee, { baseFee = it }, "Customer base delivery fee (₹)", keyboardType = KeyboardType.Number)
                AppTextField(customerPerKm, { customerPerKm = it }, "Customer per KM fee (₹)", keyboardType = KeyboardType.Number)
                AppTextField(businessName, { businessName = it }, "Business name")
                AppTextField(businessUpi, { businessUpi = it }, "Business UPI ID (COD QR isi par jayega)")
            }
        }
        item {
            PrimaryButton(
                "Settings Save Karo",
                loading = state.actionBusy,
                onClick = {
                    fun num(v: String): Double? = v.trim().toDoubleOrNull()
                    val badNumber = listOf(perKm, incentiveBonus, minBase, defaultCommission, platformFee, baseFee, customerPerKm)
                        .any { it.isNotBlank() && it.trim().toDoubleOrNull() == null }
                    if (badNumber) {
                        localError = "Koi number galat hai — sirf numbers daalo."
                    } else {
                        localError = null
                        viewModel.saveSettings(
                            UpdateSettingsRequest(
                                riderPerKmRate = num(perKm),
                                riderIncentiveBonus = num(incentiveBonus),
                                riderIncentiveActive = incentiveActive,
                                riderMinBasePay = num(minBase),
                                businessName = businessName.trim().ifBlank { null },
                                businessUpiId = businessUpi.trim().ifBlank { null },
                                defaultRestaurantCommission = num(defaultCommission),
                                defaultPlatformFee = num(platformFee),
                                customerBaseDeliveryFee = num(baseFee),
                                customerPerKmDeliveryFee = num(customerPerKm)
                            )
                        )
                    }
                }
            )
            SecondaryButton("Server se latest values lao") { viewModel.loadSettings() }
        }
        item {
            PremiumCard {
                Text("Global Restaurant Commission", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(globalCommission, { globalCommission = it }, "Commission % (sab par lagu)", keyboardType = KeyboardType.Number)
                Spacer(Modifier.height(AppSpacing.sm))
                PrimaryButton("Global Commission Lagao", loading = state.actionBusy, onClick = {
                    val pct = globalCommission.trim().toDoubleOrNull()
                    if (pct == null) localError = "Sahi % daalo."
                    else {
                        localError = null
                        viewModel.updateCommission(null, pct)
                    }
                })
            }
        }
        item { Text("Per-Restaurant Commission", fontWeight = FontWeight.Bold) }
        if (state.restaurants.isEmpty()) {
            item { EmptyText("Restaurant list khaali hai.") }
        } else {
            items(state.restaurants, key = { it.id.orEmpty() }) { rest ->
                var pct by remember(rest.id, rest.commissionPercent) {
                    mutableStateOf(rest.commissionPercent?.toString().orEmpty())
                }
                PremiumCard {
                    Text(rest.name.orEmpty(), fontWeight = FontWeight.Bold)
                    Text("Abhi: ${rest.commissionPercent ?: 0.0}%", color = MutedText)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) {
                            AppTextField(pct, { pct = it }, "Commission %", keyboardType = KeyboardType.Number)
                        }
                        Spacer(Modifier.padding(AppSpacing.xs))
                        PrimaryButton("Set", loading = state.actionBusy, modifier = Modifier.weight(0.6f), onClick = {
                            val v = pct.trim().toDoubleOrNull()
                            if (v == null) localError = "${rest.name}: sahi % daalo."
                            else {
                                localError = null
                                rest.id?.let { viewModel.updateCommission(it, v) }
                            }
                        })
                    }
                }
            }
        }
        item { Spacer(Modifier.height(AppSpacing.lg)) }
    }
}

@Composable
private fun ManageTab(viewModel: AdminViewModel, state: AdminUiState) {
    var promoCode by remember { mutableStateOf("") }
    var promoDiscount by remember { mutableStateOf("") }
    var promoMin by remember { mutableStateOf("") }
    var promoTitle by remember { mutableStateOf("") }
    var lookupQuery by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
    var rollbackTarget by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var localError by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            ScreenTitle("Manage", "Promos, rider investigation, OTA, danger zone")
            ErrorText(localError ?: state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = SuccessGreen)
        }
        item {
            PremiumCard {
                Text("Naya Promo Broadcast Karo", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(promoCode, { promoCode = it }, "Code (e.g. FLAT100)")
                AppTextField(promoDiscount, { promoDiscount = it }, "Discount ₹ ya % (backend format)", keyboardType = KeyboardType.Number)
                AppTextField(promoMin, { promoMin = it }, "Min order (₹)", keyboardType = KeyboardType.Number)
                AppTextField(promoTitle, { promoTitle = it }, "Title")
                Spacer(Modifier.height(AppSpacing.sm))
                PrimaryButton("Broadcast Karo", loading = state.actionBusy, onClick = {
                    val discount = promoDiscount.trim().toDoubleOrNull()
                    if (promoCode.isBlank() || discount == null) {
                        localError = "Code aur sahi discount daalo."
                    } else {
                        localError = null
                        viewModel.broadcastPromo(
                            BroadcastPromoRequest(
                                code = promoCode.trim().uppercase(),
                                discount = discount,
                                minOrder = promoMin.trim().toDoubleOrNull(),
                                title = promoTitle.trim().ifBlank { null }
                            )
                        )
                    }
                })
            }
        }
        item { Text("Saare Promos", fontWeight = FontWeight.Bold) }
        if (state.promos.isEmpty()) {
            item { EmptyText("Koi promo nahi mila.") }
        } else {
            items(state.promos, key = { it.id ?: it.code.orEmpty() }) { promo ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(promo.code.orEmpty(), fontWeight = FontWeight.Bold, color = BrandOrange)
                            Text("${promo.title.orEmpty()} • ${formatRs(promo.discount ?: 0.0)} off • Min ${formatRs(promo.minOrder ?: 0.0)}", color = MutedText)
                        }
                        Switch(
                            checked = promo.active != false,
                            onCheckedChange = { promo.id?.let { viewModel.togglePromo(it) } }
                        )
                    }
                }
            }
        }
        item {
            PremiumCard {
                Text("Rider Investigation", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(lookupQuery, { lookupQuery = it }, "Phone / naam / Rider ID se dhundo")
                Spacer(Modifier.height(AppSpacing.sm))
                PrimaryButton("Lookup Karo", loading = state.loading, onClick = { viewModel.lookupRider(lookupQuery) })
                state.lookupRider?.let { rider ->
                    Spacer(Modifier.height(AppSpacing.md))
                    Text(rider.name.orEmpty(), fontWeight = FontWeight.Bold)
                    Text("Phone: ${rider.phone.orEmpty()} • ID: ${rider.effectiveId()}", color = MutedText)
                    Text("KYC: ${rider.kycStatus.orEmpty()} • Blocked: ${rider.isBlocked == true}", color = MutedText)
                    Text("Wallet: ${formatRs(rider.walletBalance ?: 0.0)} • Trips: ${rider.completedTrips ?: 0} • PAN: ${rider.panNumber.orEmpty()}", color = MutedText)
                    Text("Bike: ${rider.bikeNumber.orEmpty()} • Age/DOB: ${rider.age ?: rider.dob.orEmpty()}", color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    SecondaryButton(if (rider.isBlocked == true) "Unblock Rider" else "Block Rider") {
                        viewModel.toggleBlockRider(rider.effectiveId())
                    }
                    Spacer(Modifier.height(AppSpacing.sm))
                    Text("Is rider ke orders (${state.lookupOrders.size})", fontWeight = FontWeight.SemiBold)
                    state.lookupOrders.forEach { order ->
                        Text("• ${order.displayId()} • ${order.status()} • ${order.restaurantName.orEmpty()}", color = MutedText)
                    }
                }
            }
        }
        item {
            PremiumCard {
                Text("OTA Packages (sirf purane WebView apps ke liye)", fontWeight = FontWeight.Bold)
                Text("Naye native apps HTML OTA use nahi karte — yeh list sirf legacy packages ki hai. Rollback ka matlab hai woh version deactivate karna.", color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton("Versions Refresh Karo") { viewModel.loadOtaVersions() }
            }
        }
        if (state.otaUpdates.isEmpty()) {
            item { EmptyText("Koi OTA version nahi mila.") }
        } else {
            items(state.otaUpdates, key = { (it.appId.orEmpty()) + (it.version.orEmpty()) }) { update ->
                PremiumCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${update.appId.orEmpty()} v${update.version.orEmpty()}", fontWeight = FontWeight.Bold)
                            Text("${update.status.orEmpty()} • ${update.publishedAt.orEmpty()}", color = MutedText)
                        }
                        SecondaryButton("Rollback") {
                            rollbackTarget = update.appId.orEmpty() to update.version
                        }
                    }
                }
            }
        }
        item {
            PremiumCard {
                Text("Danger Zone", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error)
                Text("Reset database se saara data saaf ho sakta hai. Production par backend ise band bhi kar sakta hai. Soch samajh kar dabao.", color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton("Reset Database…") { confirmReset = true }
            }
        }
        item { Spacer(Modifier.height(AppSpacing.lg)) }
    }

    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text("Pakka Reset Karna Hai?") },
            text = { Text("Yeh wapas nahi aayega. Saara orders/users data reset ho sakta hai.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmReset = false
                    viewModel.resetDatabase()
                }) { Text("Haan, Reset Karo") }
            },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text("Cancel") } }
        )
    }

    rollbackTarget?.let { (appId, version) ->
        AlertDialog(
            onDismissRequest = { rollbackTarget = null },
            title = { Text("OTA Rollback?") },
            text = { Text("$appId v${version ?: "(saare versions)"} deactivate ho jayega.") },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.rollbackOta(appId, version)
                    rollbackTarget = null
                }) { Text("Rollback Karo") }
            },
            dismissButton = { TextButton(onClick = { rollbackTarget = null }) { Text("Cancel") } }
        )
    }
}
