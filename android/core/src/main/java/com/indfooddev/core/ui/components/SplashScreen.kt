package com.indfooddev.core.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.indfooddev.core.ui.theme.BrandGradient
import com.indfooddev.core.ui.theme.AppSpacing

/**
 * Purane apps jaisa brand splash: full-screen image (rider) ya
 * orange-to-navy gradient par logo + app naam. Thodi der dikhta hai,
 * phir language/login flow aata hai (ApnaMilk splash pattern).
 */
@Composable
fun IndFoodSplash(
    title: String,
    subtitle: String,
    logoRes: Int? = null,
    backgroundImageRes: Int? = null
) {
    if (backgroundImageRes != null) {
        Image(
            painter = painterResource(backgroundImageRes),
            contentDescription = title,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize()
        )
        return
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(BrandGradient),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.padding(AppSpacing.lg)
        ) {
            if (logoRes != null) {
                Box(
                    modifier = Modifier
                        .size(110.dp)
                        .shadow(14.dp, RoundedCornerShape(28.dp))
                        .clip(RoundedCornerShape(28.dp))
                        .background(Color.White),
                    contentAlignment = Alignment.Center
                ) {
                    Image(
                        painter = painterResource(logoRes),
                        contentDescription = "INDfood logo",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .size(92.dp)
                            .padding(8.dp)
                    )
                }
            } else {
                Text("INDfood", color = Color.White, fontSize = 42.sp, fontWeight = FontWeight.Black)
            }
            Spacer(Modifier.height(AppSpacing.md))
            Text(title, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(AppSpacing.xs))
            Text(subtitle, color = Color.White.copy(alpha = 0.85f), fontSize = 14.sp)
            Spacer(Modifier.height(AppSpacing.lg))
            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(28.dp))
        }
        Text(
            "Order • Enjoy • Smile",
            color = Color.White.copy(alpha = 0.8f),
            fontSize = 12.sp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = AppSpacing.lg)
        )
    }
}
