package com.indfooddev.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.indfooddev.core.ui.theme.AppShapes
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.BrandGradient
import com.indfooddev.core.ui.theme.BrandOrange
import com.indfooddev.core.ui.theme.CardBorder
import com.indfooddev.core.ui.theme.DangerRed
import com.indfooddev.core.ui.theme.InkNavy
import com.indfooddev.core.ui.theme.InfoBlue
import com.indfooddev.core.ui.theme.MutedText
import com.indfooddev.core.ui.theme.SuccessGreen
import com.indfooddev.core.ui.theme.WarningAmber

/** Gradient brand header used on login/splash screens (ApnaMilk BrandHeader pattern). */
@Composable
fun BrandHeader(
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(bottomStart = 32.dp, bottomEnd = 32.dp))
            .background(BrandGradient)
            .padding(horizontal = AppSpacing.lg, vertical = AppSpacing.xl)
    ) {
        Column {
            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.18f))
                    .padding(horizontal = AppSpacing.md, vertical = AppSpacing.sm),
                contentAlignment = Alignment.Center
            ) {
                Text("INDfood", color = Color.White, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.height(AppSpacing.md))
            Text(
                title,
                color = Color.White,
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(AppSpacing.xs))
            Text(
                subtitle,
                color = Color.White.copy(alpha = 0.85f),
                style = MaterialTheme.typography.bodyMedium
            )
        }
    }
}

/** Premium white card with soft border (ApnaMilk PremiumCard pattern). */
@Composable
fun PremiumCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = AppShapes.card,
        color = Color.White,
        border = BorderStroke(1.5.dp, CardBorder),
        shadowElevation = 6.dp,
        tonalElevation = 1.dp
    ) {
        Column(modifier = Modifier.padding(AppSpacing.md), content = content)
    }
}

/**
 * Claymorphism vector-icon badge: naram squircle, halka pastel rang,
 * upar halki safed chamak (inner highlight) aur soft bahari shadow —
 * jaisay mitti/clay se bana hua ubhra hua icon lagta hai.
 * Andar hamesha vector icon (Material SVG) rakho, emoji bilkul nahi.
 */
@Composable
fun ClayIconBadge(
    containerColor: Color,
    modifier: Modifier = Modifier,
    badgeSize: androidx.compose.ui.unit.Dp = 56.dp,
    content: @Composable () -> Unit
) {
    Box(
        modifier = modifier
            .size(badgeSize)
            .shadow(8.dp, AppShapes.clayIcon)
            .clip(AppShapes.clayIcon)
            .background(containerColor)
            .border(1.5.dp, Color.White.copy(alpha = 0.75f), AppShapes.clayIcon),
        contentAlignment = Alignment.Center
    ) {
        // Upar wali naram chamak — clay ki ubri hui satah jaisa look
        Box(
            modifier = Modifier
                .matchParentSize()
                .clip(AppShapes.clayIcon)
                .background(
                    androidx.compose.ui.graphics.Brush.verticalGradient(
                        colors = listOf(
                            Color.White.copy(alpha = 0.45f),
                            Color.White.copy(alpha = 0f)
                        )
                    )
                )
        )
        content()
    }
}

@Composable
fun PrimaryButton(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    shape: androidx.compose.ui.graphics.Shape = AppShapes.button,
    onClick: () -> Unit
) {
    Button(
        onClick = onClick,
        modifier = modifier.fillMaxWidth(),
        enabled = enabled && !loading,
        shape = shape,
        colors = ButtonDefaults.buttonColors(containerColor = BrandOrange),
        contentPadding = PaddingValues(vertical = AppSpacing.md)
    ) {
        if (loading) {
            CircularProgressIndicator(color = Color.White)
        } else {
            Text(text, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
fun SecondaryButton(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit
) {
    OutlinedButton(
        onClick = onClick,
        modifier = modifier.fillMaxWidth(),
        enabled = enabled,
        shape = AppShapes.button,
        contentPadding = PaddingValues(vertical = AppSpacing.md)
    ) {
        Text(text, fontWeight = FontWeight.Bold, color = BrandOrange)
    }
}

@Composable
fun AppTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    isPassword: Boolean = false,
    singleLine: Boolean = true,
    minLines: Int = 1
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        modifier = modifier.fillMaxWidth(),
        shape = AppShapes.field,
        singleLine = singleLine,
        minLines = minLines,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        visualTransformation = if (isPassword) PasswordVisualTransformation() else VisualTransformation.None
    )
}

@Composable
fun ErrorText(message: String?) {
    if (!message.isNullOrBlank()) {
        Text(message, color = DangerRed, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun LoadingBox(message: String = "Loading…") {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(AppSpacing.xl),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator(color = BrandOrange)
            Spacer(Modifier.height(AppSpacing.sm))
            Text(message, color = MutedText)
        }
    }
}

@Composable
fun EmptyText(message: String) {
    Text(
        message,
        color = MutedText,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(vertical = AppSpacing.md)
    )
}

/** Order/status chip. Colour is derived from the backend status string. */
@Composable
fun StatusChip(status: String) {
    val label = status.ifBlank { "—" }
    val (bg, fg) = when (label.lowercase()) {
        "delivered", "completed", "accepted", "approved", "active", "open", "online" ->
            SuccessGreen.copy(alpha = 0.12f) to SuccessGreen
        "cancelled", "rejected", "blocked", "failed" ->
            DangerRed.copy(alpha = 0.12f) to DangerRed
        "pending", "placed", "new", "preparing", "ready", "picked_up", "out_for_delivery", "on_the_way" ->
            WarningAmber.copy(alpha = 0.14f) to WarningAmber
        else -> InfoBlue.copy(alpha = 0.12f) to InfoBlue
    }
    Surface(shape = AppShapes.chip, color = bg) {
        Text(
            label,
            color = fg,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = AppSpacing.sm, vertical = AppSpacing.xs)
        )
    }
}

@Composable
fun ScreenTitle(title: String, subtitle: String? = null) {
    Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = InkNavy)
    if (subtitle != null) {
        Spacer(Modifier.height(AppSpacing.xs))
        Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MutedText)
    }
}
