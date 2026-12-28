package com.indfooddev.customer.ui

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowForward
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Cake
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CurrencyRupee
import androidx.compose.material.icons.filled.DeliveryDining
import androidx.compose.material.icons.filled.DinnerDining
import androidx.compose.material.icons.filled.Eco
import androidx.compose.material.icons.filled.Fastfood
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.LocalCafe
import androidx.compose.material.icons.filled.LocalDrink
import androidx.compose.material.icons.filled.LocalPizza
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.LunchDining
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.RamenDining
import androidx.compose.material.icons.filled.RestaurantMenu
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SoupKitchen
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.ui.components.ClayIconBadge
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.LoadingBox
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.theme.AppShapes
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.ClayPalette
import com.indfooddev.core.ui.theme.InkNavy
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen

/**
 * Customer home — purane web app ki screen hazo-ba-hazo:
 * safed header (hamburger + INDfood + location pill + bell),
 * gol search pill (mic ke saath), category tiles, Flat ₹100 banner,
 * "Restaurants Near You" + filter chips, aur 2-column restaurant cards.
 * Sirf farq: emoji ki jagah vector icons (clay badges) hain, jaisa tumne kaha tha.
 */
@Composable
fun CustomerHomeScreenV2(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onOpenRestaurant: (String) -> Unit,
    onLocationClick: () -> Unit,
    onOffersClick: () -> Unit,
    onMenuClick: () -> Unit = onLocationClick
) {
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("All") }
    var chip by remember { mutableStateOf("all") }
    var showMoreCategories by remember { mutableStateOf(false) }
    val prefs = viewModel.deliveryPrefs
    val customerCoords = remember(prefs.coords) { prefs.coordsPair() }
    val locationLabel = when {
        prefs.address.isNotBlank() -> prefs.addressTag.ifBlank { prefs.address }
        prefs.coords.isNotBlank() -> prefs.addressTag.ifBlank { "My Location" }
        else -> "Select Location"
    }

    val fixedCategories = listOf("Pizza", "Biryani", "Burger", "Indian", "Dosa", "Drinks")
    val filtered = state.restaurants.filter { r ->
        val q = query.trim().lowercase()
        val haystack = (r.name.orEmpty() + " " + r.cuisine.orEmpty() + " " +
            r.menu.orEmpty().joinToString(" ") { it.name.orEmpty() }).lowercase()
        val matchesQuery = q.isEmpty() || haystack.contains(q)
        val matchesCategory = category == "All" || haystack.contains(category.lowercase())
        val dist = restaurantDistance(r, customerCoords)
        val matchesChip = when (chip) {
            "veg" -> r.isPureVeg == true ||
                (r.menu.orEmpty().isNotEmpty() && r.menu.orEmpty().all { it.isVeg != false })
            "fast" -> (r.deliveryTimeMins ?: Int.MAX_VALUE) <= 30 ||
                (dist != null && estimatedEta(dist) <= 30)
            "rating" -> (r.rating ?: 0.0) >= 4.0
            "budget" -> {
                val cost = r.avgCost ?: r.menu.orEmpty()
                    .mapNotNull { it.price }.averageOrNull()
                cost != null && cost in 100.0..300.0
            }
            else -> true
        }
        matchesQuery && matchesCategory && matchesChip
    }

    if (showMoreCategories) {
        AlertDialog(
            onDismissRequest = { showMoreCategories = false },
            title = { Text("More Categories") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(AppSpacing.xs)) {
                    listOf("Chinese", "Desserts", "Rolls", "Momo", "Cafe", "South Indian").forEach { extra ->
                        TextButton(onClick = {
                            category = extra
                            showMoreCategories = false
                        }) { Text(extra, fontWeight = FontWeight.Bold, color = BrandOrange) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showMoreCategories = false }) { Text("Band karo") }
            }
        )
    }

    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        contentPadding = PaddingValues(bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .background(Color.White)
    ) {
        // ---------- Safed header (purane app jaisa) ----------
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    // Narangi hamburger (3 lakirein)
                    Column(
                        modifier = Modifier
                            .clickable { onMenuClick() }
                            .padding(end = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        listOf(22.dp, 22.dp, 16.dp).forEach { w ->
                            Box(
                                Modifier
                                    .width(w)
                                    .height(3.dp)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(BrandOrange)
                            )
                        }
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Row {
                            Text("IND", color = BrandOrange, fontSize = 24.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp)
                            Text("food", color = BrandOrange, fontSize = 24.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp)
                        }
                        Text("Order • Enjoy • Smile", color = Color(0xFF475569), fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Row(
                        modifier = Modifier
                            .widthIn(max = 140.dp)
                            .clip(RoundedCornerShape(22.dp))
                            .background(Color.White)
                            .border(1.dp, Color(0xFFFFE4DC), RoundedCornerShape(22.dp))
                            .shadow(2.dp, RoundedCornerShape(22.dp))
                            .clickable { onLocationClick() }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Filled.LocationOn, null, tint = BrandOrange, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(4.dp))
                        Text(
                            locationLabel,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color(0xFF1E293B),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Icon(Icons.Filled.KeyboardArrowDown, null, tint = BrandOrange, modifier = Modifier.size(13.dp))
                    }
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(Color(0xFFFFF7F4))
                            .border(1.dp, Color(0xFFFFEBE4), CircleShape)
                            .clickable { onOffersClick() },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Filled.Notifications, "Offers", tint = InkNavy, modifier = Modifier.size(19.dp))
                        Box(
                            Modifier
                                .align(Alignment.TopEnd)
                                .padding(top = 6.dp, end = 7.dp)
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(Color(0xFFEF4444))
                                .border(1.5.dp, Color.White, CircleShape)
                        )
                    }
                }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(Color(0xFFF1F5F9))
                )
            }
        }

        // ---------- Gol search pill (mic ke saath) ----------
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 6.dp)
                    .fillMaxWidth()
                    .shadow(2.dp, RoundedCornerShape(999.dp))
                    .clip(RoundedCornerShape(999.dp))
                    .background(Color.White)
                    .border(1.5.dp, Color(0xFFF1F5F9), RoundedCornerShape(999.dp))
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Filled.Search, null, tint = MutedText, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                    textStyle = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Color(0xFF1E293B)),
                    decorationBox = { inner ->
                        if (query.isEmpty()) {
                            Text("Search for dishes, restaurants...", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Color(0xFF94A3B8))
                        }
                        inner()
                    }
                )
                if (query.isNotEmpty()) {
                    Icon(
                        Icons.Filled.Close, "Saaf karo", tint = Color(0xFF94A3B8),
                        modifier = Modifier
                            .size(18.dp)
                            .clickable { query = "" }
                    )
                    Spacer(Modifier.width(6.dp))
                }
                Icon(
                    Icons.Filled.Mic, "Voice search",
                    tint = InkNavy,
                    modifier = Modifier
                        .size(20.dp)
                        .clickable {
                            Toast.makeText(context, "Voice search jald aa raha hai", Toast.LENGTH_SHORT).show()
                        }
                )
            }
        }

        // ---------- Category tiles (64dp, gol kone 18) ----------
        item(span = { GridItemSpan(maxLineSpan) }) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(fixedCategories) { c ->
                    val selected = category == c
                    val clay = categoryClayColors(c)
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.clickable { category = if (selected) "All" else c }
                    ) {
                        ClayIconBadge(
                            containerColor = clay.container,
                            badgeSize = 64.dp,
                            modifier = Modifier.border(
                                if (selected) 2.dp else 1.dp,
                                if (selected) clay.tint else Color(0xFFFFEBE4),
                                AppShapes.clayIcon
                            )
                        ) {
                            Icon(categoryIcon(c), c, tint = clay.tint, modifier = Modifier.size(30.dp))
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(c, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF1E293B))
                    }
                }
                item {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.clickable { showMoreCategories = true }
                    ) {
                        ClayIconBadge(containerColor = Color(0xFFFFF7F4), badgeSize = 64.dp) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    MoreSquare(); MoreSquare()
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    MoreSquare(); MoreSquare()
                                }
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                        Text("More", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF1E293B))
                    }
                }
            }
        }

        // ---------- Flat ₹100 banner (purane app jaisa) ----------
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(
                modifier = Modifier
                    .padding(horizontal = 16.dp)
                    .fillMaxWidth()
                    .shadow(8.dp, RoundedCornerShape(22.dp))
                    .clip(RoundedCornerShape(22.dp))
                    .background(Brush.horizontalGradient(listOf(Color(0xFFFF6636), Color(0xFFFFA133))))
                    .clickable { viewModel.setPromo("FLAT100") }
                    .padding(start = 20.dp, end = 16.dp, top = 18.dp, bottom = 18.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "Delicious Food",
                        color = Color.White,
                        fontSize = 23.sp,
                        lineHeight = 26.sp,
                        fontWeight = FontWeight.ExtraBold,
                        fontStyle = FontStyle.Italic,
                        style = TextStyle(shadow = Shadow(Color.Black.copy(alpha = 0.12f), offset = androidx.compose.ui.geometry.Offset(0f, 2f), blurRadius = 4f))
                    )
                    Text(
                        "Delivered Fast!",
                        color = Color.White,
                        fontSize = 23.sp,
                        lineHeight = 26.sp,
                        fontWeight = FontWeight.ExtraBold,
                        fontStyle = FontStyle.Italic,
                        style = TextStyle(shadow = Shadow(Color.Black.copy(alpha = 0.12f), offset = androidx.compose.ui.geometry.Offset(0f, 2f), blurRadius = 4f))
                    )
                    Spacer(Modifier.height(6.dp))
                    Text("Order Now & Enjoy", color = Color(0xFFFFF3EE), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(12.dp))
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color.White)
                            .shadow(3.dp, RoundedCornerShape(999.dp))
                            .padding(horizontal = 18.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Order Now", color = InkNavy, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                        Spacer(Modifier.width(4.dp))
                        Icon(Icons.Filled.ArrowForward, null, tint = InkNavy, modifier = Modifier.size(14.dp))
                    }
                }
                Spacer(Modifier.width(8.dp))
                Box(contentAlignment = Alignment.TopEnd) {
                    AsyncImage(
                        model = "https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=300&q=80",
                        contentDescription = "Biryani",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(125.dp)
                            .shadow(8.dp, CircleShape)
                            .clip(CircleShape)
                            .border(3.dp, Color.White.copy(alpha = 0.7f), CircleShape)
                    )
                    Box(
                        modifier = Modifier
                            .size(58.dp)
                            .graphicsLayer(rotationZ = 6f)
                            .shadow(4.dp, CircleShape)
                            .clip(CircleShape)
                            .background(Color(0xFFFFDD00))
                            .border(2.5.dp, Color.White, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("Flat", fontSize = 8.5.sp, lineHeight = 9.sp, fontWeight = FontWeight.Bold, color = InkNavy)
                            Text("₹100", fontSize = 13.5.sp, lineHeight = 15.sp, fontWeight = FontWeight.Black, color = Color(0xFFB91C1C))
                            Text("OFF", fontSize = 8.5.sp, lineHeight = 9.sp, fontWeight = FontWeight.ExtraBold, color = InkNavy)
                        }
                    }
                }
            }
        }

        // ---------- Restaurants Near You + filter chips ----------
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Filled.LocationOn, null, tint = BrandOrange, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "Restaurants Near You",
                        fontSize = 18.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = Color(0xFF1E293B),
                        modifier = Modifier.weight(1f)
                    )
                    Row(
                        modifier = Modifier.clickable {
                            category = "All"
                            chip = "all"
                            query = ""
                        },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("View All", color = BrandOrange, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold)
                        Spacer(Modifier.width(2.dp))
                        Icon(Icons.Filled.ArrowForward, null, tint = BrandOrange, modifier = Modifier.size(14.dp))
                    }
                }
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    item {
                        OldFilterChip("All", Icons.Filled.FilterList, InkNavy, chip == "all") { chip = "all" }
                    }
                    item {
                        OldFilterChip("Pure Veg", Icons.Filled.Eco, SuccessGreen, chip == "veg") { chip = "veg" }
                    }
                    item {
                        OldFilterChip("Under 30 min", Icons.Filled.Schedule, BrandOrange, chip == "fast") { chip = "fast" }
                    }
                    item {
                        OldFilterChip("Rating 4.0+", Icons.Filled.Star, Color(0xFFF59E0B), chip == "rating") { chip = "rating" }
                    }
                    item {
                        OldFilterChip("₹100 - ₹300", Icons.Filled.CurrencyRupee, BrandOrange, chip == "budget") { chip = "budget" }
                    }
                }
            }
        }

        // ---------- 2-column restaurant cards ----------
        if (state.loadingRestaurants) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                LoadingBox("Restaurants load ho rahe hain… (server so raha ho to time lag sakta hai)")
            }
        } else if (filtered.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                    EmptyText("Koi restaurant nahi mila. Refresh karke dekho.")
                }
            }
        } else {
            items(filtered, key = { it.id.orEmpty() }) { r ->
                Box(modifier = Modifier.padding(start = 16.dp, end = 16.dp)) {
                    RestaurantGridCardExact(r, customerCoords) { r.id?.let(onOpenRestaurant) }
                }
            }
        }

        item(span = { GridItemSpan(maxLineSpan) }) {
            Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                SecondaryButton("Refresh restaurants", onClick = { viewModel.loadRestaurants() })
            }
        }
    }
}

