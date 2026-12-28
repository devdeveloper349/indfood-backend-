package com.indfooddev.customer.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.indfooddev.core.data.ApiException
import com.indfooddev.core.data.apiCall
import com.indfooddev.core.network.CreateOrderRequest
import com.indfooddev.core.network.CreateOrderResponse
import com.indfooddev.core.network.MenuItemDto
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.PromoDto
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.network.VerifyPaymentRequest
import com.indfooddev.core.storage.StoredSession
import com.indfooddev.customer.data.AppContainer
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class CartItem(val item: MenuItemDto, val qty: Int)

data class CustomerUiState(
    val initialLoading: Boolean = true,
    val session: StoredSession? = null,
    val authBusy: Boolean = false,
    val forgotOtp: String? = null,
    val restaurants: List<RestaurantDto> = emptyList(),
    val loadingRestaurants: Boolean = false,
    val selectedRestaurant: RestaurantDto? = null,
    val loadingMenu: Boolean = false,
    val cart: Map<String, CartItem> = emptyMap(),
    val cartRestaurantId: String? = null,
    val cartRestaurantName: String? = null,
    val pendingCartItem: MenuItemDto? = null,
    val pendingCartRestaurant: RestaurantDto? = null,
    val promoCode: String? = null,
    val promoDiscount: Double = 0.0,
    val promos: List<PromoDto> = emptyList(),
    val orders: List<OrderDto> = emptyList(),
    val loadingOrders: Boolean = false,
    val trackingOrder: OrderDto? = null,
    val lastOrder: OrderDto? = null,
    val placingOrder: Boolean = false,
    val error: String? = null,
    val info: String? = null
) {
    val cartCount: Int get() = cart.values.sumOf { it.qty }
    val cartFoodTotal: Double get() = cart.values.sumOf { (it.item.price ?: 0.0) * it.qty }
}

fun haversineKm(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
    val r = 6371.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLng = Math.toRadians(lng2 - lng1)
    val a = sin(dLat / 2) * sin(dLat / 2) +
        cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
    return 2 * r * atan2(sqrt(a), sqrt(1 - a))
}

class CustomerViewModel(private val container: AppContainer) : ViewModel() {

    var state by mutableStateOf(CustomerUiState())
        private set

    private val prefs get() = container.deliveryPrefs

    /** Screens ke liye public access (address/profile form prefill). */
    val deliveryPrefs: com.indfooddev.core.storage.DeliveryPrefs get() = container.deliveryPrefs

    init {
        val session = container.tokenStore.storedSession()
        state = state.copy(session = session, initialLoading = false)
        if (session != null) {
            loadRestaurants()
            loadOrders()
            loadPromos()
        } else {
            loadRestaurants()
            loadPromos()
        }
    }

    fun clearMessages() {
        state = state.copy(error = null, info = null)
    }

    private fun fail(e: Exception) {
        state = state.copy(
            error = (e as? ApiException)?.message ?: e.message ?: "Kuch gadbad ho gayi, dobara try karo.",
            authBusy = false,
            loadingRestaurants = false,
            loadingMenu = false,
            loadingOrders = false,
            placingOrder = false
        )
    }

    // ------------------------------------------------------------ auth

