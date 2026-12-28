package com.indfooddev.core.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import com.indfooddev.core.ui.theme.AppSpacing
import com.indfooddev.core.ui.theme.MutedText

/**
 * Pehla screen (ApnaMilk jaisa): user apni language choose karega —
 * English ya हिन्दी. Choice save ho jati hai aur app usi language mein khulta hai.
 */
@Composable
fun LanguageSelectionScreen(
    currentLanguage: String? = null,
    onSelect: (String) -> Unit
) {
    var selected by remember(currentLanguage) { mutableStateOf(currentLanguage ?: "en") }

    Column(modifier = Modifier.fillMaxSize()) {
        BrandHeader(
            title = "Choose your language",
            subtitle = "अपनी भाषा चुनें — English / हिन्दी"
        )
        Column(
            modifier = Modifier.padding(AppSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(AppSpacing.sm)
        ) {
            Text("App kis language mein chalega?", fontWeight = FontWeight.Bold)
            Text("Choose the language for the app. Yeh choice phone mein save ho jayegi.", color = MutedText)

            LanguageOption(
                code = "en",
                title = "English",
                subtitle = "Continue in English",
                selected = selected == "en"
            ) { selected = "en" }

            LanguageOption(
                code = "hi",
                title = "हिन्दी (Hindi)",
                subtitle = "हिन्दी में जारी रखें",
                selected = selected == "hi"
            ) { selected = "hi" }

            Spacer(Modifier.height(AppSpacing.md))
            PrimaryButton(
                text = if (selected == "hi") "जारी रखें" else "Continue",
                onClick = { onSelect(selected) }
            )
            Text(
                "Baad mein language badalni ho to app dobara kholne par pehle yeh screen aayegi jab tak choice save na ho.",
                color = MutedText
            )
        }
    }
}

@Composable
private fun LanguageOption(
    code: String,
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    PremiumCard(modifier = Modifier.clickable { onClick() }) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            RadioButton(selected = selected, onClick = onClick)
            Column(modifier = Modifier.padding(start = AppSpacing.sm)) {
                Text(title, fontWeight = FontWeight.Bold)
                Text(subtitle, color = MutedText)
            }
        }
    }
}
