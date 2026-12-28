package com.indfooddev.customer.ui

import android.Manifest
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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.indfooddev.core.location.LocationHelper
import com.indfooddev.core.ui.components.AuthField
import com.indfooddev.core.ui.components.AuthGradientButton
import com.indfooddev.core.ui.components.AuthMobileField
import com.indfooddev.core.ui.components.AuthOverlayCard
import com.indfooddev.core.ui.components.AuthTabs
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.core.ui.components.GoogleSignInButton
import com.indfooddev.customer.R

/**
 * Purane app jaisa orange-auth-modal: gehra parda, safed card laal border ke saath,
 * upar laal-to-gehra header (logo + "Customer Delivery" pill + Phone/Email tabs).
 * Phone OTP panel bilkul purane jaisa dikhta hai — asal OTP Firebase config ke
 * baad chalega, isliye GET OTP par seedha sandesha dikhta hai.
 */
@Composable
fun CustomerAuthScreen(
    viewModel: CustomerViewModel,
    state: CustomerUiState,
    onClose: () -> Unit = {},
    onDone: () -> Unit
) {
    val context = LocalContext.current
    val prefs = viewModel.deliveryPrefs
    var tab by remember { mutableStateOf("phone") }
    var subView by remember { mutableStateOf<String?>(null) } // register | forgot
    var localError by remember { mutableStateOf<String?>(null) }

    var phoneName by remember { mutableStateOf(prefs.name) }
    var phoneAddress by remember { mutableStateOf(prefs.address) }
    var phoneMobile by remember { mutableStateOf(prefs.phone) }
    var gpsText by remember { mutableStateOf("") }

    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var regName by remember { mutableStateOf("") }
    var regPhone by remember { mutableStateOf("") }
    var regEmail by remember { mutableStateOf("") }
    var regPassword by remember { mutableStateOf("") }
    var forgotEmail by remember { mutableStateOf("") }
    var forgotOtp by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }

    if (state.session != null) {
        LaunchedEffect(Unit) { onDone() }
    }

    val gpsLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        if (result.values.any { it }) {
            LocationHelper.requestSingle(context) { fix ->
                if (fix != null) {
                    gpsText = "GPS: ${fix.first}, ${fix.second}"
                } else {
                    gpsText = "GPS location nahi mili"
                }
            }
        } else {
            gpsText = "Location permission nahi mili"
        }
    }

    AuthOverlayCard(
        logoRes = R.drawable.logo,
        pillIcon = Icons.Filled.ShoppingCart,
        pillText = "Customer Delivery",
        onClose = onClose,
        headerContent = {
            Spacer(Modifier.height(14.dp))
            AuthTabs(selected = tab) { tab = it; subView = null; localError = null }
        }
    ) {
        ErrorText(localError ?: state.error)
        if (!state.info.isNullOrBlank()) {
            Text(state.info, color = Color(0xFF64748B), fontSize = 12.sp, modifier = Modifier.padding(bottom = 8.dp))
        }

        if (tab == "phone") {
            // ---------- PHONE OTP PANEL (purane jaisa default) ----------
            Text("Direct Phone OTP Login", fontSize = 15.sp, fontWeight = FontWeight.Black, color = Color(0xFF1E293B))
            Text(
                "Apna 10-digit mobile number dalein (Firebase Instant SMS):",
                fontSize = 12.sp, color = Color(0xFF64748B),
                modifier = Modifier.padding(top = 3.dp, bottom = 14.dp)
            )
            AuthField(
                label = "Full Name (आपका नाम)",
                value = phoneName, onValueChange = { phoneName = it },
                placeholder = "Aapka poora naam",
                leadingIcon = Icons.Filled.Person
            )
            AuthField(
                label = "Delivery Address (डिलीवरी पता)",
                value = phoneAddress, onValueChange = { phoneAddress = it },
                placeholder = "Delivery drop address",
                leadingIcon = Icons.Filled.MyLocation,
                trailingLabel = {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(Color(0xFFFFF1F2))
                            .border(1.dp, Color(0xFFE23744), RoundedCornerShape(6.dp))
                            .clickable {
                                gpsLauncher.launch(
                                    arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                                )
                            }
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Filled.MyLocation, null, tint = Color(0xFFE23744), modifier = Modifier.size(11.dp))
                        Spacer(Modifier.width(3.dp))
                        Text("GPS Detect", color = Color(0xFFE23744), fontSize = 10.sp, fontWeight = FontWeight.ExtraBold)
                    }
                }
            )
            if (gpsText.isNotBlank()) {
                Text(gpsText, color = Color(0xFF64748B), fontSize = 11.sp, modifier = Modifier.padding(bottom = 8.dp))
            }
            AuthMobileField(
                label = "Mobile Number (10 Digits)",
                value = phoneMobile,
                onValueChange = { phoneMobile = it }
            )
            AuthGradientButton(
                text = "GET OTP (ओटीपी प्राप्त करें)",
                loading = state.authBusy,
                onClick = {
                    prefs.saveProfile(phoneName, phoneMobile, null)
                    if (phoneAddress.isNotBlank()) prefs.address = phoneAddress
                    localError = if (phoneMobile.length == 10) {
                        "Phone OTP ke liye Firebase config (google-services.json) lagna baaki hai — abhi Email tab se login karo."
                    } else {
                        "Sahi 10-digit mobile number daalo."
                    }
                }
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(Modifier.weight(1f).height(1.dp).background(Color(0xFFE2E8F0)))
                Text("OR SIGN IN WITH GOOGLE", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF94A3B8))
                Box(Modifier.weight(1f).height(1.dp).background(Color(0xFFE2E8F0)))
            }
            GoogleSignInButton(onClick = {
                localError = "Google login ke liye Firebase config lagna baaki hai — abhi Email tab se login karo."
            })
        } else if (subView == "register") {
            // ---------- REGISTER (email tab ke andar) ----------
            Text("Create Account", fontSize = 15.sp, fontWeight = FontWeight.Black, color = Color(0xFF1E293B))
            Text(
                "Account banao phir login karo:",
                fontSize = 12.sp, color = Color(0xFF64748B),
                modifier = Modifier.padding(top = 3.dp, bottom = 14.dp)
            )
            AuthField("Full Name", regName, { regName = it }, "Aapka poora naam", Icons.Filled.Person, iconTint = Color(0xFF64748B))
            AuthField("Mobile Number", regPhone, { regPhone = it.filter { c -> c.isDigit() }.take(10) }, "10 digit mobile", Icons.Filled.PhoneAndroid, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Phone)
            AuthField("Email", regEmail, { regEmail = it }, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
            AuthField("Password", regPassword, { regPassword = it }, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
            AuthGradientButton("CREATE ACCOUNT", loading = state.authBusy, onClick = {
                viewModel.register(regName, regPhone, regEmail, regPassword)
            })
            TextButton(onClick = { subView = null; localError = null }) {
                Icon(Icons.Filled.ArrowBack, null, modifier = Modifier.size(15.dp), tint = Color(0xFF0F172A))
                Spacer(Modifier.width(4.dp))
                Text("Login par wapas", color = Color(0xFF0F172A), fontWeight = FontWeight.ExtraBold, fontSize = 12.sp)
            }
        } else if (subView == "forgot") {
            // ---------- FORGOT PASSWORD ----------
            Text("Forgot Password?", fontSize = 15.sp, fontWeight = FontWeight.Black, color = Color(0xFF1E293B))
            Text(
                "Registered email par OTP aayega:",
                fontSize = 12.sp, color = Color(0xFF64748B),
                modifier = Modifier.padding(top = 3.dp, bottom = 14.dp)
            )
            AuthField("Registered Email", forgotEmail, { forgotEmail = it }, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
            AuthGradientButton("OTP BHEJO", loading = state.authBusy, showArrow = false, onClick = {
                viewModel.sendForgotOtp(forgotEmail)
            })
            Spacer(Modifier.height(12.dp))
            AuthField(
                "OTP${state.forgotOtp?.let { " (server ne bheja: $it)" } ?: ""}",
                forgotOtp, { forgotOtp = it }, "6 digit OTP",
                Icons.Filled.PhoneAndroid, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Number
            )
            AuthField("New Password", newPassword, { newPassword = it }, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
            AuthGradientButton("RESET PASSWORD", loading = state.authBusy, onClick = {
                viewModel.resetPassword(forgotEmail, forgotOtp, newPassword)
            })
            TextButton(onClick = { subView = null; localError = null }) {
                Icon(Icons.Filled.ArrowBack, null, modifier = Modifier.size(15.dp), tint = Color(0xFF0F172A))
                Spacer(Modifier.width(4.dp))
                Text("Login par wapas", color = Color(0xFF0F172A), fontWeight = FontWeight.ExtraBold, fontSize = 12.sp)
            }
        } else {
            // ---------- EMAIL / PASSWORD PANEL (purane jaisa) ----------
            Text("Email / Password Login", fontSize = 15.sp, fontWeight = FontWeight.Black, color = Color(0xFF1E293B))
            Text(
                "Apna Google / Email ID aur password dalein:",
                fontSize = 12.sp, color = Color(0xFF64748B),
                modifier = Modifier.padding(top = 3.dp, bottom = 14.dp)
            )
            AuthField("Google / Email ID", email, { email = it }, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
            AuthField("Password", password, { password = it }, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = { subView = "forgot"; localError = null }) {
                    Text("Forgot Password?", color = Color(0xFFE23744), fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
                }
            }
            AuthGradientButton("LOGIN NOW", loading = state.authBusy, onClick = {
                viewModel.loginEmail(email, password)
            })
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Naya account chahiye? ", color = Color(0xFF64748B), fontSize = 12.sp)
                Text(
                    "Create Account",
                    color = Color(0xFFE23744), fontSize = 12.sp, fontWeight = FontWeight.ExtraBold,
                    modifier = Modifier.clickable { subView = "register"; localError = null }
                )
            }
        }
    }
}
