package com.indfooddev.restaurant.ui

import android.Manifest
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.indfooddev.restaurant.R
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.network.AddMenuItemRequest
import com.indfooddev.core.network.MenuItemDto
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.asTextOrNull
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.components.rememberBase64ImagePicker
import com.indfooddev.core.ui.theme.AppShapes
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import kotlinx.coroutines.delay
import java.time.LocalDate

fun formatRs(amount: Double): String =
    if (amount % 1.0 == 0.0) "₹${amount.toLong()}" else "₹%.2f".format(amount)

private enum class RestTab { ORDERS, MENU, SETTINGS }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RestaurantShellScreen(viewModel: RestaurantViewModel, state: RestaurantUiState) {
    val context = LocalContext.current
    var tab by remember { mutableStateOf(RestTab.ORDERS) }
    val restaurant = state.restaurant

    // Purane web app ki tarah: har 15 sec orders refresh (socket ke baghair
    // bhi naya order popup aata rahe).
    LaunchedEffect(Unit) {
        viewModel.loadOrders()
        while (true) {
            delay(15_000)
            viewModel.loadOrders()
        }
    }

    // Naya order popup par awaz + vibration
    val popupOrder = state.orders.firstOrNull { it.orderId == state.newOrderPopupId }
    LaunchedEffect(state.newOrderPopupId) {
        if (state.newOrderPopupId != null) {
            runCatching {
                val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    (context.getSystemService(android.content.Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION") context.getSystemService(android.content.Context.VIBRATOR_SERVICE) as? Vibrator
                }
                vibrator?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 400, 200, 400, 200, 400), -1))
            }
            runCatching {
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                RingtoneManager.getRingtone(context, uri)?.play()
            }
        }
    }

    if (popupOrder != null) {
        AlertDialog(
            onDismissRequest = { viewModel.dismissNewOrderPopup() },
            title = { Text("Naya Order Aaya Hai!") },
            text = {
                Column {
                    Text("Order ${popupOrder.displayId()} • ${popupOrder.restaurantName.orEmpty()}", fontWeight = FontWeight.Bold)
                    Text("Customer: ${popupOrder.customerName.orEmpty()} (${popupOrder.customerPhone.orEmpty()})")
                    Text(popupOrder.deliveryAddress.orEmpty(), color = MutedText)
                    popupOrder.items.orEmpty().forEach { item ->
                        Text("• ${item.name.orEmpty()} × ${item.quantity ?: 1}")
                    }
                    Text("Total: ${formatRs(popupOrder.payable())} • ${popupOrder.paymentMethod.orEmpty()}", fontWeight = FontWeight.Bold)
                }
            },
            confirmButton = {
                TextButton(onClick = { popupOrder.orderId?.let { viewModel.acceptOrder(it) } }) { Text("Accept Karo") }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = { viewModel.dismissNewOrderPopup() }) { Text("Baad Mein") }
                    TextButton(onClick = { popupOrder.orderId?.let { viewModel.rejectOrder(it) } }) { Text("Reject") }
                }
            }
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(restaurant?.name ?: "INDfood Restaurant") },
                actions = {
                    // Purane app jaisa ONLINE/OFFLINE pill — tap karne par toggle.
                    val isOpen = restaurant?.isOpen != false
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(20.dp))
                            .background(if (isOpen) SuccessGreen else MutedText)
                            .clickable { viewModel.toggleOpen() }
                            .padding(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Text(
                            if (isOpen) "● ONLINE" else "● OFFLINE",
                            color = androidx.compose.ui.graphics.Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Black
                        )
                    }
                    IconButton(onClick = { viewModel.logout() }) { Icon(Icons.Filled.Logout, "Logout") }
                }
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == RestTab.ORDERS,
                    onClick = { tab = RestTab.ORDERS },
                    icon = { Icon(Icons.Filled.ShoppingBag, "Orders") },
                    label = { Text(stringResource(R.string.nav_orders)) }
                )
                NavigationBarItem(
                    selected = tab == RestTab.MENU,
                    onClick = { tab = RestTab.MENU },
                    icon = { Icon(Icons.Filled.MenuBook, "Menu") },
                    label = { Text(stringResource(R.string.nav_menu)) }
                )
                NavigationBarItem(
                    selected = tab == RestTab.SETTINGS,
                    onClick = { tab = RestTab.SETTINGS },
                    icon = { Icon(Icons.Filled.Settings, "Settings") },
                    label = { Text(stringResource(R.string.nav_settings)) }
                )
            }
        }
    ) { padding ->
        Box(Modifier.padding(padding)) {
            when (tab) {
                RestTab.ORDERS -> RestaurantOrdersTab(viewModel, state)
                RestTab.MENU -> RestaurantMenuTab(viewModel, state)
                RestTab.SETTINGS -> RestaurantSettingsTab(viewModel, state)
            }
        }
    }
}

