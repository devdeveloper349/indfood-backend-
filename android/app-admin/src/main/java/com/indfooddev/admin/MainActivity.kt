package com.indfooddev.admin

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.indfooddev.core.ui.theme.IndFoodTheme
import com.indfooddev.admin.ui.AppRoot

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            IndFoodTheme {
                AppRoot()
            }
        }
    }
}
