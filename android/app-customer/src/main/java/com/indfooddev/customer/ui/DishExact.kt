package com.indfooddev.customer.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.indfooddev.core.network.MenuItemDto
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen

/**
 * Purane menu jaisa dish card: safed card (18 gol kone), tasveer daahine
 * (95x90), baayein naam + tafseel + narangi keemat, neeche Add+/stepper.
 * Upar laal badge (Bestseller/Popular) aur tasveer par veg nishaan.
 */
@Composable
fun DishRowExact(
    dish: MenuItemDto,
    state: CustomerUiState,
    restaurant: RestaurantDto,
    onAdd: () -> Unit,
    onQtyChange: (itemId: String, delta: Int) -> Unit
) {
    val inCart = dish.id?.let { state.cart[it] }
    val closed = restaurant.isOpen == false
    val outOfStock = dish.isAvailable == false

    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(18.dp),
        elevation = CardDefaults.cardElevation(defaultElevation = 4.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFF1F5F9))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Tasveer wala dabba (daahine nahi, pehle aata hai purane card mein baayein)
            Box(
                modifier = Modifier
                    .size(width = 95.dp, height = 90.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFFF8FAFC))
            ) {
                if (!dish.image.isNullOrBlank()) {
                    AsyncImage(
                        model = dish.image,
                        contentDescription = dish.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.matchParentSize()
                    )
                } else {
                    Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
                        Text(
                            dish.name?.take(1)?.uppercase() ?: "D",
                            color = BrandOrange,
                            fontWeight = FontWeight.Black,
                            fontSize = 24.sp
                        )
                    }
                }
                val badgeText = when {
                    dish.isBestSeller == true -> "Bestseller"
                    dish.isPopular == true -> "Popular"
                    else -> null
                }
                if (badgeText != null) {
                    Row(
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(5.dp)
                            .shadow(2.dp, RoundedCornerShape(6.dp))
                            .clip(RoundedCornerShape(6.dp))
                            .background(if (dish.isBestSeller == true) Color(0xFFDC2626) else Color(0xFFEA580C))
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Filled.Star, null, tint = Color.White, modifier = Modifier.size(10.dp))
                        Spacer(Modifier.width(3.dp))
                        Text(badgeText, color = Color.White, fontSize = 9.5.sp, fontWeight = FontWeight.ExtraBold)
                    }
                }
                // Veg / Non-veg nishaan (tasveer ke neeche-daayein safed dabbe mein)
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(5.dp)
                        .shadow(1.dp, RoundedCornerShape(4.dp))
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color.White.copy(alpha = 0.92f))
                        .padding(2.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(14.dp)
                            .border(1.5.dp, if (dish.isVeg != false) SuccessGreen else Color(0xFFB91C1C), RoundedCornerShape(3.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Box(
                            Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(if (dish.isVeg != false) SuccessGreen else Color(0xFFB91C1C))
                        )
                    }
                }
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    dish.name.orEmpty().ifBlank { "Delicious Dish" },
                    fontSize = 15.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = Color(0xFF0F172A),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = 19.sp
                )
                if (!dish.description.isNullOrBlank()) {
                    Text(
                        dish.description.orEmpty(),
                        fontSize = 11.5.sp,
                        color = MutedText,
                        lineHeight = 15.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 3.dp)
                    )
                }
                Text(
                    formatRs(dish.price ?: 0.0),
                    fontSize = 17.5.sp,
                    fontWeight = FontWeight.Black,
                    color = BrandOrange,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }

            Column(horizontalAlignment = Alignment.End) {
                when {
                    closed -> Box(
                        modifier = Modifier
                            .width(78.dp)
                            .height(36.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(Color(0xFFF1F5F9)),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Closed", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF94A3B8))
                    }
                    outOfStock -> Box(
                        modifier = Modifier
                            .width(88.dp)
                            .height(36.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(Color(0xFFFEE2E2)),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Out of Stock", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFFDC2626))
                    }
                    inCart == null -> Row(
                        modifier = Modifier
                            .shadow(4.dp, RoundedCornerShape(20.dp))
                            .clip(RoundedCornerShape(20.dp))
                            .background(BrandOrange)
                            .clickable { onAdd() }
                            .padding(horizontal = 18.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Add +", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.ExtraBold)
                    }
                    else -> Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(20.dp))
                            .background(Color(0xFFFFF3F0))
                            .border(1.5.dp, BrandOrange, RoundedCornerShape(20.dp))
                            .padding(horizontal = 6.dp, vertical = 3.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        QtyCircleButton(onClick = { dish.id?.let { onQtyChange(it, -1) } }, isMinus = true)
                        Text(
                            "${inCart.qty}",
                            color = BrandOrange,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Black,
                            modifier = Modifier.width(20.dp),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center
                        )
                        QtyCircleButton(onClick = { dish.id?.let { onQtyChange(it, 1) } }, isMinus = false)
                    }
                }
            }
        }
    }
}

@Composable
private fun QtyCircleButton(onClick: () -> Unit, isMinus: Boolean) {
    Box(
        modifier = Modifier
            .size(26.dp)
            .clip(CircleShape)
            .background(BrandOrange)
            .clickable { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Icon(
            if (isMinus) Icons.Filled.Remove else Icons.Filled.Add,
            contentDescription = if (isMinus) "Kam karo" else "Badhao",
            tint = Color.White,
            modifier = Modifier.size(15.dp)
        )
    }
}