@Composable
private fun RestaurantOrdersTab(viewModel: RestaurantViewModel, state: RestaurantUiState) {
    var handoverOrder by remember { mutableStateOf<OrderDto?>(null) }
    val today = LocalDate.now().toString()
    val completedToday = state.orders.count {
        it.status() == "DELIVERED" && (it.createdAt ?: "").startsWith(today)
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    ScreenTitle("Live Orders", "Customer ke orders yahan aate hain")
                }
                IconButton(onClick = { viewModel.loadOrders() }) { Icon(Icons.Filled.Refresh, "Refresh") }
            }
            ErrorText(state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = SuccessGreen)
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm), modifier = Modifier.fillMaxWidth()) {
                PremiumCard(modifier = Modifier.weight(1f)) {
                    Text("${state.activeOrders.size}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("Active Orders", color = MutedText)
                }
                PremiumCard(modifier = Modifier.weight(1f)) {
                    Text("$completedToday", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("Completed Today", color = MutedText)
                }
                PremiumCard(modifier = Modifier.weight(1f)) {
                    Text("${state.restaurant?.commissionPercent ?: 0.0}%", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("Commission", color = MutedText)
                }
            }
        }
        // Purane app jaisa naya-order banner (incoming-alert) jab PLACED order ho.
        val placedCount = state.activeOrders.count { it.status() == "PLACED" }
        if (placedCount > 0) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(BrandOrange)
                        .padding(AppSpacing.md)
                ) {
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                Icons.Filled.Notifications,
                                contentDescription = null,
                                tint = androidx.compose.ui.graphics.Color.White,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(Modifier.width(AppSpacing.sm))
                            Text(
                                "$placedCount Naya Order Aaya Hai!",
                                color = androidx.compose.ui.graphics.Color.White,
                                fontWeight = FontWeight.Black
                            )
                        }
                        Text(
                            "Order details niche check karein aur accept karein",
                            color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.92f),
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
            }
        }
        if (state.loadingOrders && state.orders.isEmpty()) {
            item { LoadingBox("Orders load ho rahe hain…") }
        } else if (state.activeOrders.isEmpty()) {
            item { EmptyText("Koi live order nahi hai. Naya order aate hi yahan dikhega aur awaz bajegi.") }
        } else {
            items(state.activeOrders, key = { it.orderId.orEmpty() }) { order ->
                RestaurantOrderCard(
                    order = order,
                    busy = state.actionBusy,
                    onAccept = { order.orderId?.let { viewModel.acceptOrder(it) } },
                    onReject = { order.orderId?.let { viewModel.rejectOrder(it) } },
                    onReady = { order.orderId?.let { viewModel.markReady(it) } },
                    onHandoverClick = { handoverOrder = order }
                )
            }
        }
        val past = state.orders.filter { it.status() == "DELIVERED" || it.status() == "CANCELLED" }
        if (past.isNotEmpty()) {
            item { Text("Completed / Cancelled", fontWeight = FontWeight.Bold) }
            items(past, key = { it.orderId.orEmpty() }) { order ->
                RestaurantOrderCard(order, busy = false, onAccept = {}, onReject = {}, onReady = {}, onHandoverClick = {})
            }
        }
    }

    handoverOrder?.let { order ->
        var code by remember(order.orderId) { mutableStateOf(order.pickupCode?.asTextOrNull().orEmpty()) }
        AlertDialog(
            onDismissRequest = { handoverOrder = null },
            title = { Text("Rider ko Handover Karo") },
            text = {
                Column {
                    Text("Order ${order.displayId()} ka pickup code daalo jo rider ko dikhaya tha. Code match hone par hi handover hoga.")
                    Spacer(Modifier.height(AppSpacing.sm))
                    AppTextField(code, { code = it }, "Pickup code")
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    order.orderId?.let { id -> viewModel.handover(id, code) }
                    handoverOrder = null
                }) { Text("Handover Confirm") }
            },
            dismissButton = { TextButton(onClick = { handoverOrder = null }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun RestaurantOrderCard(
    order: OrderDto,
    busy: Boolean,
    onAccept: () -> Unit,
    onReject: () -> Unit,
    onReady: () -> Unit,
    onHandoverClick: () -> Unit
) {
    PremiumCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            StatusChip(order.status())
        }
        Spacer(Modifier.height(AppSpacing.xs))
        Text("${order.customerName.orEmpty()} • ${order.customerPhone.orEmpty()}", color = MutedText)
        Text(order.deliveryAddress.orEmpty(), color = MutedText)
        order.items.orEmpty().forEach { item ->
            Text("• ${item.name.orEmpty()} × ${item.quantity ?: 1} — ${formatRs((item.price ?: 0.0) * (item.quantity ?: 1))}")
        }
        Row {
            Text("Total ${formatRs(order.payable())}", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Text(order.paymentMethod.orEmpty(), color = MutedText)
        }
        val earning = order.financials?.restaurantNetPayout ?: order.financials?.restaurantEarning
        if (earning != null) Text("Tumhari earning: ${formatRs(earning)}", color = SuccessGreen)
        val token = order.pickupCode?.asTextOrNull()
        if (!token.isNullOrBlank()) Text("Pickup Code: $token", color = BrandOrange, fontWeight = FontWeight.Bold)

        Spacer(Modifier.height(AppSpacing.sm))
        when (order.status()) {
            "PLACED" -> Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                Button(onClick = onAccept, enabled = !busy, modifier = Modifier.weight(1f)) { Text("Accept Karo") }
                SecondaryButton("Reject", onClick = onReject, modifier = Modifier.weight(1f), enabled = !busy)
            }
            "ACCEPTED", "PREPARING" -> PrimaryButton("Mark Ready (Khana Tayyar)", onClick = onReady, loading = busy)
            "READY_FOR_PICKUP", "RIDER_ASSIGNED", "ACCEPTED_BY_RIDER", "RIDER_ARRIVED", "AT_RESTAURANT" ->
                PrimaryButton("Rider ko Handover Karo", onClick = onHandoverClick, loading = busy)
            else -> Text("Status: ${order.status()}", color = MutedText)
        }
    }
}

@Composable
private fun RestaurantMenuTab(viewModel: RestaurantViewModel, state: RestaurantUiState) {
    var showAdd by remember { mutableStateOf(false) }
    val menu = state.restaurant?.menu.orEmpty()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) { ScreenTitle("Menu Items", "Jo dish ON hai wahi customer ko dikhegi") }
                IconButton(onClick = { viewModel.refreshRestaurant() }) { Icon(Icons.Filled.Refresh, "Refresh") }
            }
            ErrorText(state.error)
        }
        item {
            PrimaryButton("Add New Dish", onClick = { showAdd = true })
        }
        if (menu.isEmpty()) {
            item { EmptyText("Menu khaali hai — pehli dish add karo.") }
        } else {
            items(menu, key = { it.id.orEmpty() }) { item ->
                MenuRow(item) { checked ->
                    item.id?.let { viewModel.toggleMenuItem(it) }
                }
            }
        }
    }

    if (showAdd) {
        AddDishDialog(
            busy = state.actionBusy,
            onDismiss = { showAdd = false },
            onSubmit = { name, desc, price, category, isVeg, image ->
                val restaurantId = state.restaurant?.id
                if (restaurantId != null) {
                    viewModel.addMenuItem(
                        AddMenuItemRequest(restaurantId, name, desc, price, category, isVeg, image)
                    )
                }
                showAdd = false
            }
        )
    }
}

