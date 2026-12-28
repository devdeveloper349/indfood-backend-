package com.indfooddev.restaurant.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.indfooddev.core.data.ApiException
import com.indfooddev.core.data.apiCall
import com.indfooddev.core.network.AddMenuItemRequest
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.RegisterRestaurantRequest
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.network.ToggleMenuRequest
import com.indfooddev.core.network.ToggleRestaurantRequest
import com.indfooddev.core.network.UpdateLocationRequest
import com.indfooddev.core.storage.StoredSession
import com.indfooddev.restaurant.data.AppContainer
import kotlinx.coroutines.launch

data class RestaurantUiState(
    val initialLoading: Boolean = true,
    val session: StoredSession? = null,
    val authBusy: Boolean = false,
    val forgotOtp: String? = null,
    val restaurant: RestaurantDto? = null,
    val resolvingRestaurant: Boolean = false,
    val restaurantResolved: Boolean = false,
    val orders: List<OrderDto> = emptyList(),
    val loadingOrders: Boolean = false,
    val actionBusy: Boolean = false,
    val newOrderPopupId: String? = null,
    val error: String? = null,
    val info: String? = null
) {
    val isApproved: Boolean
        get() {
            val r = restaurant ?: return false
            val status = r.verificationStatus?.uppercase()
            return status == "APPROVED" || r.isApproved == true || status == null
        }

    val activeOrders: List<OrderDto>
        get() = orders.filter { it.status() != "DELIVERED" && it.status() != "CANCELLED" }
}

class RestaurantViewModel(private val container: AppContainer) : ViewModel() {

    var state by mutableStateOf(RestaurantUiState())
        private set

    private val alertedOrderIds = mutableSetOf<String>()
    private var ordersLoadedOnce = false

    /** Screens ke liye saved restaurant id/phone (login-free flow). */
    val deliveryPrefs: com.indfooddev.core.storage.DeliveryPrefs get() = container.deliveryPrefs

    init {
        val session = container.tokenStore.storedSession()
        state = state.copy(session = session, initialLoading = false)
        if (session != null || container.deliveryPrefs.restaurantId.isNotBlank() || container.deliveryPrefs.phone.isNotBlank()) {
            resolveRestaurant()
        } else {
            // Pehli baar: seedha registration/KYC form (login nahi)
            state = state.copy(restaurantResolved = true, restaurant = null)
        }
    }

    fun clearMessages() {
        state = state.copy(error = null, info = null)
    }

    private fun fail(e: Exception) {
        state = state.copy(
            error = (e as? ApiException)?.message ?: e.message ?: "Kuch gadbad ho gayi, dobara try karo.",
            authBusy = false,
            loadingOrders = false,
            resolvingRestaurant = false,
            actionBusy = false
        )
    }

    // ------------------------------------------------------------ auth

    fun loginEmail(email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.loginEmail(email, password, "restaurant")
                onSession(session)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun register(name: String, phone: String, email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.register(name, phone, email, password, "restaurant")
                onSession(session)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun sendForgotOtp(email: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val resp = container.authRepository.forgotPassword(email)
                state = state.copy(authBusy = false, forgotOtp = resp.otp, info = resp.message ?: "OTP bhej diya gaya hai.")
            }.onFailure { fail(it as Exception) }
        }
    }

