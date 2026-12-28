package com.indfooddev.admin.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.indfooddev.admin.R

/**
 * Purane admin app jaisa login: upar halka narangi background,
 * beech mein logo + "Welcome Back, Admin", safed form card,
 * narangi border wale dabbe aur gradient Login button.
 */
@Composable
fun AdminLoginScreenV2(viewModel: AdminViewModel, state: AdminUiState) {
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf<String?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.radialGradient(
                    colors = listOf(Color(0xFFFFF2EE), Color.White),
                    center = androidx.compose.ui.geometry.Offset(0.5f, 0f),
                    radius = 900f
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Column(
                modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                // Logo + wordmark
                Box(
                    modifier = Modifier
                        .size(72.dp)
                        .shadow(14.dp, RoundedCornerShape(22.dp))
                        .clip(RoundedCornerShape(22.dp))
                        .background(Color(0xFFFFF2EE))
                        .border(1.5.dp, Color(0xFFF36B45).copy(alpha = 0.25f), RoundedCornerShape(22.dp))
                        .padding(8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Image(
                        painter = painterResource(R.drawable.logo),
                        contentDescription = "INDFood Logo",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(14.dp))
                    )
                }
                Spacer(Modifier.height(14.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("IND", color = Color(0xFF0F172A), fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.4).sp)
                    Text("food", color = Color(0xFFF36B45), fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.4).sp)
                }

                Spacer(Modifier.height(26.dp))
                Text(
                    "Welcome Back, Admin",
                    color = Color(0xFF0F172A),
                    fontSize = 26.sp,
                    lineHeight = 31.sp,
                    fontWeight = FontWeight.ExtraBold,
                    letterSpacing = (-0.6).sp
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "Secure access to your control center",
                    color = Color(0xFF64748B),
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium
                )

                Spacer(Modifier.height(26.dp))

                // Form card
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .shadow(12.dp, RoundedCornerShape(24.dp))
                        .clip(RoundedCornerShape(24.dp))
                        .background(Color.White)
                        .border(1.dp, Color(0xFFF1E6E2), RoundedCornerShape(24.dp))
                        .padding(horizontal = 20.dp, vertical = 24.dp)
                ) {
                    Text("Username", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF334155))
                    Spacer(Modifier.height(7.dp))
                    AdminInputBox(
                        value = username,
                        onValueChange = { username = it },
                        placeholder = "Enter admin username",
                        leadingIcon = { Icon(Icons.Filled.Person, null, tint = Color(0xFFF36B45), modifier = Modifier.size(18.dp)) }
                    )
                    Spacer(Modifier.height(16.dp))
                    Text("Password", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF334155))
                    Spacer(Modifier.height(7.dp))
                    AdminInputBox(
                        value = password,
                        onValueChange = { password = it },
                        placeholder = "Enter password",
                        isPassword = true,
                        showPassword = showPassword,
                        leadingIcon = { Icon(Icons.Filled.Lock, null, tint = Color(0xFFF36B45), modifier = Modifier.size(18.dp)) },
                        trailingIcon = {
                            IconButton(onClick = { showPassword = !showPassword }, modifier = Modifier.size(36.dp)) {
                                Icon(
                                    if (showPassword) Icons.Filled.Visibility else Icons.Filled.VisibilityOff,
                                    "Show or hide password",
                                    tint = Color(0xFF64748B),
                                    modifier = Modifier.size(19.dp)
                                )
                            }
                        }
                    )

                    val shownError = localError ?: state.error
                    if (!shownError.isNullOrBlank()) {
                        Spacer(Modifier.height(16.dp))
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(13.dp))
                                .background(Color(0xFFFEF2F2))
                                .border(1.dp, Color(0xFFFECACA), RoundedCornerShape(13.dp))
                                .padding(horizontal = 13.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.Top
                        ) {
                            Icon(Icons.Filled.ErrorOutline, null, tint = Color(0xFFB91C1C), modifier = Modifier.size(17.dp))
                            Spacer(Modifier.width(9.dp))
                            Text(shownError, color = Color(0xFFB91C1C), fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 18.sp)
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .shadow(8.dp, RoundedCornerShape(16.dp))
                            .clip(RoundedCornerShape(16.dp))
                            .background(Brush.horizontalGradient(listOf(Color(0xFFF36B45), Color(0xFFE0532C))))
                            .clickable(enabled = !state.authBusy) {
                                if (username.isBlank() || password.isBlank()) {
                                    localError = "Invalid username or password."
                                } else {
                                    localError = null
                                    viewModel.login(username, password)
                                }
                            }
                            .padding(horizontal = 18.dp, vertical = 15.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center
                    ) {
                        if (state.authBusy) {
                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp), strokeWidth = 2.5.dp)
                            Spacer(Modifier.width(10.dp))
                        }
                        Text("Login", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.2.sp)
                    }
                }

                Spacer(Modifier.height(20.dp))
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0xFFFFF2EE))
                        .border(1.dp, Color(0xFFF36B45).copy(alpha = 0.22f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Filled.Shield, null, tint = Color(0xFFC2410C), modifier = Modifier.size(13.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Secure Admin Access", color = Color(0xFFC2410C), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun AdminInputBox(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    leadingIcon: @Composable () -> Unit,
    trailingIcon: @Composable (() -> Unit)? = null,
    isPassword: Boolean = false,
    showPassword: Boolean = false
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(15.dp))
            .background(Color(0xFFFFF2EE))
            .border(1.5.dp, Color(0xFFF6D8CE), RoundedCornerShape(15.dp))
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        leadingIcon()
        Spacer(Modifier.width(10.dp))
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier.weight(1f),
            singleLine = true,
            visualTransformation = if (isPassword && !showPassword) PasswordVisualTransformation() else VisualTransformation.None,
            textStyle = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF0F172A)),
            decorationBox = { inner ->
                if (value.isEmpty()) {
                    Text(placeholder, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = Color(0xFF94A3B8))
                }
                inner()
            }
        )
        trailingIcon?.invoke()
    }
}
