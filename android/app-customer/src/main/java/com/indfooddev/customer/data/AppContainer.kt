package com.indfooddev.customer.data

import android.content.Context
import com.indfooddev.core.data.AuthRepository
import com.indfooddev.core.network.AuthApi
import com.indfooddev.core.network.NetworkFactory
import com.indfooddev.core.network.OrderApi
import com.indfooddev.core.network.PromoApi
import com.indfooddev.core.network.RestaurantApi
import com.indfooddev.core.storage.DeliveryPrefs
import com.indfooddev.core.storage.TokenStore
import com.indfooddev.customer.BuildConfig

/** Manual DI container (ApnaMilk admin-app style): one place that wires
 *  TokenStore + Retrofit APIs + repositories for this app. */
class AppContainer(context: Context) {

    val tokenStore = TokenStore(context.applicationContext)
    val deliveryPrefs = DeliveryPrefs(context.applicationContext)

    private val retrofit = NetworkFactory.createRetrofit(BuildConfig.API_BASE_URL, tokenStore)

    val authApi: AuthApi = retrofit.create(AuthApi::class.java)
    val restaurantApi: RestaurantApi = retrofit.create(RestaurantApi::class.java)
    val orderApi: OrderApi = retrofit.create(OrderApi::class.java)
    val promoApi: PromoApi = retrofit.create(PromoApi::class.java)

    val authRepository = AuthRepository(authApi, null, tokenStore)
}
