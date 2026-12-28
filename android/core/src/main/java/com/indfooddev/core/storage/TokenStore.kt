package com.indfooddev.core.storage

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Logged-in session (INDFood backend JWT + identity fields).
 * Stored exactly like ApnaMilk's TokenStore: EncryptedSharedPreferences with
 * an Android Keystore-backed AES256-GCM key. Plain SharedPreferences and
 * WebView localStorage are never used for tokens.
 */
data class StoredSession(
    val token: String,
    val userId: String = "",
    val name: String = "",
    val phone: String = "",
    val email: String = "",
    val role: String = "",
    val restaurantId: String = "",
    val riderId: String = ""
)

class TokenStore(context: Context) {

    private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "secure_session",
        MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun save(session: StoredSession) {
        prefs.edit()
            .putString(KEY_TOKEN, session.token)
            .putString(KEY_USER_ID, session.userId)
            .putString(KEY_NAME, session.name)
            .putString(KEY_PHONE, session.phone)
            .putString(KEY_EMAIL, session.email)
            .putString(KEY_ROLE, session.role)
            .putString(KEY_RESTAURANT_ID, session.restaurantId)
            .putString(KEY_RIDER_ID, session.riderId)
            .apply()
    }

    fun token(): String? = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotEmpty() }

    fun hasSession(): Boolean = !token().isNullOrEmpty()

    fun storedSession(): StoredSession? {
        val t = token() ?: return null
        return StoredSession(
            token = t,
            userId = prefs.getString(KEY_USER_ID, "").orEmpty(),
            name = prefs.getString(KEY_NAME, "").orEmpty(),
            phone = prefs.getString(KEY_PHONE, "").orEmpty(),
            email = prefs.getString(KEY_EMAIL, "").orEmpty(),
            role = prefs.getString(KEY_ROLE, "").orEmpty(),
            restaurantId = prefs.getString(KEY_RESTAURANT_ID, "").orEmpty(),
            riderId = prefs.getString(KEY_RIDER_ID, "").orEmpty()
        )
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    private companion object {
        const val KEY_TOKEN = "auth_token"
        const val KEY_USER_ID = "user_id"
        const val KEY_NAME = "user_name"
        const val KEY_PHONE = "user_phone"
        const val KEY_EMAIL = "user_email"
        const val KEY_ROLE = "user_role"
        const val KEY_RESTAURANT_ID = "restaurant_id"
        const val KEY_RIDER_ID = "rider_id"
    }
}