@Composable
private fun MenuRow(item: MenuItemDto, onToggle: (Boolean) -> Unit) {
    PremiumCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (!item.image.isNullOrBlank()) {
                AsyncImage(
                    model = item.image,
                    contentDescription = item.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(56.dp).clip(RoundedCornerShape(12.dp))
                )
                Spacer(Modifier.width(AppSpacing.sm))
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(item.name.orEmpty(), fontWeight = FontWeight.Bold)
                Text(item.category.orEmpty(), color = MutedText, style = MaterialTheme.typography.bodySmall)
                Text(formatRs(item.price ?: 0.0), fontWeight = FontWeight.SemiBold)
            }
            Switch(
                checked = item.isAvailable != false,
                onCheckedChange = onToggle
            )
        }
        Text(if (item.isAvailable != false) "IN STOCK — customer dekh sakta hai" else "OUT OF STOCK — customer ko nahi dikhega (order rukega)", color = MutedText)
    }
}

@Composable
private fun AddDishDialog(
    busy: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (name: String, desc: String, price: Double, category: String, isVeg: Boolean, image: String?) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var desc by remember { mutableStateOf("") }
    var price by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("Main Course") }
    var isVeg by remember { mutableStateOf(true) }
    var imageUrl by remember { mutableStateOf("") }
    var imageData by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }
    val imagePicker = rememberBase64ImagePicker { dataUrl ->
        if (dataUrl != null) imageData = dataUrl
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Nayi Dish Add Karo") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                AppTextField(name, { name = it }, "Dish name *")
                AppTextField(desc, { desc = it }, "Description", singleLine = false, minLines = 2)
                AppTextField(price, { price = it }, "Price (₹) *", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                AppTextField(category, { category = it }, "Category")
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Veg hai?", modifier = Modifier.weight(1f))
                    Switch(checked = isVeg, onCheckedChange = { isVeg = it })
                }
                AppTextField(imageUrl, { imageUrl = it }, "Photo URL (optional)")
                SecondaryButton(if (imageData.isBlank()) "Photo phone se chuno" else "Photo select ho gayi — badlo") { imagePicker() }
                ErrorText(localError)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val parsed = price.toDoubleOrNull()
                if (name.isBlank()) localError = "Dish name zaroori hai."
                else if (parsed == null || parsed <= 0) localError = "Sahi price daalo."
                else onSubmit(name.trim(), desc.trim(), parsed, category.ifBlank { "Main Course" }, isVeg, imageData.ifBlank { imageUrl.ifBlank { null } })
            }) { Text(if (busy) "Add ho raha hai…" else "Add Karo") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun RestaurantSettingsTab(viewModel: RestaurantViewModel, state: RestaurantUiState) {
    val context = LocalContext.current
    val restaurant = state.restaurant
    var address by remember(restaurant?.id) { mutableStateOf(restaurant?.address.orEmpty()) }
    var lat by remember(restaurant?.id) { mutableStateOf(restaurant?.latitude) }
    var lng by remember(restaurant?.id) { mutableStateOf(restaurant?.longitude) }
    var localError by remember { mutableStateOf<String?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.requestSingle(context) { fix ->
                if (fix != null) {
                    lat = fix.first
                    lng = fix.second
                } else localError = "GPS location nahi mili."
            }
        } else {
            localError = "Location permission nahi mili."
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Settings", "Shop profile aur location") }
        item { ErrorText(localError ?: state.error) }
        item {
            PremiumCard {
                Text(restaurant?.name.orEmpty(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                InfoRow("Owner", restaurant?.ownerName.orEmpty())
                InfoRow("Phone", restaurant?.phone.orEmpty())
                InfoRow("Email", restaurant?.ownerEmail.orEmpty())
                InfoRow("Address", restaurant?.address.orEmpty())
                InfoRow("City / Pincode", "${restaurant?.city.orEmpty()} ${restaurant?.pincode.orEmpty()}")
                InfoRow("FSSAI", restaurant?.fssaiNumber.orEmpty())
                InfoRow("Cuisine", restaurant?.cuisine.orEmpty())
                InfoRow("Commission", "${restaurant?.commissionPercent ?: 0.0}%")
                StatusChip(restaurant?.verificationStatus ?: "APPROVED")
            }
        }
        item {
            PremiumCard {
                Text("Shop Location", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.sm))
                AppTextField(address, { address = it }, "Shop address", singleLine = false, minLines = 2)
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton("GPS se current location lo") {
                    permissionLauncher.launch(
                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                    )
                }
                if (lat != null) Text("Location: $lat, $lng", color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                PrimaryButton(
                    "Location Save Karo",
                    loading = state.actionBusy,
                    onClick = {
                        if (lat != null && lng != null) {
                            viewModel.updateLocation(lat!!, lng!!, address.ifBlank { null })
                        } else {
                            localError = "Pehle GPS se location lo."
                        }
                    }
                )
            }
        }
        item {
            SecondaryButton("Logout") { viewModel.logout() }
            Spacer(Modifier.height(AppSpacing.sm))
            Text("INDfood Restaurant Native v2.0.0 (com.indfooddev.restaurant)", color = MutedText)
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
