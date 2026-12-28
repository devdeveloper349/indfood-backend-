package com.indfooddev.customer.ui

import android.Manifest
import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.indfooddev.core.network.asTextOrNull
import coil.compose.AsyncImage
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.network.CreateOrderResponse
import com.indfooddev.core.network.MenuItemDto
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.RazorpayOrderDto
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.theme.AppShapes
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.InkNavy
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import com.razorpay.Checkout
import com.razorpay.PaymentResultListener
import org.json.JSONObject
import kotlin.math.max

fun formatRs(amount: Double): String =
    if (amount % 1.0 == 0.0) "₹${amount.toLong()}" else "₹%.2f".format(amount)

fun estimatedDeliveryFee(distanceKm: Double?): Double {
    if (distanceKm == null) return 30.0
    return 30.0 + 12.5 * max(0.0, distanceKm - 2.0)
}

fun estimatedEta(distanceKm: Double?): Int = max(25, (15 + 3.5 * (distanceKm ?: 2.0)).toInt())

@Composable
private fun RestaurantImage(url: String?, name: String?, modifier: Modifier = Modifier) {
    if (!url.isNullOrBlank()) {
        AsyncImage(
            model = url,
            contentDescription = name,
            contentScale = ContentScale.Crop,
            modifier = modifier.clip(RoundedCornerShape(16.dp))
        )
    } else {
        Box(
            modifier = modifier
                .clip(RoundedCornerShape(16.dp))
                .background(BrandOrange.copy(alpha = 0.15f)),
            contentAlignment = Alignment.Center
        ) {
            Text(
                name?.take(1)?.uppercase() ?: "I",
                style = MaterialTheme.typography.headlineMedium,
                color = BrandOrange,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

@Composable
fun RestaurantCard(
    restaurant: RestaurantDto,
    customerCoords: Pair<Double, Double>?,
    onClick: () -> Unit
) {
    val restLat = restaurant.latitude
    val restLng = restaurant.longitude
    val dist = if (customerCoords != null && restLat != null && restLng != null) {
        haversineKm(customerCoords.first, customerCoords.second, restLat, restLng)
    } else null
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() },
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = AppShapes.card,
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
    ) {
        Row(modifier = Modifier.padding(AppSpacing.md)) {
            RestaurantImage(restaurant.image, restaurant.name, Modifier.size(84.dp))
            Spacer(Modifier.width(AppSpacing.md))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        restaurant.name.orEmpty(),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.weight(1f)
                    )
                    StatusChip(if (restaurant.isOpen == false) "CLOSED" else "OPEN")
                }
                Spacer(Modifier.height(AppSpacing.xs))
                Text(
                    listOfNotNull(restaurant.cuisine, restaurant.city).joinToString(" • "),
                    color = MutedText,
                    style = MaterialTheme.typography.bodySmall
                )
                Spacer(Modifier.height(AppSpacing.xs))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.Star, null, tint = BrandOrange, modifier = Modifier.size(16.dp))
                    Text(
                        " ${restaurant.rating ?: 4.5} (${restaurant.reviewsCount ?: restaurant.reviews ?: 0})",
                        style = MaterialTheme.typography.bodySmall
                    )
                    if (dist != null) {
                        Text("  •  ${"%.1f".format(dist)} km  •  ~${estimatedEta(dist)} min", style = MaterialTheme.typography.bodySmall, color = MutedText)
                    }
                }
                if (!restaurant.address.isNullOrBlank()) {
                    Text(restaurant.address.orEmpty(), style = MaterialTheme.typography.bodySmall, color = MutedText, maxLines = 2)
                }
            }
        }
    }
}

