package com.indfooddev.rider.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.indfooddev.core.ui.components.AuthField
import com.indfooddev.core.ui.components.ErrorText
import com.indfooddev.rider.R
import kotlinx.coroutines.delay

private val RiderOrange = Color(0xFFFA6204)

/**
 * Purane rider app jaisi login screen: upar poori hero tasveer,
 * neeche -28 overlap wala safed gol card, pehle mobile number,
 * phir 6 dabbo wala OTP hissa, resend timer ke saath.
 * Asal OTP Firebase config ke baad chalega — tab tak yahan sandesha dikhega.
 */
@Composable
fun RiderAuthScreen(viewModel: RiderViewModel, state: RiderUiState) {
    var showEmail by remember { mutableStateOf(false) }
    var mobile by remember { mutableStateOf("") }
    val otpDigits = remember { mutableStateListOf("", "", "", "", "", "") }
    var stageOtp by remember { mutableStateOf(false) }
    var resendSeconds by remember { mutableStateOf(30) }
    var localError by remember { mutableStateOf<String?>(null) }
    val focusRequesters = remember { List(6) { FocusRequester() } }

    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showRegister by remember { mutableStateOf(false) }
    var showForgot by remember { mutableStateOf(false) }
    var regName by remember { mutableStateOf("") }
    var regPhone by remember { mutableStateOf("") }
    var regEmail by remember { mutableStateOf("") }
    var regPassword by remember { mutableStateOf("") }
    var forgotEmail by remember { mutableStateOf("") }
    var forgotOtp by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }

    LaunchedEffect(stageOtp) {
        if (stageOtp) {
            resendSeconds = 30
            while (resendSeconds > 0) {
                delay(1000)
                resendSeconds--
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.White)
            .verticalScroll(rememberScrollState())
    ) {
        // Upar hero tasveer (purane app wali rider_login_hero)
        Box(modifier = Modifier.fillMaxWidth().background(Color(0xFFB6DEFF))) {
            Image(
                painter = painterResource(R.drawable.rider_login_hero),
                contentDescription = "INDFood Delivery Rider",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(1080f / 1104f)
            )
        }

        // Neecheoverlap wala safed card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .offset(y = (-28).dp)
                .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                .background(Color.White)
                .padding(horizontal = 22.dp, vertical = 24.dp)
        ) {
            ErrorText(localError ?: state.error)
            if (!state.info.isNullOrBlank()) {
                Text(state.info, color = Color(0xFF64748B), fontSize = 12.sp, modifier = Modifier.padding(bottom = 8.dp))
            }

            if (showEmail) {
                EmailLoginSection(
                    viewModel = viewModel,
                    state = state,
                    email = email, onEmail = { email = it },
                    password = password, onPassword = { password = it },
                    showRegister = showRegister, onShowRegister = { showRegister = it },
                    showForgot = showForgot, onShowForgot = { showForgot = it },
                    regName = regName, onRegName = { regName = it },
                    regPhone = regPhone, onRegPhone = { regPhone = it },
                    regEmail = regEmail, onRegEmail = { regEmail = it },
                    regPassword = regPassword, onRegPassword = { regPassword = it },
                    forgotEmail = forgotEmail, onForgotEmail = { forgotEmail = it },
                    forgotOtp = forgotOtp, onForgotOtp = { forgotOtp = it },
                    newPassword = newPassword, onNewPassword = { newPassword = it },
                    onBack = { showEmail = false }
                )
            } else {
                // ---- STAGE 1: Mobile number ----
                Text("Enter Your Mobile Number", fontSize = 19.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF1E293B), letterSpacing = (-0.3).sp)
                Text(
                    "Get OTP to access your Rider Account",
                    fontSize = 13.sp, fontWeight = FontWeight.Medium, color = Color(0xFF64748B),
                    modifier = Modifier.padding(top = 4.dp, bottom = 16.dp)
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0xFFF8FAFC))
                        .border(1.5.dp, Color(0xFFE2E8F0), RoundedCornerShape(14.dp))
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Filled.Smartphone, null, tint = Color(0xFF64748B), modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(10.dp))
                    BasicTextField(
                        value = mobile,
                        onValueChange = { v -> mobile = v.filter { it.isDigit() }.take(10) },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        textStyle = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A)),
                        decorationBox = { inner ->
                            if (mobile.isEmpty()) {
                                Text("Enter 10 Digit Mobile Number", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = Color(0xFF94A3B8))
                            }
                            inner()
                        }
                    )
                }
                Spacer(Modifier.height(12.dp))
                RiderPrimaryButton(
                    text = "Get OTP",
                    loading = state.authBusy,
                    onClick = {
                        if (mobile.length == 10) {
                            stageOtp = true
                            localError = "Phone OTP ke liye Firebase config lagna baaki hai — neeche Email login bhi hai."
                        } else {
                            localError = "Sahi 10-digit mobile number daalo."
                        }
                    }
                )

                RiderDivider()

                // ---- STAGE 2: OTP verify ----
                Text("Verify OTP", fontSize = 19.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF1E293B), letterSpacing = (-0.3).sp)
                Text(
                    "Enter the 6 digit OTP sent to your mobile number",
                    fontSize = 13.sp, fontWeight = FontWeight.Medium, color = Color(0xFF64748B),
                    modifier = Modifier.padding(top = 4.dp, bottom = 16.dp)
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    otpDigits.forEachIndexed { index, digit ->
                        Box(
                            modifier = Modifier
                                .size(width = 48.dp, height = 56.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(Color(0xFFF8FAFC))
                                .border(
                                    1.5.dp,
                                    if (stageOtp) RiderOrange.copy(alpha = 0.6f) else Color(0xFFE2E8F0),
                                    RoundedCornerShape(14.dp)
                                ),
                            contentAlignment = Alignment.Center
                        ) {
                            BasicTextField(
                                value = digit,
                                onValueChange = { v ->
                                    val d = v.filter { it.isDigit() }.takeLast(1)
                                    otpDigits[index] = d
                                    if (d.isNotEmpty() && index < 5) {
                                        focusRequesters[index + 1].requestFocus()
                                    }
                                },
                                modifier = Modifier
                                    .width(36.dp)
                                    .focusRequester(focusRequesters[index]),
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                textStyle = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF0F172A), textAlign = TextAlign.Center),
                                decorationBox = { inner ->
                                    if (digit.isEmpty()) {
                                        Text("–", fontSize = 20.sp, color = Color(0xFFCBD5E1), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                                    }
                                    inner()
                                }
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Didn't receive SMS?", fontSize = 13.sp, color = Color(0xFF64748B), modifier = Modifier.weight(1f))
                    Text(
                        if (resendSeconds > 0 && stageOtp) "Resend OTP (${resendSeconds}s)" else "Resend OTP",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = if (stageOtp && resendSeconds == 0) RiderOrange else Color(0xFF94A3B8),
                        modifier = Modifier.clickable(enabled = stageOtp && resendSeconds == 0) {
                            resendSeconds = 30
                            localError = "Phone OTP ke liye Firebase config lagna baaki hai."
                        }
                    )
                }
                RiderPrimaryButton(
                    text = "Verify OTP",
                    loading = state.authBusy,
                    onClick = {
                        val code = otpDigits.joinToString("")
                        localError = if (code.length == 6) {
                            "Phone OTP ke liye Firebase config (google-services.json) lagna baaki hai — neeche Email se login karo."
                        } else {
                            "Poora 6-digit OTP daalo."
                        }
                    }
                )

                RiderDivider()
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                    Text("Email / Password se bhi login kar sakte ho", color = Color(0xFF64748B), fontSize = 12.sp)
                    Spacer(Modifier.height(8.dp))
                    RiderPrimaryButton(text = "Email se Login Karo", loading = false, onClick = { showEmail = true })
                }
            }
            Spacer(Modifier.height(38.dp))
        }
    }
}

