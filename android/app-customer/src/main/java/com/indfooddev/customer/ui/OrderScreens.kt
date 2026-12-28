package com.indfooddev.customer.ui

import android.content.Intent
import android.net.Uri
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
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.indfooddev.core.network.fetchOsrmRoutePoints
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.asAssignedRider
import com.indfooddev.core.network.asTextOrNull
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import kotlinx.coroutines.delay

fun isTerminalOrder(order: OrderDto): Boolean = order.status() == "DELIVERED" || order.status() == "CANCELLED"

@Composable
fun OrdersScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onTrack: (String) -> Unit,
    onLoginClick: () -> Unit,
    onReordered: () -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    ScreenTitle("My Orders", "Live aur purane orders")
                }
                IconButton(onClick = { viewModel.loadOrders() }) { Icon(Icons.Filled.Refresh, "Refresh") }
            }
        }
        if (state.session == null && state.orders.isEmpty()) {
            item {
                PremiumCard {
                    Text("Abhi tak koi order nahi hai.", fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(AppSpacing.sm))
                    Text("Pehla order karoge to woh yahan dikhega — login ki zaroorat nahi, bas checkout par naam aur mobile number bharna hai.", color = MutedText)
                }
            }
            return@LazyColumn
        }
        if (state.loadingOrders) {
            item { LoadingBox("Orders load ho rahe hain…") }
        }
        val active = state.orders.filter { !isTerminalOrder(it) }
        val past = state.orders.filter { isTerminalOrder(it) }
        item { Text("Live Orders", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium) }
        if (active.isEmpty()) {
            item { EmptyText("Koi live order nahi hai.") }
        } else {
            items(active, key = { it.orderId.orEmpty() }) { order ->
                OrderCard(order, onTrack = { order.orderId?.let(onTrack) }, onReorder = null)
            }
        }
        item { Text("Past Orders", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium) }
        if (past.isEmpty()) {
            item { EmptyText("Abhi tak koi purana order nahi.") }
        } else {
            items(past, key = { it.orderId.orEmpty() }) { order ->
                OrderCard(
                    order,
                    onTrack = { order.orderId?.let(onTrack) },
                    onReorder = { viewModel.reorder(order) { onReordered() } }
                )
            }
        }
    }
}

