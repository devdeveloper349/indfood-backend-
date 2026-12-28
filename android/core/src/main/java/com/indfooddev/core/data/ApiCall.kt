package com.indfooddev.core.data

import org.json.JSONObject
import retrofit2.Response
import java.io.IOException

/** Typed API failure with a human-readable message (same shape as ApnaMilk). */
class ApiException(
    val code: String,
    override val message: String,
    val httpCode: Int = 0
) : Exception(message)

/**
 * Unwraps a Retrofit [Response]: returns the body on success, otherwise
 * throws [ApiException] with the backend's message when present
 * (INDFood backend replies use { success, message, ... } JSON).
 */
suspend fun <T> apiCall(block: suspend () -> Response<T>): T {
    val response = try {
        block()
    } catch (e: IOException) {
        throw ApiException("NETWORK_ERROR", e.message ?: "Network error. Server ko jagne mein time lag sakta hai, dobara try karo.", 0)
    }
    if (response.isSuccessful) {
        return response.body()
            ?: throw ApiException("EMPTY_RESPONSE", "Server se khali jawab mila.", response.code())
    }
    var code = "HTTP_${response.code()}"
    var message = response.message()
    runCatching {
        val json = JSONObject(response.errorBody()?.string().orEmpty())
        code = json.optString("code", json.optString("error", code))
        val msg = json.optString("message", "")
        if (msg.isNotBlank()) message = msg
    }
    throw ApiException(code, message, response.code())
}
