package com.indfooddev.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Purane apps wali OSRM sadak-route line: restaurant/customer (ya rider/customer)
 * ke beech asal sadakon ke raaste ke points laata hai, taake map par
 * seedhi line ki jagah wahi ghumti hui sadak wali line dikhe.
 * Koi point na mile to khaali list milti hai (caller seedhi line bana lega).
 */
suspend fun fetchOsrmRoutePoints(
    fromLat: Double,
    fromLng: Double,
    toLat: Double,
    toLng: Double
): List<Pair<Double, Double>> = withContext(Dispatchers.IO) {
    var connection: HttpURLConnection? = null
    try {
        val url = "https://router.project-osrm.org/route/v1/driving/" +
            "$fromLng,$fromLat;$toLng,$toLat?overview=full&geometries=geojson"
        connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 12_000
            readTimeout = 12_000
            requestMethod = "GET"
            setRequestProperty("User-Agent", "INDfood-Android")
        }
        if (connection.responseCode !in 200..299) return@withContext emptyList()
        val text = connection.inputStream.bufferedReader().use { it.readText() }
        val coords = JSONObject(text)
            .optJSONArray("routes")?.optJSONObject(0)
            ?.optJSONObject("geometry")?.optJSONArray("coordinates")
            ?: return@withContext emptyList()
        val points = mutableListOf<Pair<Double, Double>>()
        for (i in 0 until coords.length()) {
            val pair = coords.optJSONArray(i) ?: continue
            val lng = pair.optDouble(0)
            val lat = pair.optDouble(1)
            if (lng != 0.0 && lat != 0.0) points.add(lat to lng)
        }
        points
    } catch (e: Exception) {
        emptyList()
    } finally {
        connection?.disconnect()
    }
}