@Composable
private fun OrderCard(order: OrderDto, onTrack: () -> Unit, onReorder: (() -> Unit)?) {
    PremiumCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(order.displayId(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            StatusChip(order.status())
        }
        Spacer(Modifier.height(AppSpacing.xs))
        Text(order.restaurantName.orEmpty(), color = MutedText)
        Text(
            order.items.orEmpty().joinToString(", ") { "${it.name.orEmpty()} × ${it.quantity ?: 1}" },
            style = MaterialTheme.typography.bodySmall,
            color = MutedText
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(formatRs(order.payable()), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Text(order.paymentMethod.orEmpty(), color = MutedText)
        }
        val otp = order.deliveryOtp?.asTextOrNull()
        if (otp != null && !isTerminalOrder(order)) {
            Text("Delivery OTP: $otp", color = BrandOrange, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(AppSpacing.sm))
        Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
            BoxButton("Track Live", Modifier.weight(1f), onTrack)
            if (onReorder != null) {
                SecondaryButton("Reorder", onClick = onReorder, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun BoxButton(label: String, modifier: Modifier, onClick: () -> Unit) {
    PrimaryButton(label, onClick = onClick, modifier = modifier)
}

fun friendlyStatus(status: String): String = when (status.uppercase()) {
    "PLACED", "PENDING_PAYMENT" -> "Order Placed!"
    "ACCEPTED", "PREPARING" -> "Kitchen Preparing"
    "READY_FOR_PICKUP", "RIDER_ASSIGNED", "ACCEPTED_BY_RIDER", "RIDER_ARRIVED", "AT_RESTAURANT", "HANDED_OVER" -> "Rider Restaurant Par"
    "ON_THE_WAY", "OUT_FOR_DELIVERY" -> "On the Way"
    "DELIVERED" -> "Delivered"
    "CANCELLED" -> "Cancelled"
    else -> status
}

fun stageFor(status: String): Int = when (status.uppercase()) {
    "DELIVERED" -> 3
    "ON_THE_WAY", "OUT_FOR_DELIVERY", "HANDED_OVER" -> 2
    "READY_FOR_PICKUP", "RIDER_ASSIGNED", "ACCEPTED_BY_RIDER", "RIDER_ARRIVED", "AT_RESTAURANT" -> 2
    "ACCEPTED", "PREPARING" -> 1
    else -> 0
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackingScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    orderId: String,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val order = state.trackingOrder?.takeIf { it.orderId == orderId }
        ?: viewModel.findCachedOrder(orderId)

    LaunchedEffect(orderId) {
        viewModel.loadTracking(orderId)
        while (true) {
            delay(10_000)
            viewModel.loadTracking(orderId)
            val current = viewModel.findCachedOrder(orderId) ?: viewModel.state.trackingOrder
            if (current != null && isTerminalOrder(current)) break
        }
    }

    fun openMaps(lat: Double?, lng: Double?, label: String) {
        val url = if (lat != null && lng != null) {
            "https://www.google.com/maps/search/?api=1&query=$lat,$lng"
        } else {
            "https://www.google.com/maps/search/?api=1&query=${Uri.encode(label)}"
        }
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Live Tracking") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Filled.ArrowBack, "Back") } }
            )
        }
    ) { padding ->
        if (order == null) {
            Column(Modifier.padding(padding)) { LoadingBox("Order load ho raha hai…") }
            return@Scaffold
        }
        val rider = order.assignedRider.asAssignedRider()
        val stage = stageFor(order.status())
        val stages = listOf("Placed", "Kitchen Preparing", "On the Way", "Delivered")
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(friendlyStatus(order.status()), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    StatusChip("LIVE")
                }
                Text("Order ${order.displayId()} • ${order.restaurantName.orEmpty()}", color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                // Timeline
                stages.forEachIndexed { index, label ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (index <= stage) "●" else "○",
                            color = if (index <= stage) SuccessGreen else MutedText
                        )
                        Spacer(Modifier.padding(AppSpacing.xs))
                        Text(
                            label,
                            color = if (index <= stage) MaterialTheme.colorScheme.onSurface else MutedText,
                            fontWeight = if (index == stage) FontWeight.Bold else FontWeight.Normal
                        )
                        if (index < stages.lastIndex) Text("   ┆", color = MutedText)
                    }
                }
            }
            item {
                // Purane Leaflet map jaisa asal OpenStreetMap (restaurant, rider, tumhara ghar)
                PremiumCard {
                    Text("Live Map", fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(AppSpacing.sm))
                    TrackingOsmMap(order = order)
                    Spacer(Modifier.height(AppSpacing.xs))
                    Text(
                        "Narangi = restaurant • Hara = rider • Gehra = tumhara address",
                        color = MutedText,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
            }
            item {
                PremiumCard {
                    Text("Secure Delivery OTP", fontWeight = FontWeight.Bold)
                    val otp = order.deliveryOtp?.asTextOrNull()
                    Text(otp ?: "—", style = MaterialTheme.typography.headlineMedium, color = BrandOrange, fontWeight = FontWeight.Bold)
                    Text("Yeh OTP rider ko tabhi dena jab khana tumhare paas ho.", color = MutedText)
                    val token = order.pickupCode?.asTextOrNull()
                        ?: order.displayId().takeLast(4)
                    Text("Restaurant Token: $token", color = MutedText)
                }
            }
            item {
                PremiumCard {
                    Text("Restaurant", fontWeight = FontWeight.Bold)
                    Text(order.restaurantName.orEmpty())
                    Text(order.restaurantAddress.orEmpty(), color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    SecondaryButton("Restaurant ko Maps mein dekho", onClick = {
                        openMaps(order.restaurantLat, order.restaurantLng, order.restaurantAddress.orEmpty())
                    })
                    if (!order.restaurantPhone.isNullOrBlank()) {
                        Spacer(Modifier.height(AppSpacing.sm))
                        SecondaryButton("Restaurant ko call karo", onClick = {
                            runCatching {
                                context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${order.restaurantPhone}")))
                            }
                        })
                    }
                }
            }
            item {
                PremiumCard {
                    Text("Tumhari delivery", fontWeight = FontWeight.Bold)
                    Text(order.deliveryAddress.orEmpty(), color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    SecondaryButton("Apne address ko Maps mein dekho", onClick = {
                        openMaps(order.customerLat, order.customerLng, order.deliveryAddress.orEmpty())
                    })
                    if (rider != null) {
                        Spacer(Modifier.height(AppSpacing.sm))
                        Text("Rider: ${rider.name.orEmpty()}", fontWeight = FontWeight.SemiBold)
                        if (!rider.phone.isNullOrBlank()) {
                            Spacer(Modifier.height(AppSpacing.sm))
                            PrimaryButton("Call Rider", onClick = {
                                runCatching {
                                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${rider.phone}")))
                                }
                            })
                        }
                        if (order.riderLat != null && order.riderLng != null) {
                            Text("Rider live location: ${order.riderLat}, ${order.riderLng}", color = MutedText)
                        }
                    } else {
                        Text("Rider abhi assign nahi hua — restaurant order accept karega to rider milega.", color = MutedText)
                    }
                }
            }
            item {
                PremiumCard {
                    Text("Payment", fontWeight = FontWeight.Bold)
                    Text("Method: ${order.paymentMethod.orEmpty()} • Status: ${order.paymentStatus.orEmpty()}")
                    Text("Total: ${formatRs(order.payable())}", fontWeight = FontWeight.Bold)
                    order.items.orEmpty().forEach { item ->
                        Text("• ${item.name.orEmpty()} × ${item.quantity ?: 1} — ${formatRs((item.price ?: 0.0) * (item.quantity ?: 1))}", color = MutedText)
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                    IconButton(onClick = onBack) { Icon(Icons.Filled.Call, null) }
                    Text("Madad chahiye to support@indfood.com par likho.", color = MutedText, modifier = Modifier.align(Alignment.CenterVertically))
                }
            }
        }
    }
}

/** Asal OpenStreetMap — purane Leaflet map ki jagah native map view. */
@Composable
private fun TrackingOsmMap(order: OrderDto) {
    val context = LocalContext.current
    val points = listOfNotNull(
        order.restaurantLat?.let { lat -> order.restaurantLng?.let { lng -> Triple(lat, lng, "restaurant") } },
        order.riderLat?.let { lat -> order.riderLng?.let { lng -> Triple(lat, lng, "rider") } },
        order.customerLat?.let { lat -> order.customerLng?.let { lng -> Triple(lat, lng, "customer") } }
    )
    val centerLat = points.firstOrNull()?.first ?: 28.6139
    val centerLng = points.firstOrNull()?.second ?: 77.2090

    // Purane app ki tarah: restaurant se customer tak asal sadak wala raasta (OSRM)
    var routePoints by remember(order.orderId) { mutableStateOf<List<Pair<Double, Double>>>(emptyList()) }
    LaunchedEffect(order.orderId, order.restaurantLat, order.customerLat) {
        val rLat = order.restaurantLat
        val rLng = order.restaurantLng
        val cLat = order.customerLat
        val cLng = order.customerLng
        if (rLat != null && rLng != null && cLat != null && cLng != null) {
            routePoints = fetchOsrmRoutePoints(rLat, rLng, cLat, cLng)
        }
    }

    androidx.compose.runtime.key(order.orderId, order.riderLat, order.riderLng, routePoints.size) {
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
                    points.forEach { (lat, lng, kind) ->
                        when (kind) {
                            "restaurant" -> marker(lat, lng, order.restaurantName.orEmpty(), android.graphics.Color.parseColor("#F36B45"))
                            "rider" -> marker(lat, lng, "Rider", android.graphics.Color.parseColor("#10B981"))
                            else -> marker(lat, lng, "Tumhara address", android.graphics.Color.parseColor("#0F172A"))
                        }
                    }
                    // Sadak wali line pehle (OSRM points), na mile to seedhi line
                    val linePoints = if (routePoints.size >= 2) {
                        routePoints.map { org.osmdroid.util.GeoPoint(it.first, it.second) }
                    } else {
                        points.map { org.osmdroid.util.GeoPoint(it.first, it.second) }
                    }
                    if (linePoints.size >= 2) {
                        val line = org.osmdroid.views.overlay.Polyline(this@apply).apply {
                            setPoints(linePoints)
                            color = android.graphics.Color.parseColor("#F36B45")
                            width = 6f
                        }
                        overlays.add(line)
                    }
                    invalidate()
                }
            },
            modifier = Modifier
                .fillMaxWidth()
                .height(220.dp)
        )
    }
}
