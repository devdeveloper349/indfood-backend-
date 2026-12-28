package com.indfooddev.rider.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Icon
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.indfooddev.core.network.BankDetailsDto
import com.indfooddev.core.network.KycSubmitRequest
import com.indfooddev.core.ui.components.AppTextField
import com.indfooddev.core.ui.components.BrandHeader
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.PremiumCard
import com.indfooddev.core.ui.components.PrimaryButton
import com.indfooddev.core.ui.components.ScreenTitle
import com.indfooddev.core.ui.components.SecondaryButton
import com.indfooddev.core.ui.components.StatusChip
import com.indfooddev.core.ui.components.rememberBase64ImagePicker
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.MutedText

/**
 * Rider KYC wizard — purane web wizard ke 4 steps ki tarah:
 * 1 Personal (+live selfie photo), 2 Vehicle/DL/PAN, 3 Bank, 4 Review.
 */
@Composable
fun KycWizardScreen(viewModel: RiderViewModel, state: RiderUiState) {
    val session = state.session
    var step by remember { mutableStateOf(1) }
    var localError by remember { mutableStateOf<String?>(null) }

    // Step 1 — Personal
    var selfie by remember { mutableStateOf("") }
    var name by remember { mutableStateOf(session?.name.orEmpty()) }
    var phoneInput by remember { mutableStateOf(viewModel.deliveryPrefs.phone.ifBlank { session?.phone.orEmpty() }) }
    var dob by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var city by remember { mutableStateOf("") }
    var pincode by remember { mutableStateOf("") }
    // Step 2 — Vehicle
    var vehicleType by remember { mutableStateOf("Motorcycle") }
    var bikeNumber by remember { mutableStateOf("") }
    var panNumber by remember { mutableStateOf("") }
    var dlNumber by remember { mutableStateOf("") }
    var dlPhoto by remember { mutableStateOf("") }
    // Step 3 — Bank
    var accountName by remember { mutableStateOf("") }
    var bankName by remember { mutableStateOf("") }
    var accountNumber by remember { mutableStateOf("") }
    var ifsc by remember { mutableStateOf("") }
    var upiId by remember { mutableStateOf("") }
    // Step 4 — Review
    var certified by remember { mutableStateOf(false) }

    val selfiePicker = rememberBase64ImagePicker { if (it != null) selfie = it }
    val dlPicker = rememberBase64ImagePicker { if (it != null) dlPhoto = it }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
    ) {
        // Purane wizard jaisa safed sticky header: gol back button + brand + avatar pill
        Column(modifier = Modifier.background(Color.White)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(Color.White)
                        .border(1.dp, Color(0xFFE2E8F0), CircleShape)
                        .clickable(enabled = step > 1) { if (step > 1) step-- },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Filled.ArrowBack, "Back", tint = Color(0xFF0F172A), modifier = Modifier.size(20.dp))
                }
                Column(modifier = Modifier.weight(1f).padding(start = 12.dp)) {
                    Text("INDfood", fontSize = 20.sp, fontWeight = FontWeight.Black, color = Color(0xFF0F172A))
                    Text("Delivery Partner", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF64748B))
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0xFFFFF0EB))
                        .border(1.dp, Color(0xFFFFE4DC), RoundedCornerShape(999.dp))
                        .padding(horizontal = 8.dp, vertical = 5.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(26.dp)
                                .clip(CircleShape)
                                .background(Color(0xFFFA6204)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Filled.Person, null, tint = Color.White, modifier = Modifier.size(15.dp))
                        }
                        Spacer(Modifier.width(6.dp))
                        Text("Step $step/4", fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFFFA6204))
                    }
                }
            }
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(Color(0xFFF1F5F9))
            )
            // Step progress patti
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                listOf("Personal", "Vehicle", "Bank", "Review").forEachIndexed { index, label ->
                    val active = step == index + 1
                    val done = step > index + 1
                    Column(modifier = Modifier.weight(1f)) {
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .height(5.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(if (active || done) Color(0xFFFA6204) else Color(0xFFE2E8F0))
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            label,
                            fontSize = 10.sp,
                            fontWeight = if (active) FontWeight.ExtraBold else FontWeight.Medium,
                            color = if (active || done) Color(0xFFFA6204) else Color(0xFF94A3B8)
                        )
                    }
                }
            }
        }
        Column(
            modifier = Modifier.padding(AppSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            ErrorText(localError ?: state.error)
            if (!state.info.isNullOrBlank()) Text(state.info, color = MutedText)

            when (step) {
                1 -> {
                    Text("1. Personal Details", fontWeight = FontWeight.Bold)
                    SecondaryButton(if (selfie.isBlank()) "Live selfie photo chuno *" else "Selfie select ho gayi — badlo") { selfiePicker() }
                    AppTextField(name, { name = it }, "Full name *")
                    AppTextField(phoneInput, { phoneInput = it.filter { c -> c.isDigit() }.take(10) }, "Mobile number (10 digit) *", keyboardType = androidx.compose.ui.text.input.KeyboardType.Phone)
                    AppTextField(dob, { dob = it }, "Date of birth (YYYY-MM-DD) *", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                    AppTextField(address, { address = it }, "Full address *", singleLine = false, minLines = 2)
                    AppTextField(city, { city = it }, "City")
                    AppTextField(pincode, { pincode = it }, "Pincode", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                    PrimaryButton("Next: Vehicle →", onClick = {
                        localError = when {
                            selfie.isBlank() -> "Selfie photo zaroori hai."
                            name.isBlank() -> "Full name zaroori hai."
                            phoneInput.length != 10 -> "Sahi 10-digit mobile number daalo."
                            dob.isBlank() -> "Date of birth daalo (18+ hona chahiye)."
                            address.isBlank() -> "Address zaroori hai."
                            else -> null
                        }
                        if (localError == null) step = 2
                    })
                }
                2 -> {
                    Text("2. Vehicle & Documents", fontWeight = FontWeight.Bold)
                    Text("Vehicle type", fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        listOf("Motorcycle", "Scooter", "EV", "Bicycle").forEach { type ->
                            FilterChip(selected = vehicleType == type, onClick = { vehicleType = type }, label = { Text(type) })
                        }
                    }
                    AppTextField(bikeNumber, { bikeNumber = it }, "Vehicle number (e.g. MH12AB1234) *")
                    AppTextField(panNumber, { panNumber = it }, "PAN number *")
                    AppTextField(dlNumber, { dlNumber = it }, "Driving license number *")
                    SecondaryButton(if (dlPhoto.isBlank()) "DL photo chuno" else "DL photo select ho gayi — badlo") { dlPicker() }
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        SecondaryButton("← Back", onClick = { step = 1 }, modifier = Modifier.weight(1f))
                        Box1(modifier = Modifier.weight(1f)) {
                            PrimaryButton("Next: Bank →", onClick = {
                                localError = when {
                                    bikeNumber.isBlank() -> "Vehicle number zaroori hai."
                                    panNumber.isBlank() -> "PAN number zaroori hai."
                                    dlNumber.isBlank() -> "Driving license number zaroori hai."
                                    else -> null
                                }
                                if (localError == null) step = 3
                            })
                        }
                    }
                }
                3 -> {
                    Text("3. Bank Details (payment isi account mein aayegi)", fontWeight = FontWeight.Bold)
                    AppTextField(accountName, { accountName = it }, "Account holder name")
                    AppTextField(bankName, { bankName = it }, "Bank name")
                    AppTextField(accountNumber, { accountNumber = it }, "Account number", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                    AppTextField(ifsc, { ifsc = it }, "IFSC code")
                    AppTextField(upiId, { upiId = it }, "UPI ID (optional)")
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        SecondaryButton("← Back", onClick = { step = 2 }, modifier = Modifier.weight(1f))
                        Box1(modifier = Modifier.weight(1f)) {
                            PrimaryButton("Next: Review →", onClick = { step = 4 })
                        }
                    }
                }
                else -> {
                    Text("4. Review & Submit", fontWeight = FontWeight.Bold)
                    PremiumCard {
                        ReviewRow("Name", name)
                        ReviewRow("DOB", dob)
                        ReviewRow("Phone", phoneInput)
                        ReviewRow("Address", "$address, $city $pincode")
                        ReviewRow("Vehicle", "$vehicleType • $bikeNumber")
                        ReviewRow("PAN", panNumber)
                        ReviewRow("DL", dlNumber)
                        ReviewRow("Bank", "$bankName • ${accountNumber.takeLast(4).padStart(4, '•')} • $ifsc")
                        ReviewRow("UPI", upiId)
                        ReviewRow("Selfie", if (selfie.isBlank()) "Missing" else "Uploaded")
                        ReviewRow("DL Photo", if (dlPhoto.isBlank()) "Missing" else "Uploaded")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = certified, onCheckedChange = { certified = it })
                        Text("Main certify karta hoon ke saari details sahi hain.", modifier = Modifier.weight(1f))
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(AppSpacing.sm)) {
                        SecondaryButton("← Back", onClick = { step = 3 }, modifier = Modifier.weight(1f))
                        Box1(modifier = Modifier.weight(1f)) {
                            PrimaryButton(
                                "SUBMIT KYC",
                                loading = state.actionBusy,
                                onClick = {
                                    if (!certified) {
                                        localError = "Pehle checkbox tick karo."
                                        return@PrimaryButton
                                    }
                                    localError = null
                                    viewModel.submitKyc(
                                        KycSubmitRequest(
                                            userId = session?.userId?.ifBlank { null },
                                            name = name.trim(),
                                            phone = phoneInput,
                                            dob = dob.trim().ifBlank { null },
                                            address = address.trim().ifBlank { null },
                                            city = city.trim().ifBlank { null },
                                            pincode = pincode.filter { it.isDigit() }.ifBlank { null },
                                            selfiePhoto = selfie.ifBlank { null },
                                            vehicleType = vehicleType,
                                            bikeNumber = bikeNumber.trim().ifBlank { null },
                                            vehicleNumber = bikeNumber.trim().ifBlank { null },
                                            panNumber = panNumber.trim().ifBlank { null },
                                            drivingLicense = dlNumber.trim().ifBlank { null },
                                            dlPhoto = dlPhoto.ifBlank { null },
                                            bankDetails = BankDetailsDto(
                                                accountName = accountName.trim().ifBlank { null },
                                                bankName = bankName.trim().ifBlank { null },
                                                accountNumber = accountNumber.filter { it.isDigit() }.ifBlank { null },
                                                ifsc = ifsc.trim().uppercase().ifBlank { null },
                                                upiId = upiId.trim().ifBlank { null }
                                            )
                                        )
                                    )
                                }
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(AppSpacing.md))
        }
    }
}

@Composable
private fun Box1(modifier: Modifier, content: @Composable () -> Unit) {
    Column(modifier = modifier) { content() }
}

@Composable
private fun ReviewRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, color = MutedText, modifier = Modifier.weight(1f))
        Text(value.ifBlank { "—" }, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun KycPendingScreen(viewModel: RiderViewModel, state: RiderUiState) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(AppSpacing.lg),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        ScreenTitle("Verification Chal Rahi Hai", "Admin tumhara KYC check kar raha hai")
        StatusChip(state.rider?.kycStatus ?: "PENDING")
        Text(
            "Approved hote hi dashboard khul jayega aur orders milne lagenge. " +
                "Status time-time par refresh karke dekho — yeh screen auto-refresh nahi hoti kyunki battery bachegi.",
            color = MutedText
        )
        ErrorText(state.error)
        PrimaryButton("Check Status Again", onClick = { viewModel.loadKyc() }, loading = state.kycLoading)
        SecondaryButton("Logout") { viewModel.logout() }
    }
}

@Composable
fun KycRejectedScreen(viewModel: RiderViewModel, state: RiderUiState) {
    val session = state.session
    var name by remember { mutableStateOf(session?.name.orEmpty()) }
    var panNumber by remember { mutableStateOf("") }
    var bikeNumber by remember { mutableStateOf("") }
    var dob by remember { mutableStateOf("") }
    var selfie by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }
    val selfiePicker = rememberBase64ImagePicker { if (it != null) selfie = it }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(AppSpacing.lg),
        verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
    ) {
        ScreenTitle("KYC Reject Ho Gaya", "Galti sudhaaro aur dobara bhejo")
        StatusChip("REJECTED")
        if (!state.rider?.rejectionReason.isNullOrBlank()) {
            Text("Reason: ${state.rider?.rejectionReason}", color = MutedText)
        }
        ErrorText(localError ?: state.error)
        if (!state.info.isNullOrBlank()) Text(state.info, color = MutedText)
        AppTextField(name, { name = it }, "Full name *")
        AppTextField(panNumber, { panNumber = it }, "PAN number *")
        AppTextField(bikeNumber, { bikeNumber = it }, "Vehicle number *")
        AppTextField(dob, { dob = it }, "Date of birth (YYYY-MM-DD)", keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
        SecondaryButton(if (selfie.isBlank()) "Nayi selfie photo chuno" else "Selfie select ho gayi — badlo") { selfiePicker() }
        PrimaryButton(
            "RESUBMIT KYC",
            loading = state.actionBusy,
            onClick = {
                localError = when {
                    name.isBlank() -> "Name zaroori hai."
                    panNumber.isBlank() -> "PAN number zaroori hai."
                    bikeNumber.isBlank() -> "Vehicle number zaroori hai."
                    else -> null
                }
                if (localError == null) {
                    viewModel.submitKyc(
                        KycSubmitRequest(
                            userId = session?.userId?.ifBlank { null },
                            name = name.trim(),
                            phone = viewModel.deliveryPrefs.phone.ifBlank { session?.phone.orEmpty() },
                            dob = dob.trim().ifBlank { null },
                            selfiePhoto = selfie.ifBlank { null },
                            bikeNumber = bikeNumber.trim().ifBlank { null },
                            vehicleNumber = bikeNumber.trim().ifBlank { null },
                            panNumber = panNumber.trim().ifBlank { null }
                        )
                    )
                }
            }
        )
        SecondaryButton("Logout") { viewModel.logout() }
    }
}
