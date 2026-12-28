package com.indfooddev.admin.data

import android.content.Context
import com.indfooddev.core.data.AuthRepository
import com.indfooddev.core.network.AdminApi
import com.indfooddev.core.network.AuthApi
import com.indfooddev.core.network.NetworkFactory
import com.indfooddev.core.network.OrderApi
import com.indfooddev.core.network.RestaurantApi
import com.indfooddev.core.storage.TokenStore
import com.indfooddev.admin.BuildConfig

/** Manual DI container (ApnaMilk admin-app style) for the admin app. */
class AppContainer(context: Context) {

    val tokenStore = TokenStore(context.applicationContext)

    private val retrofit = NetworkFactory.createRetrofit(BuildConfig.API_BASE_URL, tokenStore)

    val authApi: AuthApi = retrofit.create(AuthApi::class.java)
    val adminApi: AdminApi = retrofit.create(AdminApi::class.java)
    val orderApi: OrderApi = retrofit.create(OrderApi::class.java)
    val restaurantApi: RestaurantApi = retrofit.create(RestaurantApi::class.java)

    val authRepository = AuthRepository(authApi, adminApi, tokenStore)
}
