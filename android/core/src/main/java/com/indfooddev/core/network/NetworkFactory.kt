package com.indfooddev.core.network

import com.indfooddev.core.storage.TokenStore
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

/**
 * Builds the Retrofit client shared by all 4 apps.
 * Same pattern as ApnaMilk's NetworkModule: OkHttp auth interceptor that
 * attaches the stored Bearer token, generous timeouts so a sleeping
 * Render server (cold start) gets time to wake up.
 * [baseUrl] is the app-module BuildConfig.API_BASE_URL (public HTTPS URL,
 * not a secret) and must end with "/".
 */
object NetworkFactory {

    fun createRetrofit(baseUrl: String, tokenStore: TokenStore): Retrofit {
        val authInterceptor = Interceptor { chain ->
            val token = tokenStore.token()
            val request = if (!token.isNullOrEmpty() && chain.request().header("Authorization") == null) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                chain.request()
            }
            chain.proceed(request)
        }

        val client = OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS)
            .addInterceptor(authInterceptor)
            .build()

        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }
}