    fun resetPassword(email: String, otp: String, newPassword: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                container.authRepository.resetPassword(email, otp, newPassword)
                state = state.copy(authBusy = false, forgotOtp = null, info = "Password reset ho gaya. Ab login karo.")
            }.onFailure { fail(it as Exception) }
        }
    }

    fun logout() {
        viewModelScope.launch {
            runCatching { container.authRepository.logout() }
            container.deliveryPrefs.restaurantId = ""
            alertedOrderIds.clear()
            ordersLoadedOnce = false
            state = state.copy(
                session = null, restaurant = null, restaurantResolved = true,
                orders = emptyList(), newOrderPopupId = null
            )
        }
    }

    private fun onSession(session: StoredSession) {
        state = state.copy(session = session, authBusy = false, restaurantResolved = false, restaurant = null)
        resolveRestaurant()
    }

    // ------------------------------------------------------------ restaurant resolution

    fun resolveRestaurant() {
        val knownId = state.session?.restaurantId?.ifBlank { null }
            ?: container.deliveryPrefs.restaurantId.ifBlank { null }
        val knownPhone = state.session?.phone?.ifBlank { null }
            ?: container.deliveryPrefs.phone.ifBlank { null }
        val knownEmail = state.session?.email?.ifBlank { null }
            ?: container.deliveryPrefs.email.ifBlank { null }
        if (knownId == null && knownPhone == null && knownEmail == null) {
            state = state.copy(restaurantResolved = true, restaurant = null)
            return
        }
        if (state.resolvingRestaurant) return
        viewModelScope.launch {
            state = state.copy(resolvingRestaurant = true, error = null)
            runCatching {
                var restaurant: RestaurantDto? = null
                if (!knownId.isNullOrBlank()) {
                    val resp = apiCall { container.restaurantApi.getRestaurant(knownId) }
                    restaurant = mergeRestaurant(resp.restaurant)
                }
                if (restaurant == null) {
                    val listResp = apiCall { container.restaurantApi.getRestaurants() }
                    val match = listResp.restaurants.orEmpty().firstOrNull { r ->
                        (knownId != null && r.id == knownId) ||
                            (knownPhone != null && r.phone?.takeLast(10) == knownPhone.takeLast(10)) ||
                            (knownEmail != null && r.ownerEmail?.equals(knownEmail, ignoreCase = true) == true)
                    }
                    val matchId = match?.id
                    if (matchId != null) {
                        val detail = apiCall { container.restaurantApi.getRestaurant(matchId) }
                        restaurant = mergeRestaurant(detail.restaurant ?: match)
                    }
                }
                state = state.copy(
                    resolvingRestaurant = false,
                    restaurantResolved = true,
                    restaurant = mergeRestaurant(restaurant)
                )
                if (restaurant != null) loadOrders()
            }.onFailure {
                state = state.copy(resolvingRestaurant = false, restaurantResolved = true)
                fail(it as Exception)
            }
        }
    }

    /**
     * Naye restaurant object se purana verification status kabhi na khoye —
     * rider wale glitch ki tarah dashboard se wapas verification screen
     * na khule, isliye khaali fields purane object se bhar jate hain.
     */
    private fun mergeRestaurant(newR: RestaurantDto?): RestaurantDto? {
        val old = state.restaurant
        if (newR == null) return old
        if (old == null) return newR
        return newR.copy(
            verificationStatus = newR.verificationStatus ?: old.verificationStatus,
            isApproved = newR.isApproved ?: old.isApproved,
            rejectionReason = newR.rejectionReason ?: old.rejectionReason,
            commissionPercent = newR.commissionPercent ?: old.commissionPercent,
            phone = newR.phone ?: old.phone,
            ownerEmail = newR.ownerEmail ?: old.ownerEmail,
            ownerName = newR.ownerName ?: old.ownerName,
            fssaiNumber = newR.fssaiNumber ?: old.fssaiNumber,
            menu = newR.menu ?: old.menu,
            walletBalance = newR.walletBalance ?: old.walletBalance
        )
    }

    fun refreshRestaurant() {
        val id = state.restaurant?.id ?: run {
            resolveRestaurant()
            return
        }
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.restaurantApi.getRestaurant(id) }
                state = state.copy(restaurant = mergeRestaurant(resp.restaurant))
            }.onFailure { fail(it as Exception) }
        }
    }

    fun registerRestaurant(request: RegisterRestaurantRequest) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.restaurantApi.registerRestaurant(request) }
                // Backend fresh token deta hai restaurantId ke saath — login-free session banao.
                resp.restaurant?.id?.let { container.deliveryPrefs.restaurantId = it }
                container.deliveryPrefs.saveProfile(
                    resp.user?.name ?: request.ownerName ?: request.name,
                    request.phone,
                    request.ownerEmail
                )
                val issuedSession = container.authRepository.saveIssuedSession(
                    token = resp.token,
                    userId = resp.user?.id.orEmpty(),
                    name = resp.user?.name ?: request.name,
                    phone = request.phone,
                    email = resp.user?.email ?: request.ownerEmail.orEmpty(),
                    role = "restaurant",
                    restaurantId = resp.restaurant?.id.orEmpty()
                )
                state = state.copy(
                    actionBusy = false,
                    session = issuedSession ?: state.session,
                    restaurant = mergeRestaurant(resp.restaurant),
                    restaurantResolved = true,
                    info = resp.message ?: "Restaurant submit ho gaya — verification pending hai."
                )
                if (resp.restaurant?.id != null) {
                    refreshRestaurant()
                    loadOrders()
                }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun toggleOpen() {
        val restaurantId = state.restaurant?.id ?: return
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.restaurantApi.toggleStatus(ToggleRestaurantRequest(restaurantId))
                }
                val open = resp.isOpen ?: !(state.restaurant?.isOpen ?: false)
                state = state.copy(
                    actionBusy = false,
                    restaurant = state.restaurant?.copy(isOpen = open),
                    info = resp.message ?: if (open) "Restaurant ONLINE hai." else "Restaurant OFFLINE hai."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun updateLocation(lat: Double, lng: Double, address: String?) {
        val restaurantId = state.restaurant?.id ?: return
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.restaurantApi.updateLocation(
                        UpdateLocationRequest(restaurantId, lat, lng, address)
                    )
                }
                state = state.copy(
                    actionBusy = false,
                    restaurant = mergeRestaurant(resp.restaurant),
                    info = resp.message ?: "Shop location update ho gayi."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    // ------------------------------------------------------------ orders

    fun loadOrders() {
        val restaurantId = state.restaurant?.id ?: return
        if (state.loadingOrders) return
        viewModelScope.launch {
            state = state.copy(loadingOrders = true)
            runCatching {
                val resp = apiCall {
                    container.orderApi.listOrders(mapOf("restaurantId" to restaurantId))
                }
                val orders = resp.orders.orEmpty().sortedByDescending { it.createdAt.orEmpty() }
                // New PLACED orders (not seen before) trigger the popup alert.
                val placedIds = orders.filter { it.status() == "PLACED" }.mapNotNull { it.orderId }.toSet()
                var popupId: String? = null
                if (ordersLoadedOnce) {
                    val fresh = placedIds - alertedOrderIds
                    if (fresh.isNotEmpty()) popupId = fresh.first()
                }
                alertedOrderIds.addAll(placedIds)
                ordersLoadedOnce = true
                state = state.copy(
                    loadingOrders = false,
                    orders = orders,
                    newOrderPopupId = popupId ?: state.newOrderPopupId
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun dismissNewOrderPopup() {
        state.newOrderPopupId?.let { alertedOrderIds.add(it) }
        state = state.copy(newOrderPopupId = null)
    }

    fun acceptOrder(orderId: String) {
        updateStatus(orderId, "ACCEPTED")
    }

    fun rejectOrder(orderId: String) {
        updateStatus(orderId, "CANCELLED")
    }

    fun markReady(orderId: String) {
        updateStatus(orderId, "READY_FOR_PICKUP")
    }

    private fun updateStatus(orderId: String, status: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.orderApi.updateOrderStatus(
                        com.indfooddev.core.network.OrderStatusRequest(orderId, status)
                    )
                }
                state = state.copy(actionBusy = false, info = resp.message)
                if (state.newOrderPopupId == orderId) dismissNewOrderPopup()
                loadOrders()
                resp.order?.let { merged ->
                    state = state.copy(
                        orders = state.orders.map { if (it.orderId == merged.orderId) merged else it }
                    )
                }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun handover(orderId: String, pickupCode: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.orderApi.handover(
                        com.indfooddev.core.network.HandoverRequest(orderId, pickupCode.trim())
                    )
                }
                state = state.copy(actionBusy = false, info = resp.message ?: "Order rider ko handover ho gaya.")
                if (state.newOrderPopupId == orderId) dismissNewOrderPopup()
                loadOrders()
            }.onFailure { fail(it as Exception) }
        }
    }

    // ------------------------------------------------------------ menu

    fun addMenuItem(request: AddMenuItemRequest) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.restaurantApi.addMenuItem(request) }
                state = state.copy(actionBusy = false, info = resp.message ?: "Dish add ho gayi.")
                refreshRestaurant()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun toggleMenuItem(itemId: String) {
        val restaurantId = state.restaurant?.id ?: return
        viewModelScope.launch {
            runCatching {
                apiCall {
                    container.restaurantApi.toggleMenuItem(ToggleMenuRequest(restaurantId, itemId))
                }
                refreshRestaurant()
            }.onFailure { fail(it as Exception) }
        }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(RestaurantViewModel::class.java))
            return RestaurantViewModel(container) as T
        }
    }
}
