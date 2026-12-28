package com.indfooddev.restaurant.ui

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.network.RegisterRestaurantRequest
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.BrandHeader
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.components.rememberBase64ImagePicker
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.MutedText

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun RestaurantOnboardingScreen(
    viewModel: RestaurantViewModel,
    state: RestaurantUiState,
    existing: RestaurantDto? = null,
    onDoneResubmit: (() -> Unit)? = null
) {
    val context = LocalContext.current
    var name by remember { mutableStateOf(existing?.name.orEmpty()) }
    var ownerName by remember { mutableStateOf(existing?.ownerName ?: state.session?.name.orEmpty()) }
    var phone by remember { mutableStateOf(existing?.phone ?: state.session?.phone.orEmpty()) }
    var ownerEmail by remember { mutableStateOf(existing?.ownerEmail ?: state.session?.email.orEmpty()) }
    var fssaiNumber by remember { mutableStateOf(existing?.fssaiNumber.orEmpty()) }
    var fssaiDoc by remember { mutableStateOf("") }
    var address by remember { mutableStateOf(existing?.address.orEmpty()) }
    var city by remember { mutableStateOf(existing?.city.orEmpty()) }
    var pincode by remember { mutableStateOf(existing?.pincode.orEmpty()) }
    var cuisine by remember { mutableStateOf(existing?.cuisine.orEmpty()) }
    var lat by remember { mutableStateOf(existing?.latitude) }
    var lng by remember { mutableStateOf(existing?.longitude) }
    var localError by remember { mutableStateOf<String?>(null) }

    val imagePicker = rememberBase64ImagePicker { dataUrl ->
        if (dataUrl != null) fssaiDoc = dataUrl
    }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.requestSingle(context) { fix ->
                if (fix != null) {
                    lat = fix.first
                    lng = fix.second
                } else {
                    localError = "GPS location nahi mili."
                }
            }
        } else {
            localError = "Location permission nahi mili — lat/lng khaali rahega, baad mein settings se set kar sakte ho."
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
    ) {
        BrandHeader(
            title = if (existing == null) "Restaurant register karo" else "Restaurant edit karo",
            subtitle = "INDfood Restaurant Partner — onboarding"
        )
        Column(
            modifier = Modifier.padding(AppSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            ErrorText(localError ?: state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = MutedText)

            AppTextField(name, { name = it }, "Restaurant name *")
            AppTextField(ownerName, { ownerName = it }, "Owner name")
            AppTextField(phone, { phone = it }, "Mobile number (10 digit) *", keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone)
            AppTextField(ownerEmail, { ownerEmail = it }, "Owner email", keyboardType = androidx.compose.ui.text.input.KeyboardType.Email)
            AppTextField(fssaiNumber, { fssaiNumber = it }, "FSSAI number (14 digit)", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
            SecondaryButton(if (fssaiDoc.isBlank()) "FSSAI photo select karo" else "FSSAI photo select ho gayi — badlo") {
                imagePicker()
            }
            AppTextField(address, { address = it }, "Full address *", singleLine = false, minLines = 2)
            AppTextField(city, { city = it }, "City")
            AppTextField(pincode, { pincode = it }, "Pincode", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)

            Text("Cuisine type", fontWeight = FontWeight.Bold)
            androidx.compose.foundation.layout.FlowRow(
                horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm),
                verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
            ) {
                listOf("North Indian", "South Indian", "Chinese", "Pizza", "Biryani", "Fast Food", "Momo", "Desserts", "Cafe").forEach { c ->
                    FilterChip(selected = cuisine == c, onClick = { cuisine = c }, label = { Text(c) })
                }
            }

            SecondaryButton("GPS se shop location lo") {
                permissionLauncher.launch(
                    arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                )
            }
            if (lat != null) Text("Location: $lat, $lng", color = MutedText)

            PrimaryButton(
                text = if (existing == null) "REGISTER RESTAURANT" else "RESUBMIT APPLICATION",
                loading = state.actionBusy,
                onClick = {
                    val cleanPhone = phone.filter { it.isDigit() }.takeLast(10)
                    when {
                        name.isBlank() -> localError = "Restaurant name zaroori hai."
                        cleanPhone.length < 10 -> localError = "Sahi 10-digit mobile number daalo."
                        address.isBlank() -> localError = "Address zaroori hai."
                        fssaiNumber.isNotBlank() && fssaiNumber.filter { it.isDigit() }.length != 14 ->
                            localError = "FSSAI number 14 digit ka hona chahiye (ya khaali chhodo)."
                        else -> {
                            localError = null
                            viewModel.registerRestaurant(
                                RegisterRestaurantRequest(
                                    name = name.trim(),
                                    ownerName = ownerName.trim().ifBlank { null },
                                    phone = cleanPhone,
                                    ownerEmail = ownerEmail.trim().ifBlank { null },
                                    fssaiNumber = fssaiNumber.filter { it.isDigit() }.ifBlank { null },
                                    fssaiDoc = fssaiDoc.ifBlank { null },
                                    address = address.trim(),
                                    city = city.trim().ifBlank { null },
                                    pincode = pincode.filter { it.isDigit() }.ifBlank { null },
                                    cuisine = cuisine.ifBlank { null },
                                    latitude = lat,
                                    longitude = lng
                                )
                            )
                            onDoneResubmit?.invoke()
                        }
                    }
                }
            )
            Spacer(Modifier.height(AppSpacing.md))
            Text("Submit ke baad admin verification karega. Tab tak restaurant \"Under Review\" rahega.", color = MutedText)
        }
    }
}