@Composable
fun CustomerSearchScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onOpenRestaurant: (String) -> Unit
) {
    var query by remember { mutableStateOf("") }
    val tags = listOf("Biryani", "Pizza", "Burger", "Dosa", "Paneer", "Indian")
    val results = if (query.isBlank()) state.restaurants else state.restaurants.filter { r ->
        val q = query.lowercase()
        r.name.orEmpty().lowercase().contains(q) ||
            r.cuisine.orEmpty().lowercase().contains(q) ||
            r.menu.orEmpty().any { it.name.orEmpty().lowercase().contains(q) }
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Search", "Dish ya restaurant dhundo") }
        item {
            OutlinedTextField(
                value = query, onValueChange = { query = it },
                placeholder = { Text("Biryani, pizza, dosa…") },
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                modifier = Modifier.fillMaxWidth(), shape = AppShapes.field, singleLine = true
            )
        }
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                items(tags) { t -> FilterChip(selected = query == t, onClick = { query = t }, label = { Text(t) }) }
            }
        }
        if (results.isEmpty()) {
            item { EmptyText("Kuch nahi mila — doosra naam try karo.") }
        } else {
            items(results, key = { it.id.orEmpty() }) { r ->
                RestaurantCard(r, null) { r.id?.let(onOpenRestaurant) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RestaurantMenuScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    restaurantId: String,
    onBack: () -> Unit,
    onCheckout: () -> Unit
) {
    val restaurant = state.selectedRestaurant
    LaunchedEffect(restaurantId) { viewModel.openRestaurant(restaurantId) }
    var category by remember { mutableStateOf("All") }

    if (state.pendingCartItem != null) {
        AlertDialog(
            onDismissRequest = { viewModel.dismissPendingCart() },
            title = { Text("Cart clear karein?") },
            text = { Text("Cart mein pehle se doosre restaurant ka khana hai. Usay hata kar naya item add karein?") },
            confirmButton = { TextButton(onClick = { viewModel.confirmReplaceCart() }) { Text("Haan, naya cart") } },
            dismissButton = { TextButton(onClick = { viewModel.dismissPendingCart() }) { Text("Nahi") } }
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(restaurant?.name ?: "Menu") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Filled.ArrowBack, "Back") } }
            )
        },
        bottomBar = {
            if (state.cartCount > 0) {
                Surface(shadowElevation = 8.dp) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(AppSpacing.md),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${state.cartCount} item${if (state.cartCount > 1) "s" else ""} • ${state.cartRestaurantName.orEmpty()}", fontWeight = FontWeight.Bold)
                            Text(formatRs(state.cartFoodTotal), color = MutedText)
                        }
                        Button(onClick = onCheckout) { Text("View Cart →") }
                    }
                }
            }
        }
    ) { padding ->
        if (state.loadingMenu || restaurant == null) {
            Box(Modifier.padding(padding)) { LoadingBox() }
        } else {
            val categories = listOf("All") + restaurant.menu.orEmpty().mapNotNull { it.category?.takeIf { c -> c.isNotBlank() } }.distinct()
            val dishes = restaurant.menu.orEmpty().filter { category == "All" || it.category == category }
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = padding,
                verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
            ) {
                item {
                    Column(modifier = Modifier.padding(horizontal = AppSpacing.md)) {
                        RestaurantImage(restaurant.image, restaurant.name, Modifier.fillMaxWidth().height(160.dp))
                        Spacer(Modifier.height(AppSpacing.sm))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            ScreenTitle(restaurant.name.orEmpty())
                            Spacer(Modifier.width(AppSpacing.sm))
                            StatusChip(if (restaurant.isOpen == false) "CLOSED" else "OPEN")
                        }
                        Text(
                            listOfNotNull(restaurant.cuisine, restaurant.address, restaurant.city).joinToString(" • "),
                            color = MutedText
                        )
                        Text("Rating ${restaurant.rating ?: 4.5} • Commission-free purana bill server se final hoga", color = MutedText)
                        ErrorText(state.error)
                    }
                }
                item {
                    LazyRow(
                        modifier = Modifier.padding(horizontal = AppSpacing.md),
                        horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)
                    ) {
                        items(categories) { c ->
                            FilterChip(selected = category == c, onClick = { category = c }, label = { Text(c) })
                        }
                    }
                }
                if (dishes.isEmpty()) {
                    item { Box(Modifier.padding(horizontal = AppSpacing.md)) { EmptyText("Is restaurant ka menu abhi khaali hai.") } }
                } else {
                    items(dishes, key = { it.id.orEmpty() }) { dish ->
                        Box(modifier = Modifier.padding(horizontal = AppSpacing.md)) {
                            DishRowExact(dish, state, restaurant, onAdd = { viewModel.addToCart(dish, restaurant) }) { itemId, delta ->
                                viewModel.changeQty(itemId, delta)
                            }
                        }
                    }
                }
                item { Spacer(Modifier.height(AppSpacing.md)) }
            }
        }
    }
}

