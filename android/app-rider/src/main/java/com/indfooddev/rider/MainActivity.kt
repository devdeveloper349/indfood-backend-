package com.indfooddev.rider

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.indfooddev.core.language.LocaleManager
import com.indfooddev.core.ui.theme.IndFoodTheme
import com.indfooddev.rider.ui.AppRoot

class MainActivity : ComponentActivity() {

    // ApnaMilk ki tarah: saved language (English/Hindi) se hi app khulta hai.
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LocaleManager.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // OpenStreetMap tile server ke liye apna user-agent (lazmi hai)
        org.osmdroid.config.Configuration.getInstance().userAgentValue = packageName
        enableEdgeToEdge()
        setContent {
            IndFoodTheme {
                AppRoot()
            }
        }
    }
}