    fun loginEmail(email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.loginEmail(email, password, "customer")
                onSession(session)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun register(name: String, phone: String, email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.register(name, phone, email, password, "customer")
                onSession(session)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun sendForgotOtp(email: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val resp = container.authRepository.forgotPassword(email)
                state = state.copy(
                    authBusy = false,
                    forgotOtp = resp.otp,
                    info = resp.message ?: "OTP bhej diya gaya hai."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun resetPassword(email: String, otp: String, newPassword: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                container.authRepository.resetPassword(email, otp, newPassword)
                state = state.copy(
                    authBusy = false,
                    forgotOtp = null,
                    info = "Password reset ho gaya. Ab login karo."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun logout() {
        viewModelScope.launch {
            runCatching { container.authRepository.logout() }
            state = state.copy(session = null, orders = emptyList(), trackingOrder = null, lastOrder = null)
            loadRestaurants()
        }
    }

    private fun onSession(session: StoredSession) {
        prefs.saveProfile(session.name, session.phone, session.email)
        state = state.copy(session = session, authBusy = false, info = "Welcome, ${session.name.ifBlank { "dost" }}!")
        loadOrders()
        loadPromos()
    }

    // ------------------------------------------------------------ catalogue

    fun loadRestaurants() {
        if (state.loadingRestaurants) return
        viewModelScope.launch {
            state = state.copy(loadingRestaurants = true, error = null)
            runCatching {
                val resp = apiCall { container.restaurantApi.getRestaurants() }
                state = state.copy(
                    loadingRestaurants = false,
                    restaurants = resp.restaurants.orEmpty()
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun openRestaurant(id: String) {
        viewModelScope.launch {
            state = state.copy(loadingMenu = true, error = null)
            runCatching {
                val resp = apiCall { container.restaurantApi.getRestaurant(id) }
                state = state.copy(loadingMenu = false, selectedRestaurant = resp.restaurant)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadPromos() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.promoApi.activePromos() }
                state = state.copy(promos = resp.promocodes.orEmpty())
            }
        }
    }

    // ------------------------------------------------------------ cart

    fun addToCart(item: MenuItemDto, restaurant: RestaurantDto) {
        val itemId = item.id ?: return
        val existingRest = state.cartRestaurantId
        if (existingRest != null && existingRest != restaurant.id && state.cart.isNotEmpty()) {
            state = state.copy(pendingCartItem = item, pendingCartRestaurant = restaurant)
            return
        }
        putInCart(item, restaurant)
    }

    fun confirmReplaceCart() {
        val item = state.pendingCartItem ?: return
        val rest = state.pendingCartRestaurant ?: return
        state = state.copy(
            cart = emptyMap(),
            cartRestaurantId = null,
            cartRestaurantName = null,
            promoCode = null,
            promoDiscount = 0.0,
            pendingCartItem = null,
            pendingCartRestaurant = null
        )
        putInCart(item, rest)
    }

    fun dismissPendingCart() {
        state = state.copy(pendingCartItem = null, pendingCartRestaurant = null)
    }

    private fun putInCart(item: MenuItemDto, restaurant: RestaurantDto) {
        val itemId = item.id ?: return
        val current = state.cart[itemId]
        val updated = if (current == null) CartItem(item, 1) else current.copy(qty = current.qty + 1)
        state = state.copy(
            cart = state.cart + (itemId to updated),
            cartRestaurantId = restaurant.id,
            cartRestaurantName = restaurant.name
        )
    }

    fun changeQty(itemId: String, delta: Int) {
        val current = state.cart[itemId] ?: return
        val newQty = current.qty + delta
        val newCart = if (newQty <= 0) state.cart - itemId else state.cart + (itemId to current.copy(qty = newQty))
        state = state.copy(
            cart = newCart,
            cartRestaurantId = if (newCart.isEmpty()) null else state.cartRestaurantId,
            cartRestaurantName = if (newCart.isEmpty()) null else state.cartRestaurantName,
            promoCode = if (newCart.isEmpty()) null else state.promoCode,
            promoDiscount = if (newCart.isEmpty()) 0.0 else state.promoDiscount
        )
    }

    fun clearCart() {
        state = state.copy(
            cart = emptyMap(), cartRestaurantId = null, cartRestaurantName = null,
            promoCode = null, promoDiscount = 0.0
        )
    }

    fun reorder(order: OrderDto, onDone: () -> Unit) {
        viewModelScope.launch {
            val restId = order.restaurantId ?: return@launch
            runCatching {
                val resp = apiCall { container.restaurantApi.getRestaurant(restId) }
                val rest = resp.restaurant ?: return@runCatching
                clearCart()
                state = state.copy(selectedRestaurant = rest)
                rest.menu.orEmpty().forEach { menuItem ->
                    val ordered = order.items.orEmpty().firstOrNull { it.id == menuItem.id }
                    if (ordered != null && menuItem.isAvailable != false) {
                        repeat(ordered.quantity ?: 1) { putInCart(menuItem, rest) }
                    }
                }
                onDone()
            }.onFailure { fail(it as Exception) }
        }
    }

    // ------------------------------------------------------------ promo + order

    fun applyPromo(code: String, phone: String, email: String) {
        viewModelScope.launch {
            state = state.copy(error = null)
            runCatching {
                val resp = apiCall {
                    container.promoApi.applyPromo(
                        com.indfooddev.core.network.PromoApplyRequest(
                            code = code.trim().uppercase(),
                            customerPhone = phone.takeLast(10),
                            customerEmail = email.ifBlank { null },
                            cartTotal = state.cartFoodTotal
                        )
                    )
                }
                if (resp.success == true) {
                    state = state.copy(
                        promoCode = code.trim().uppercase(),
                        promoDiscount = resp.discount ?: 0.0,
                        info = "Coupon lag gaya: ${resp.code ?: code}"
                    )
                } else {
                    state = state.copy(error = resp.message ?: "Coupon nahi laga.")
                }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun removePromo() {
        state = state.copy(promoCode = null, promoDiscount = 0.0)
    }

    fun setPromo(code: String) {
        state = state.copy(promoCode = code.uppercase(), info = "$code checkout par apply hoga — Apply dabana yaad rakhna.")
    }

    fun placeOrder(
        name: String,
        phone: String,
        address: String,
        lat: Double?,
        lng: Double?,
        distanceKm: Double?,
        paymentUi: String,
        onOnline: (CreateOrderResponse) -> Unit,
        onCod: (OrderDto) -> Unit
    ) {
        // Login-free guest order: session na ho to bhi order jayega,
        // backend phone se guest customer bana kar token dega.
        val session = state.session
        val restId = state.cartRestaurantId ?: run {
            state = state.copy(error = "Cart khaali hai.")
            return
        }
        val cleanPhone = phone.filter { it.isDigit() }.takeLast(10)
        viewModelScope.launch {
            state = state.copy(placingOrder = true, error = null)
            runCatching {
                val idempotencyKey = "idem_${System.currentTimeMillis()}_${UUID.randomUUID()}"
                val resp = apiCall {
                    container.orderApi.createOrder(
                        idempotencyKey = idempotencyKey,
                        body = CreateOrderRequest(
                            idempotencyKey = idempotencyKey,
                            customerId = session?.userId?.ifBlank { null } ?: "cust_$cleanPhone",
                            customerName = name.ifBlank { session?.name.orEmpty() }.ifBlank { "Customer" },
                            customerPhone = cleanPhone,
                            restaurantId = restId,
                            items = state.cart.values.map { cartItem ->
                                com.indfooddev.core.network.OrderItemRequest(
                                    id = cartItem.item.id,
                                    name = cartItem.item.name.orEmpty(),
                                    price = cartItem.item.price ?: 0.0,
                                    quantity = cartItem.qty
                                )
                            },
                            deliveryAddress = address,
                            customerLat = lat,
                            customerLng = lng,
                            distanceKm = distanceKm,
                            paymentMethod = if (paymentUi == "COD") "COD" else "ONLINE",
                            promoCode = state.promoCode
                        )
                    )
                }
                if (resp.success != true) {
                    throw ApiException("ORDER_FAILED", resp.message ?: "Order fail ho gaya.", 0)
                }
                // Backend may rotate the customer token on order create.
                if (!resp.customerToken.isNullOrBlank() && state.session == null) {
                    val issued = container.authRepository.saveIssuedSession(
                        token = resp.customerToken,
                        userId = resp.order?.customerId ?: "cust_$cleanPhone",
                        name = name.ifBlank { resp.order?.customerName.orEmpty() },
                        phone = cleanPhone,
                        role = "customer",
                        riderId = ""
                    )
                    state = state.copy(session = issued)
                } else {
                    container.authRepository.updateToken(resp.customerToken)
                }
                prefs.saveProfile(name, cleanPhone, session?.email.orEmpty())
                loadOrders()
                state = state.copy(placingOrder = false, lastOrder = resp.order)
                if (paymentUi == "COD") {
                    val order = resp.order ?: throw ApiException("ORDER_FAILED", "Order jawab khaali mila.", 0)
                    finishClearedCart()
                    onCod(order)
                } else {
                    onOnline(resp)
                }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun verifyPayment(orderId: String, razorpayOrderId: String, paymentId: String, signature: String, onDone: (OrderDto?) -> Unit) {
        viewModelScope.launch {
            state = state.copy(placingOrder = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.orderApi.verifyPayment(
                        VerifyPaymentRequest(orderId, razorpayOrderId, paymentId, signature)
                    )
                }
                state = state.copy(placingOrder = false, lastOrder = resp.order ?: state.lastOrder)
                finishClearedCart()
                loadOrders()
                onDone(resp.order ?: state.lastOrder)
            }.onFailure {
                state = state.copy(placingOrder = false)
                fail(it as Exception)
                onDone(null)
            }
        }
    }

    fun cancelUnpaid(orderId: String) {
        viewModelScope.launch {
            runCatching {
                apiCall { container.orderApi.cancelUnpaid(com.indfooddev.core.network.OrderIdRequest(orderId)) }
            }
            state = state.copy(placingOrder = false, info = "Online payment cancel — order cancel kar diya, cart mehfooz hai.")
        }
    }

    private fun finishClearedCart() {
        state = state.copy(
            cart = emptyMap(), cartRestaurantId = null, cartRestaurantName = null,
            promoCode = null, promoDiscount = 0.0
        )
    }

    // ------------------------------------------------------------ orders

    fun loadOrders() {
        if (state.session == null) return
        viewModelScope.launch {
            state = state.copy(loadingOrders = true, error = null)
            runCatching {
                val resp = apiCall { container.orderApi.listOrders(emptyMap()) }
                val sorted = resp.orders.orEmpty().sortedByDescending { it.createdAt.orEmpty() }
                state = state.copy(loadingOrders = false, orders = sorted)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadTracking(orderId: String) {
        viewModelScope.launch {
            runCatching {
                val userId = state.session?.userId?.ifBlank { null }
                    ?: prefs.phone.ifBlank { null }
                val resp = apiCall {
                    container.orderApi.getOrder(
                        id = orderId,
                        customerId = userId,
                        customerIdHeader = userId,
                        userIdHeader = userId
                    )
                }
                resp.order?.let { state = state.copy(trackingOrder = it) }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun findCachedOrder(orderId: String): OrderDto? =
        state.orders.firstOrNull { it.orderId == orderId } ?: state.lastOrder?.takeIf { it.orderId == orderId }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(CustomerViewModel::class.java))
            return CustomerViewModel(container) as T
        }
    }
}
