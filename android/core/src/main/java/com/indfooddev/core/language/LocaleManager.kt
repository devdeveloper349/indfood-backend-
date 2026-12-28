package com.indfooddev.core.language

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * Pre-login language selection (English / Hindi) — same pattern as
 * ApnaMilk's LocaleManager. The choice is stored on-device before login;
 * each app's MainActivity wraps its base context with the saved locale so
 * Compose string resources (values/ and values-hi/) resolve correctly
 * from the first frame.
 */
object LocaleManager {

    private const val PREFS = "app_prefs"
    private const val KEY_LANGUAGE = "ui_language"

    /** Sirf yeh 2 languages support hain. */
    val supportedLanguages = listOf("en", "hi")

    fun savedLanguage(context: Context): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LANGUAGE, null)

    fun hasSavedLanguage(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains(KEY_LANGUAGE)

    fun setLanguage(context: Context, language: String) {
        val safe = if (language in supportedLanguages) language else "en"
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LANGUAGE, safe)
            .commit()
    }

    fun wrap(context: Context): Context {
        val language = savedLanguage(context) ?: return context
        val locale = Locale.forLanguageTag(language)
        val config = Configuration(context.resources.configuration)
        config.setLocale(locale)
        return context.createConfigurationContext(config)
    }
}
