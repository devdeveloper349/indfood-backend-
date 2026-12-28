package com.indfooddev.customer.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.EmptyText
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.MutedText

@Composable
fun OffersScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onGoCheckout: () -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item {
            ScreenTitle("Offers", "Live coupons — checkout par lagao")
            Spacer(Modifier.height(AppSpacing.sm))
            SecondaryButton("Refresh offers", onClick = { viewModel.loadPromos() })
        }
        if (state.promos.isEmpty()) {
            item { EmptyText("Abhi koi live offer nahi hai. Thodi der baad refresh karo.") }
        } else {
            items(state.promos, key = { it.code.orEmpty() }) { promo ->
                PremiumCard {
                    Text(promo.code.orEmpty(), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = BrandOrange)
                    Text(promo.title.orEmpty().ifBlank { "Special offer" }, fontWeight = FontWeight.SemiBold)
                    Text("${formatRs(promo.discount ?: 0.0)} off${if ((promo.minOrder ?: 0.0) > 0) " • Min order ${formatRs(promo.minOrder ?: 0.0)}" else ""}", color = MutedText)
                    if (!promo.description.isNullOrBlank()) Text(promo.description.orEmpty(), color = MutedText)
                    Spacer(Modifier.height(AppSpacing.sm))
                    PrimaryButton("Apply karo", onClick = {
                        viewModel.setPromo(promo.code.orEmpty())
                        if (state.cartCount > 0) onGoCheckout()
                    })
                }
            }
        }
    }
}

@Composable
fun ProfileScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onOrders: () -> Unit,
    onOffers: () -> Unit,
    onLoginClick: () -> Unit
) {
    val context = LocalContext.current
    val prefs = viewModel.deliveryPrefs
    var showEditAddress by remember { mutableStateOf(false) }
    val session = state.session

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(AppSpacing.md),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        item { ScreenTitle("Profile") }
        item {
            PremiumCard {
                Text(
                    (session?.name ?: prefs.name).ifBlank { "Guest" },
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(session?.phone ?: prefs.phone, color = MutedText)
                Text(session?.email ?: prefs.email, color = MutedText)
                Spacer(Modifier.height(AppSpacing.sm))
                if (session == null) {
                    Text("Guest mode — login ki zaroorat nahi hai. Order ke waqt jo naam/mobile daloge woh yahan save ho jayega.", color = MutedText)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.md)) {
                    Column {
                        Text("${state.orders.size}", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        Text("Orders", color = MutedText)
                    }
                    Column {
                        Text("${state.promos.size}", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        Text("Coupons", color = MutedText)
                    }
                    Column {
                        Text("₹0", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        Text("Wallet", color = MutedText)
                    }
                }
            }
        }
        item {
            PremiumCard {
                Text("Primary Delivery Location", fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(AppSpacing.xs))
                if (prefs.address.isBlank()) {
                    Text("Abhi koi address set nahi hai.", color = MutedText)
                } else {
                    Text("${prefs.addressTag}: ${prefs.address}", color = MutedText)
                    prefs.coordsPair()?.let { Text("GPS: ${it.first}, ${it.second}", color = MutedText) }
                }
                Spacer(Modifier.height(AppSpacing.sm))
                SecondaryButton(if (prefs.address.isBlank()) "Set location" else "Change location") {
                    showEditAddress = true
                }
            }
        }
        item {
            PremiumCard {
                ProfileRow("Order History") { onOrders() }
                ProfileRow("Coupons / Offers") { onOffers() }
                ProfileRow("Help & Support") {
                    runCatching {
                        context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:support@indfood.com")))
                    }
                }
                if (session != null) {
                    ProfileRow("Sign Out") { viewModel.logout() }
                }
            }
        }
        item {
            Text("INDfood Native v2.0.0 (package com.indfooddev.customer)", color = MutedText)
        }
    }

    if (showEditAddress) {
        EditAddressDialog(
            viewModel = viewModel,
            onDismiss = { showEditAddress = false }
        )
    }
}

@Composable
private fun ProfileRow(label: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() }
            .padding(vertical = AppSpacing.md),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, modifier = Modifier.weight(1f))
        Text("›", color = MutedText, style = MaterialTheme.typography.titleLarge)
    }
}

@Composable
private fun EditAddressDialog(viewModel: CustomerViewModel, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val prefs = viewModel.deliveryPrefs
    var name by remember { mutableStateOf(prefs.name) }
    var phone by remember { mutableStateOf(prefs.phone) }
    var address by remember { mutableStateOf(prefs.address) }
    var tag by remember { mutableStateOf(prefs.addressTag.ifBlank { "Home" }) }
    var lat by remember { mutableStateOf(prefs.coordsPair()?.first) }
    var lng by remember { mutableStateOf(prefs.coordsPair()?.second) }
    var gpsText by remember { mutableStateOf("") }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.requestSingle(context) { fix ->
                if (fix != null) {
                    lat = fix.first
                    lng = fix.second
                    gpsText = "GPS mil gaya: ${fix.first}, ${fix.second}"
                } else {
                    gpsText = "GPS location nahi mili."
                }
            }
        } else {
            gpsText = "Location permission nahi mili."
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Delivery location") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                AppTextField(name, { name = it }, "Name")
                AppTextField(phone, { phone = it }, "Mobile number", keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone)
                Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                    listOf("Home", "Work", "Other").forEach { t ->
                        androidx.compose.material3.FilterChip(
                            selected = tag == t,
                            onClick = { tag = t },
                            label = { Text(t) }
                        )
                    }
                }
                AppTextField(address, { address = it }, "Full address", singleLine = false, minLines = 2)
                SecondaryButton("GPS se location lo", onClick = {
                    permissionLauncher.launch(
                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                    )
                })
                if (gpsText.isNotBlank()) Text(gpsText, color = MutedText)
                if (lat != null) Text("Lat/Lng: $lat, $lng", color = MutedText)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                prefs.saveProfile(name, phone, null)
                prefs.saveAddress(address, lat, lng, tag)
                onDismiss()
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}