@Composable
fun RestaurantVerificationScreen(
    viewModel: RestaurantViewModel,
    state: RestaurantUiState
) {
    val restaurant = state.restaurant
    var showEdit by remember { mutableStateOf(false) }

    if (showEdit && restaurant != null) {
        RestaurantOnboardingScreen(
            viewModel = viewModel,
            state = state,
            existing = restaurant,
            onDoneResubmit = { showEdit = false }
        )
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(AppSpacing.lg),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        ErrorText(state.error)
        if (!state.info.isNullOrBlank()) Text(state.info, color = MutedText)
        if (restaurant == null) {
            Text("Restaurant detail nahi mili.", fontWeight = FontWeight.Bold)
            PrimaryButton("Refresh", onClick = { viewModel.resolveRestaurant() })
            return@Column
        }
        val rejected = restaurant.verificationStatus?.uppercase() == "REJECTED"
        Text(
            if (rejected) "Application Reject Ho Gayi" else "Verification Chal Rahi Hai",
            style = androidx.compose.material3.MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold
        )
        StatusChip(restaurant.verificationStatus ?: "PENDING")
        if (rejected && !restaurant.rejectionReason.isNullOrBlank()) {
            Text("Reason: ${restaurant.rejectionReason}", color = MutedText)
        }
        PremiumCard {
            Text(restaurant.name.orEmpty(), fontWeight = FontWeight.Bold)
            Text("Owner: ${restaurant.ownerName.orEmpty()} • ${restaurant.phone.orEmpty()}", color = MutedText)
            Text(restaurant.ownerEmail.orEmpty(), color = MutedText)
            Text(restaurant.address.orEmpty(), color = MutedText)
            if (!restaurant.fssaiNumber.isNullOrBlank()) Text("FSSAI: ${restaurant.fssaiNumber}", color = MutedText)
            Text("Submitted: ${restaurant.submittedAt ?: restaurant.createdAt ?: "—"}", color = MutedText)
        }
        Text(
            if (rejected) "Galti sudhaaro aur dobara submit karo — admin dobara review karega."
            else "Admin tumhari details check kar raha hai. Approved hote hi orders aana shuru ho jayenge. Status refresh karke dekho.",
            color = MutedText
        )
        PrimaryButton("Refresh Status", onClick = { viewModel.refreshRestaurant() }, loading = state.actionBusy)
        if (rejected) {
            SecondaryButton("Edit karke Resubmit karo") { showEdit = true }
        }
        SecondaryButton("Logout") { viewModel.logout() }
    }
}