@Composable
private fun DishRow(
    dish: MenuItemDto,
    state: CustomerUiState,
    restaurant: RestaurantDto,
    onAdd: () -> Unit,
    onQtyChange: (itemId: String, delta: Int) -> Unit
) {
    val inCart = dish.id?.let { state.cart[it] }
    val available = dish.isAvailable != false && restaurant.isOpen != false
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = AppShapes.card,
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
    ) {
        Row(modifier = Modifier.padding(AppSpacing.md)) {
            RestaurantImage(dish.image, dish.name, Modifier.size(76.dp))
            Spacer(Modifier.width(AppSpacing.md))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(14.dp)
                            .border(1.5.dp, if (dish.isVeg != false) SuccessGreen else Color(0xFFB91C1C), RoundedCornerShape(3.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Box(
                            Modifier.size(6.dp).background(
                                if (dish.isVeg != false) SuccessGreen else Color(0xFFB91C1C),
                                RoundedCornerShape(50)
                            )
                        )
                    }
                    Spacer(Modifier.width(AppSpacing.xs))
                    Text(dish.name.orEmpty(), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                }
                if (!dish.description.isNullOrBlank()) {
                    Text(dish.description.orEmpty(), color = MutedText, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                }
                if (dish.isBestSeller == true) Text("Bestseller", color = BrandOrange, style = MaterialTheme.typography.labelMedium)
                Spacer(Modifier.height(AppSpacing.xs))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(formatRs(dish.price ?: 0.0), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    if (inCart != null) {
                        QuantityStepper(
                            qty = inCart.qty,
                            onMinus = { dish.id?.let { onQtyChange(it, -1) } },
                            onPlus = { dish.id?.let { onQtyChange(it, 1) } }
                        )
                    } else if (!available) {
                        Text(if (restaurant.isOpen == false) "Closed" else "Out of Stock", color = MutedText)
                    } else {
                        Button(onClick = onAdd) {
                            Icon(Icons.Filled.Add, null, Modifier.size(16.dp))
                            Text(" ADD")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QuantityStepper(qty: Int, onMinus: () -> Unit, onPlus: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onMinus) { Icon(Icons.Filled.Remove, "Kam karo") }
        Text("$qty", fontWeight = FontWeight.Bold)
        IconButton(onClick = onPlus) { Icon(Icons.Filled.Add, "Badhao") }
    }
}

fun launchRazorpay(
    activity: Activity,
    razorpayOrder: RazorpayOrderDto,
    customerName: String,
    customerPhone: String,
    onSuccess: (paymentId: String, signature: String) -> Unit,
    onDismiss: () -> Unit
) {
    try {
        val checkout = Checkout()
        razorpayOrder.key?.takeIf { it.isNotBlank() }?.let { checkout.setKeyID(it) }
        val options = JSONObject()
        options.put("name", "INDfood")
        options.put("description", "Food order")
        options.put("currency", razorpayOrder.currency ?: "INR")
        options.put("amount", razorpayOrder.amount?.toInt() ?: 0)
        razorpayOrder.id?.let { options.put("order_id", it) }
        val prefill = JSONObject()
        prefill.put("name", customerName)
        prefill.put("contact", customerPhone)
        options.put("prefill", prefill)
        val theme = JSONObject()
        theme.put("color", "#F36B45")
        options.put("theme", theme)
        // SDK 1.6.34: result host Activity (MainActivity) ko milta hai —
        // yahan sirf bridge par pending callback register karte hain.
        com.indfooddev.customer.data.RazorpayBridge.onSuccess = onSuccess
        com.indfooddev.customer.data.RazorpayBridge.onDismiss = onDismiss
        checkout.open(activity, options)
    } catch (e: Exception) {
        onDismiss()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CheckoutScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onBack: () -> Unit,
    onSuccess: () -> Unit,
    onLoginRequired: () -> Unit
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val prefs = viewModel.deliveryPrefs
    var name by remember { mutableStateOf(prefs.name.ifBlank { state.session?.name.orEmpty() }) }
    var phone by remember { mutableStateOf(prefs.phone.ifBlank { state.session?.phone.orEmpty() }) }
    var address by remember { mutableStateOf(prefs.address) }
    var tag by remember { mutableStateOf(prefs.addressTag.ifBlank { "Home" }) }
    var lat by remember { mutableStateOf(prefs.coordsPair()?.first) }
    var lng by remember { mutableStateOf(prefs.coordsPair()?.second) }
    var payment by remember { mutableStateOf("COD") }
    var promoInput by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.requestSingle(context) { fix ->
                if (fix != null) {
                    lat = fix.first
                    lng = fix.second
                    localError = null
                } else {
                    localError = "GPS location nahi mili. Address manually likho ya location ON karo."
                }
            }
        } else {
            localError = "Location permission chahiye GPS ke liye — warna address manually likh sakte ho."
        }
    }

    val restaurant = state.selectedRestaurant
    val distanceKm = if (lat != null && lng != null && restaurant?.latitude != null && restaurant.longitude != null) {
        haversineKm(lat!!, lng!!, restaurant.latitude!!, restaurant.longitude!!)
    } else null
    val foodTotal = state.cartFoodTotal
    val fee = estimatedDeliveryFee(distanceKm)
    val grand = max(0.0, foodTotal - state.promoDiscount) + fee

    Scaffold(
        topBar = {
            // Purane checkout jaisa safed header: upar-daayein narangi leher,
            // gol back button, Checkout title aur INDfood wordmark.
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.White)
            ) {
                androidx.compose.foundation.Canvas(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .width(180.dp)
                        .height(55.dp)
                ) {
                    val path = androidx.compose.ui.graphics.Path().apply {
                        moveTo(0f, 0f)
                        quadraticBezierTo(size.width * 0.36f, size.height * 1.55f, size.width * 0.72f, size.height * 0.36f)
                        quadraticBezierTo(size.width * 0.88f, -size.height * 0.18f, size.width, size.height * 0.55f)
                        lineTo(size.width, 0f)
                        close()
                    }
                    drawPath(
                        path = path,
                        brush = Brush.horizontalGradient(listOf(Color(0xFFFF8A65), BrandOrange))
                    )
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .shadow(2.dp, CircleShape)
                            .clip(CircleShape)
                            .background(Color.White)
                            .clickable { onBack() },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Filled.ArrowBack, "Back", tint = InkNavy, modifier = Modifier.size(20.dp))
                    }
                    Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
                        Text("Checkout", fontSize = 20.sp, fontWeight = FontWeight.Black, color = InkNavy, letterSpacing = (-0.3).sp)
                        Text("Review your order & choose payment", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = MutedText, modifier = Modifier.padding(top = 2.dp))
                    }
                    Row {
                        Text("IND", color = BrandOrange, fontSize = 22.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp)
                        Text("food", color = BrandOrange, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, fontStyle = FontStyle.Italic, letterSpacing = (-0.5).sp)
                    }
                }
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(Color(0xFFF1F5F9))
                )
            }
        },
        bottomBar = {
            Surface(shadowElevation = 8.dp) {
                Column(Modifier.padding(AppSpacing.md)) {
                    ErrorText(localError ?: state.error)
                    PrimaryButton(
                        text = "Place Order • ${formatRs(grand)}",
                        shape = RoundedCornerShape(14.dp),
                        onClick = {
                            // Login hata diya gaya hai — guest order naam/phone se jata hai.
                            val cleanPhone = phone.filter { it.isDigit() }.takeLast(10)
                            if (cleanPhone.length < 10) {
                                localError = "Sahi 10-digit mobile number daalo."
                                return@PrimaryButton
                            }
                            val finalAddress = address.ifBlank {
                                if (lat != null) "Deliver to My Current Location" else ""
                            }
                            if (finalAddress.isBlank()) {
                                localError = "Delivery address likho ya GPS se location lo."
                                return@PrimaryButton
                            }
                            prefs.saveProfile(name, cleanPhone, state.session?.email)
                            prefs.saveAddress(finalAddress, lat, lng, tag)
                            viewModel.placeOrder(
                                name = name, phone = cleanPhone, address = finalAddress,
                                lat = lat, lng = lng, distanceKm = distanceKm,
                                paymentUi = payment,
                                onOnline = { resp: CreateOrderResponse ->
                                    val backendOrderId = resp.order?.orderId
                                    val rzp = resp.razorpayOrder
                                    if (backendOrderId != null && rzp != null && activity != null) {
                                        launchRazorpay(
                                            activity = activity,
                                            razorpayOrder = rzp,
                                            customerName = name.ifBlank { "Customer" },
                                            customerPhone = cleanPhone,
                                            onSuccess = { pid, sig ->
                                                viewModel.verifyPayment(backendOrderId, rzp.id.orEmpty(), pid, sig) { verified ->
                                                    if (verified != null) onSuccess()
                                                }
                                            },
                                            onDismiss = { viewModel.cancelUnpaid(backendOrderId) }
                                        )
                                    } else {
                                        localError = "Online payment shuru nahi ho paya — COD try karo."
                                    }
                                },
                                onCod = { onSuccess() }
                            )
                        },
                        loading = state.placingOrder
                    )
                }
            }
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(AppSpacing.md),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            item { ScreenTitle("Delivery details", state.cartRestaurantName.orEmpty()) }
            item {
                PremiumCard {
                    // Purane checkout jaisa address card header: gol pin dabba + Change
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(28.dp)
                                .clip(CircleShape)
                                .background(Color(0xFFFFF0EB)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Filled.LocationOn, null, tint = BrandOrange, modifier = Modifier.size(18.dp))
                        }
                        Spacer(Modifier.width(8.dp))
                        Text("Delivery Address", fontSize = 15.sp, fontWeight = FontWeight.ExtraBold, color = InkNavy, modifier = Modifier.weight(1f))
                        Row(
                            modifier = Modifier.clickable {
                                permissionLauncher.launch(
                                    arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                                )
                            },
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Change", color = BrandOrange, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
                            Icon(Icons.Filled.ChevronRight, null, tint = BrandOrange, modifier = Modifier.size(14.dp))
                        }
                    }
                    Spacer(Modifier.height(AppSpacing.sm))
                    AppTextField(name, { name = it }, "Your name")
                    Spacer(Modifier.height(AppSpacing.sm))
                    AppTextField(phone, { phone = it }, "Mobile number", keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone)
                    Spacer(Modifier.height(AppSpacing.sm))
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        listOf("Home", "Work", "Other").forEach { t ->
                            FilterChip(selected = tag == t, onClick = { tag = t }, label = { Text(t) })
                        }
                    }
                    Spacer(Modifier.height(AppSpacing.sm))
                    AppTextField(address, { address = it }, "Full delivery address", singleLine = false, minLines = 2)
                    Spacer(Modifier.height(AppSpacing.sm))
                    SecondaryButton(
                        "GPS se meri location lo",
                        onClick = {
                            permissionLauncher.launch(
                                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                            )
                        }
                    )
                    if (lat != null) {
                        Text("GPS: ${"%.5f".format(lat)}, ${"%.5f".format(lng)}", color = MutedText)
                    }
                    if (distanceKm != null) {
                        Text("Restaurant se doori: ${"%.1f".format(distanceKm)} km • ETA ~${estimatedEta(distanceKm)} min", color = MutedText)
                    }
                }
            }
            item {
                PremiumCard {
                    Text("Your Order", fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(AppSpacing.sm))
                    if (state.cart.isEmpty()) {
                        EmptyText("Cart khaali hai.")
                    } else {
                        state.cart.values.forEach { cartItem ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("${cartItem.item.name.orEmpty()} × ${cartItem.qty}", modifier = Modifier.weight(1f))
                                Text(formatRs((cartItem.item.price ?: 0.0) * cartItem.qty))
                            }
                        }
                    }
                    Spacer(Modifier.height(AppSpacing.md))
                    Text("Coupon lagao", fontWeight = FontWeight.Bold)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(modifier = Modifier.weight(1f)) {
                            AppTextField(promoInput, { promoInput = it }, "Coupon code")
                        }
                        Spacer(Modifier.width(AppSpacing.sm))
                        Button(onClick = { viewModel.applyPromo(promoInput, phone, state.session?.email.orEmpty()) }) { Text("Apply") }
                    }
                    if (state.promoCode != null) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${state.promoCode} laga hai — ${formatRs(state.promoDiscount)} off", color = SuccessGreen, modifier = Modifier.weight(1f))
                            TextButton(onClick = { viewModel.removePromo() }) { Text("Remove") }
                        }
                    }
                    if (state.promos.isNotEmpty()) {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                            items(state.promos) { promo ->
                                FilterChip(
                                    selected = state.promoCode == promo.code,
                                    onClick = {
                                        promoInput = promo.code.orEmpty()
                                        viewModel.applyPromo(promo.code.orEmpty(), phone, state.session?.email.orEmpty())
                                    },
                                    label = { Text("${promo.code} • ${formatRs(promo.discount ?: 0.0)} off") }
                                )
                            }
                        }
                    }
                }
            }
            item {
                PremiumCard {
                    Text("Bill (estimated — final bill server se milega)", fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(AppSpacing.sm))
                    // Purane bill-card jaisa halka slate dabba
                    Surface(shape = RoundedCornerShape(12.dp), color = Color(0xFFF8FAFC)) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            BillRow("Item Total", formatRs(foodTotal))
                            BillRow("Delivery Fee", formatRs(fee))
                            if (state.promoDiscount > 0) BillRow("Coupon Discount", "- ${formatRs(state.promoDiscount)}", valueColor = SuccessGreen)
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 8.dp)
                                    .height(1.dp)
                                    .background(Color(0xFFE2E8F0))
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Grand Total", fontSize = 15.sp, fontWeight = FontWeight.ExtraBold, color = InkNavy, modifier = Modifier.weight(1f))
                                Text(formatRs(grand), fontSize = 22.sp, fontWeight = FontWeight.Black, color = BrandOrange)
                            }
                        }
                    }
                }
            }
            item {
                PremiumCard {
                    Text("Payment method", fontWeight = FontWeight.Bold)
                    PaymentRow("COD — Cash on Delivery", payment == "COD") { payment = "COD" }
                    PaymentRow("UPI — Online pay karo", payment == "UPI") { payment = "UPI" }
                    PaymentRow("Card — Online pay karo", payment == "CARD") { payment = "CARD" }
                    Text("UPI/Card = ONLINE payment (Razorpay). Paise pehle katte hain, phir order restaurant ko jata hai.", color = MutedText)
                }
            }
            item { Spacer(Modifier.height(AppSpacing.lg)) }
        }
    }
}