@Composable
private fun MoreSquare() {
    Box(
        Modifier
            .size(11.dp)
            .clip(RoundedCornerShape(2.dp))
            .background(BrandOrange)
    )
}

@Composable
private fun OldFilterChip(
    label: String,
    icon: ImageVector,
    iconTint: Color,
    selected: Boolean,
    onClick: () -> Unit
) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(label, fontSize = 12.sp, fontWeight = FontWeight.Bold) },
        leadingIcon = {
            Icon(icon, null, tint = if (selected) Color.White else iconTint, modifier = Modifier.size(14.dp))
        },
        shape = RoundedCornerShape(999.dp),
        colors = FilterChipDefaults.filterChipColors(
            containerColor = Color.White,
            selectedContainerColor = BrandOrange,
            selectedLabelColor = Color.White,
            labelColor = Color(0xFF334155)
        ),
        border = FilterChipDefaults.filterChipBorder(
            enabled = true,
            selected = selected,
            borderColor = Color(0xFFE2E8F0),
            selectedBorderColor = BrandOrange
        )
    )
}

private fun restaurantDistance(r: RestaurantDto, coords: Pair<Double, Double>?): Double? {
    val lat = r.latitude
    val lng = r.longitude
    if (coords == null || lat == null || lng == null) return null
    return haversineKm(coords.first, coords.second, lat, lng)
}

