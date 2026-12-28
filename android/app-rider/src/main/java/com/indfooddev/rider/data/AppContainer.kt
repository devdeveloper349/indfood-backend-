package com.indfooddev.rider.data

import android.content.Context
import com.indfooddev.core.data.AuthRepository
import com.indfooddev.core.network.AuthApi
import com.indfooddev.core.network.NetworkFactory
import com.indfooddev.core.network.OrderApi
import com.indfooddev.core.network.RestaurantApi
import com.indfooddev.core.network.RiderApi
import com.indfooddev.core.storage.DeliveryPrefs
import com.indfooddev.core.storage.TokenStore
import com.indfooddev.rider.BuildConfig

/** Manual DI container (ApnaMilk admin-app style) for the rider app. */
class AppContainer(context: Context) {

    val tokenStore = TokenStore(context.applicationContext)
    val deliveryPrefs = DeliveryPrefs(context.applicationContext)

    private val retrofit = NetworkFactory.createRetrofit(BuildConfig.API_BASE_URL, tokenStore)

    val authApi: AuthApi = retrofit.create(AuthApi::class.java)
    val riderApi: RiderApi = retrofit.create(RiderApi::class.java)
    val orderApi: OrderApi = retrofit.create(OrderApi::class.java)
    val restaurantApi: RestaurantApi = retrofit.create(RestaurantApi::class.java)

    val authRepository = AuthRepository(authApi, null, tokenStore)
}
