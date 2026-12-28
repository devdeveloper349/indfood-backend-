package com.indfooddev.core.storage

import android.content.Context

/**
 * Non-sensitive local profile/address cache (name, phone, delivery address,
 * coordinates). Tokens never go here — those live in [TokenStore] only.
 */
class DeliveryPrefs(context: Context) {

    private val prefs = context.getSharedPreferences("delivery_prefs", Context.MODE_PRIVATE)

    var name: String
        get() = prefs.getString("name", "").orEmpty()
        set(v) = prefs.edit().putString("name", v).apply()

    var phone: String
        get() = prefs.getString("phone", "").orEmpty()
        set(v) = prefs.edit().putString("phone", v).apply()

    var email: String
        get() = prefs.getString("email", "").orEmpty()
        set(v) = prefs.edit().putString("email", v).apply()

    /** Restaurant app: submit ki hui application ka restaurant id (login ke baghair dobara khulne par kaam aayega). */
    var restaurantId: String
        get() = prefs.getString("restaurant_id", "").orEmpty()
        set(v) = prefs.edit().putString("restaurant_id", v).apply()

    var address: String
        get() = prefs.getString("address", "").orEmpty()
        set(v) = prefs.edit().putString("address", v).apply()

    var addressTag: String
        get() = prefs.getString("address_tag", "Home").orEmpty()
        set(v) = prefs.edit().putString("address_tag", v).apply()

    /** Lat/lng packed as "lat,lng"; empty when not set yet. */
    var coords: String
        get() = prefs.getString("coords", "").orEmpty()
        set(v) = prefs.edit().putString("coords", v).apply()

    fun coordsPair(): Pair<Double, Double>? {
        val parts = coords.split(",")
        if (parts.size != 2) return null
        val lat = parts[0].toDoubleOrNull() ?: return null
        val lng = parts[1].toDoubleOrNull() ?: return null
        return lat to lng
    }

    fun saveAddress(address: String, lat: Double?, lng: Double?, tag: String = addressTag) {
        this.address = address
        this.addressTag = tag
        if (lat != null && lng != null) coords = "$lat,$lng"
    }

    fun saveProfile(name: String?, phone: String?, email: String?) {
        if (!name.isNullOrBlank()) this.name = name
        if (!phone.isNullOrBlank()) this.phone = phone
        if (!email.isNullOrBlank()) this.email = email
    }
}