private fun List<Double>.averageOrNull(): Double? =
    if (isEmpty()) null else average()

/** Purane renderRestCard jaisa card: upar rating badge, neeche pin+clock, cuisine pill, Free Delivery + Order Now. */
@Composable
private fun RestaurantGridCardExact(
    restaurant: RestaurantDto,
    customerCoords: Pair<Double, Double>?,
    onClick: () -> Unit
) {
    val dist = restaurantDistance(restaurant, customerCoords)
    val distText = dist?.let { "~${"%.1f".format(it)} km" } ?: "Distance N/A"
    val estMins = dist?.let { Math.round(15 + it * 3.5).toInt() } ?: 25
    val timeText = if (dist != null) "~$estMins-${estMins + 5} min" else "~25-35 min"
    val rating = restaurant.rating?.takeIf { it > 0 }
    val freeDelivery = restaurant.isFreeDelivery == true || restaurant.freeDelivery == true ||
        restaurant.freeDeliverySnake == true || restaurant.deliveryFee == 0.0 || (dist != null && dist <= 3.0)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() },
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(18.dp),
        elevation = CardDefaults.cardElevation(defaultElevation = 4.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFF1F5F9))
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(4f / 3f)
                    .background(Color(0xFFF8FAFC))
            ) {
                if (!restaurant.image.isNullOrBlank()) {
                    AsyncImage(
                        model = restaurant.image,
                        contentDescription = restaurant.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.matchParentSize()
                    )
                } else {
                    Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
                        Text(
                            restaurant.name?.take(1)?.uppercase() ?: "I",
                            style = MaterialTheme.typography.headlineLarge,
                            color = BrandOrange,
                            fontWeight = FontWeight.Black
                        )
                    }
                }
                // Oopar-daayein rating badge (purane card jaisa safed dabba)
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = Color.White.copy(alpha = 0.96f),
                    border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFE2E8F0)),
                    shadowElevation = 2.dp,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (rating != null) {
                            Icon(Icons.Filled.Star, null, tint = SuccessGreen, modifier = Modifier.size(12.dp))
                            Spacer(Modifier.width(2.dp))
                            Text("%.1f".format(rating), color = SuccessGreen, fontSize = 11.5.sp, fontWeight = FontWeight.ExtraBold)
                        } else {
                            Icon(Icons.Filled.AutoAwesome, null, tint = SuccessGreen, modifier = Modifier.size(12.dp))
                            Spacer(Modifier.width(2.dp))
                            Text("New", color = SuccessGreen, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold)
                        }
                    }
                }
            }
            Column(modifier = Modifier.padding(start = 10.dp, end = 8.dp, top = 10.dp)) {
                Text(
                    restaurant.name.orEmpty(),
                    fontSize = 14.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Color(0xFF1E293B),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Row(
                    modifier = Modifier.padding(top = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.LocationOn, null, tint = BrandOrange, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.width(3.dp))
                        Text(distText, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = MutedText)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Schedule, null, tint = BrandOrange, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.width(3.dp))
                        Text(timeText, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = MutedText)
                    }
                }
                Spacer(Modifier.height(5.dp))
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = Color(0xFFF8FAFC),
                    border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFF1F5F9))
                ) {
                    Text(
                        restaurant.cuisine?.ifBlank { null } ?: "North Indian • Fast Food",
                        color = MutedText,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                    )
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 8.dp, end = 8.dp, top = 6.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (freeDelivery) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0xFFFFF3EE))
                            .padding(horizontal = 7.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Filled.DeliveryDining, null, tint = BrandOrange, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.width(3.dp))
                        Text("Free Delivery", color = BrandOrange, fontSize = 9.5.sp, fontWeight = FontWeight.ExtraBold)
                    }
                } else {
                    Spacer(Modifier.weight(1f))
                }
                Spacer(Modifier.weight(1f))
                Row(
                    modifier = Modifier
                        .shadow(2.dp, RoundedCornerShape(999.dp))
                        .clip(RoundedCornerShape(999.dp))
                        .background(BrandOrange)
                        .clickable { onClick() }
                        .padding(horizontal = 11.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Order Now", color = Color.White, fontSize = 10.5.sp, fontWeight = FontWeight.ExtraBold)
                    Spacer(Modifier.width(3.dp))
                    Icon(Icons.Filled.ArrowForward, null, tint = Color.White, modifier = Modifier.size(12.dp))
                }
            }
        }
    }
}

