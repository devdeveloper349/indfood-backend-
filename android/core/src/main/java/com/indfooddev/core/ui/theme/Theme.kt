package com.indfooddev.core.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.indfooddev.core.R

// INDFood brand tokens carried over from the old web UI
// (--brand-primary #F36B45, dark navy #0F172A), expressed as Compose tokens
// the same way ApnaMilk keeps its brand/design tokens in one place.
val BrandOrange = Color(0xFFF36B45)
val BrandOrangeDark = Color(0xFFD9542E)
val BrandOrangeLight = Color(0xFFFFF2EE)
val InkNavy = Color(0xFF0F172A)
val InkSoft = Color(0xFF1E293B)
val MutedText = Color(0xFF64748B)
val CardBorder = Color(0xFFF1F5F9)
val SuccessGreen = Color(0xFF10B981)
val WarningAmber = Color(0xFFF59E0B)
val DangerRed = Color(0xFFEF4444)
val InfoBlue = Color(0xFF2563EB)

/** Design tokens — single source of truth for spacing/shapes (same idea as ApnaMilk). */
object AppSpacing {
    val xs = 4.dp
    val sm = 8.dp
    val md = 16.dp
    val lg = 24.dp
    val xl = 32.dp
}

object AppShapes {
    val field = RoundedCornerShape(18.dp)
    val button = RoundedCornerShape(percent = 50) // pill — claymorphism gol buttons
    val card = RoundedCornerShape(28.dp) // bara gol kona — claymorphism cards
    val chip = RoundedCornerShape(50.dp)
    val clayIcon = RoundedCornerShape(18.dp) // squircle icon badge
}

/** Claymorphism pastel rangon ke jode: container (halka) + icon tint (gehera, saaf dikhe). */
data class ClayColors(val container: Color, val tint: Color)

object ClayPalette {
    val peach = ClayColors(Color(0xFFFFE8D9), Color(0xFF9A3412))
    val rose = ClayColors(Color(0xFFFFE0E6), Color(0xFF9F1239))
    val amber = ClayColors(Color(0xFFFFF3C4), Color(0xFF92400E))
    val mint = ClayColors(Color(0xFFD9F7E8), Color(0xFF065F46))
    val lavender = ClayColors(Color(0xFFE9E4FF), Color(0xFF5B21B6))
    val sky = ClayColors(Color(0xFFDBF0FF), Color(0xFF075985))
    val cream = ClayColors(Color(0xFFFFF2EE), BrandOrangeDark)
    val butter = ClayColors(Color(0xFFFFF8E1), Color(0xFFB45309))
}

val BrandGradient = Brush.linearGradient(
    colors = listOf(BrandOrange, BrandOrangeDark, InkNavy)
)

private val LightColors = lightColorScheme(
    primary = BrandOrange,
    onPrimary = Color.White,
    primaryContainer = BrandOrangeLight,
    onPrimaryContainer = BrandOrangeDark,
    secondary = WarningAmber,
    onSecondary = Color.White,
    background = Color(0xFFFBFBFD),
    onBackground = InkNavy,
    surface = Color.White,
    onSurface = InkNavy,
    surfaceVariant = Color(0xFFF8FAFC),
    outline = Color(0xFFE2E8F0),
    error = DangerRed
)

/** Purane apps wala Plus Jakarta Sans font — saari screens isi mein. */
val JakartaSans = FontFamily(
    Font(R.font.plus_jakarta_regular, FontWeight.Normal),
    Font(R.font.plus_jakarta_medium, FontWeight.Medium),
    Font(R.font.plus_jakarta_semibold, FontWeight.SemiBold),
    Font(R.font.plus_jakarta_bold, FontWeight.Bold),
    Font(R.font.plus_jakarta_extrabold, FontWeight.ExtraBold),
    Font(R.font.plus_jakarta_extrabold_italic, FontWeight.ExtraBold, FontStyle.Italic)
)

private val BaseTypography = Typography()
private val IndFoodTypography = Typography(
    headlineLarge = BaseTypography.headlineLarge.copy(fontFamily = JakartaSans),
    headlineMedium = BaseTypography.headlineMedium.copy(fontFamily = JakartaSans),
    headlineSmall = BaseTypography.headlineSmall.copy(fontFamily = JakartaSans),
    titleLarge = BaseTypography.titleLarge.copy(fontFamily = JakartaSans),
    titleMedium = BaseTypography.titleMedium.copy(fontFamily = JakartaSans),
    titleSmall = BaseTypography.titleSmall.copy(fontFamily = JakartaSans),
    bodyLarge = BaseTypography.bodyLarge.copy(fontFamily = JakartaSans),
    bodyMedium = BaseTypography.bodyMedium.copy(fontFamily = JakartaSans),
    bodySmall = BaseTypography.bodySmall.copy(fontFamily = JakartaSans),
    labelLarge = BaseTypography.labelLarge.copy(fontFamily = JakartaSans),
    labelMedium = BaseTypography.labelMedium.copy(fontFamily = JakartaSans),
    labelSmall = BaseTypography.labelSmall.copy(fontFamily = JakartaSans)
)

@Composable
fun IndFoodTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LightColors, typography = IndFoodTypography, content = content)
}