@Composable
private fun BillRow(label: String, value: String, valueColor: Color = InkNavy) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, modifier = Modifier.weight(1f), color = Color(0xFF64748B), fontSize = 13.sp)
        Text(value, fontSize = 14.sp, fontWeight = FontWeight.ExtraBold, color = valueColor)
    }
}

@Composable
private fun PaymentRow(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() }
            .padding(vertical = AppSpacing.sm),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RadioButton(selected = selected, onClick = onClick)
        Text(label)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrderSuccessScreen(order: OrderDto, onTrack: () -> Unit, onHome: () -> Unit) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            Spacer(Modifier.height(AppSpacing.xl))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = SuccessGreen, modifier = Modifier.size(34.dp))
                Spacer(Modifier.width(AppSpacing.sm))
                Text("Order place ho gaya!", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.height(AppSpacing.sm))
            Text("Order ID: ${order.displayId()}", fontWeight = FontWeight.Bold)
            Text("Restaurant: ${order.restaurantName.orEmpty()}", color = MutedText)
            Text("Payment: ${if (order.paymentMethod == "ONLINE") "Online (Paid/Pending verify)" else "Cash on Delivery"}", color = MutedText)
            val otp = order.deliveryOtp?.asTextOrNull()
            if (!otp.isNullOrBlank()) {
                Spacer(Modifier.height(AppSpacing.sm))
                Text("Delivery OTP rider ko dena: $otp", fontWeight = FontWeight.Bold, color = BrandOrange)
            }
        }
        item {
            PremiumCard {
                Text("Order summary", fontWeight = FontWeight.Bold)
                order.items.orEmpty().forEach { item ->
                    BillRow("${item.name.orEmpty()} × ${item.quantity ?: 1}", formatRs((item.price ?: 0.0) * (item.quantity ?: 1)))
                }
                BillRow("Total (server bill)", formatRs(order.payable()))
                Text("Address: ${order.deliveryAddress.orEmpty()}", color = MutedText)
            }
        }
        item { PrimaryButton("Track Order →", onClick = onTrack) }
        item { SecondaryButton("Go to Home", onClick = onHome) }
    }
}