/** Category ke liye claymorphism pastel joda (emoji bilkul nahi). */
private fun categoryClayColors(category: String) = when {
    category.contains("pizza", ignoreCase = true) -> ClayPalette.peach
    category.contains("biryani", ignoreCase = true) -> ClayPalette.rose
    category.contains("burger", ignoreCase = true) -> ClayPalette.amber
    category.contains("dosa", ignoreCase = true) -> ClayPalette.butter
    category.contains("chinese", ignoreCase = true) -> ClayPalette.mint
    category.contains("dessert", ignoreCase = true) -> ClayPalette.lavender
    category.contains("drink", ignoreCase = true) -> ClayPalette.sky
    category.contains("momo", ignoreCase = true) -> ClayPalette.rose
    category.contains("cafe", ignoreCase = true) || category.contains("coffee", ignoreCase = true) -> ClayPalette.butter
    else -> ClayPalette.cream
}

/** Category ke liye vector icon (emoji bilkul nahi). */
private fun categoryIcon(category: String) = when {
    category.equals("All", ignoreCase = true) -> Icons.Filled.RestaurantMenu
    category.contains("pizza", ignoreCase = true) -> Icons.Filled.LocalPizza
    category.contains("biryani", ignoreCase = true) -> Icons.Filled.RamenDining
    category.contains("burger", ignoreCase = true) -> Icons.Filled.Fastfood
    category.contains("dosa", ignoreCase = true) -> Icons.Filled.LunchDining
    category.contains("chinese", ignoreCase = true) -> Icons.Filled.RamenDining
    category.contains("dessert", ignoreCase = true) -> Icons.Filled.Cake
    category.contains("roll", ignoreCase = true) -> Icons.Filled.DinnerDining
    category.contains("drink", ignoreCase = true) -> Icons.Filled.LocalDrink
    category.contains("momo", ignoreCase = true) -> Icons.Filled.SoupKitchen
    category.contains("cafe", ignoreCase = true) || category.contains("coffee", ignoreCase = true) -> Icons.Filled.LocalCafe
    else -> Icons.Filled.DinnerDining
}