@Composable
private fun RiderDivider() {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(Modifier.weight(1f).height(1.dp).background(Color(0xFFE2E8F0)))
        Text("or", color = Color(0xFF94A3B8), fontSize = 13.sp, fontWeight = FontWeight.Medium)
        Box(Modifier.weight(1f).height(1.dp).background(Color(0xFFE2E8F0)))
    }
}

@Composable
private fun RiderPrimaryButton(text: String, loading: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = !loading,
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = RiderOrange, contentColor = Color.White)
    ) {
        if (loading) {
            androidx.compose.material3.CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.width(4.dp))
        Icon(Icons.Filled.ChevronRight, null, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun EmailLoginSection(
    viewModel: RiderViewModel,
    state: RiderUiState,
    email: String, onEmail: (String) -> Unit,
    password: String, onPassword: (String) -> Unit,
    showRegister: Boolean, onShowRegister: (Boolean) -> Unit,
    showForgot: Boolean, onShowForgot: (Boolean) -> Unit,
    regName: String, onRegName: (String) -> Unit,
    regPhone: String, onRegPhone: (String) -> Unit,
    regEmail: String, onRegEmail: (String) -> Unit,
    regPassword: String, onRegPassword: (String) -> Unit,
    forgotEmail: String, onForgotEmail: (String) -> Unit,
    forgotOtp: String, onForgotOtp: (String) -> Unit,
    newPassword: String, onNewPassword: (String) -> Unit,
    onBack: () -> Unit
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        androidx.compose.material3.IconButton(onClick = onBack) {
            Icon(Icons.Filled.ArrowBack, "Wapas", tint = Color(0xFF0F172A))
        }
        Text("Email / Password Login", fontSize = 19.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF1E293B))
    }
    Spacer(Modifier.height(12.dp))

    if (showRegister) {
        AuthField("Full Name", regName, onRegName, "Aapka poora naam", Icons.Filled.Person, iconTint = Color(0xFF64748B))
        AuthField("Mobile Number", regPhone, { onRegPhone(it.filter { c -> c.isDigit() }.take(10)) }, "10 digit mobile", Icons.Filled.Smartphone, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Phone)
        AuthField("Email", regEmail, onRegEmail, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
        AuthField("Password", regPassword, onRegPassword, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
        RiderPrimaryButton("Create Account", loading = state.authBusy) {
            viewModel.register(regName, regPhone, regEmail, regPassword)
        }
        TextButton(onClick = { onShowRegister(false) }) {
            Text("Login par wapas", color = RiderOrange, fontWeight = FontWeight.ExtraBold, fontSize = 12.sp)
        }
    } else if (showForgot) {
        AuthField("Registered Email", forgotEmail, onForgotEmail, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
        RiderPrimaryButton("OTP Bhejo", loading = state.authBusy) { viewModel.sendForgotOtp(forgotEmail) }
        Spacer(Modifier.height(12.dp))
        AuthField(
            "OTP${state.forgotOtp?.let { " (server ne bheja: $it)" } ?: ""}",
            forgotOtp, onForgotOtp, "6 digit OTP",
            Icons.Filled.Smartphone, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Number
        )
        AuthField("New Password", newPassword, onNewPassword, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
        RiderPrimaryButton("Reset Password", loading = state.authBusy) {
            viewModel.resetPassword(forgotEmail, forgotOtp, newPassword)
        }
        TextButton(onClick = { onShowForgot(false) }) {
            Text("Login par wapas", color = RiderOrange, fontWeight = FontWeight.ExtraBold, fontSize = 12.sp)
        }
    } else {
        AuthField("Email ID", email, onEmail, "Email address", Icons.Filled.Mail, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Email)
        AuthField("Password", password, onPassword, "••••••••", Icons.Filled.Lock, iconTint = Color(0xFF64748B), keyboardType = KeyboardType.Password, isPassword = true)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = { onShowForgot(true) }) {
                Text("Forgot Password?", color = RiderOrange, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
            }
        }
        RiderPrimaryButton("Login Karo", loading = state.authBusy) { viewModel.loginEmail(email, password) }
        Spacer(Modifier.height(6.dp))
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Text("Naya partner account chahiye? ", color = Color(0xFF64748B), fontSize = 12.sp)
            Text(
                "Create Account",
                color = RiderOrange, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold,
                modifier = Modifier.clickable { onShowRegister(true) }
            )
        }
    }
}
