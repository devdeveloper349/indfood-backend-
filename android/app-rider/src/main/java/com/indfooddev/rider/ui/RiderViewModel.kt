package com.indfooddev.rider.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.indfooddev.core.data.ApiException
import com.indfooddev.core.data.apiCall
import com.indfooddev.core.network.KycSubmitRequest
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.OrderResponse
import com.indfooddev.core.network.RiderActionRequest
import com.indfooddev.core.network.RiderDto
import com.indfooddev.core.network.RiderMetricsDto
import com.indfooddev.core.network.SettingsDto
import com.indfooddev.core.network.ShiftActionRequest
import com.indfooddev.core.network.ShiftDto
import com.indfooddev.core.network.ToggleDutyRequest
import com.indfooddev.core.network.VerifyOtpRequest
import com.indfooddev.core.network.asAssignedRider
import com.indfooddev.core.storage.StoredSession
import com.indfooddev.rider.data.AppContainer
import kotlinx.coroutines.launch

data class RiderUiState(
    val initialLoading: Boolean = true,
    val session: StoredSession? = null,
    val authBusy: Boolean = false,
    val forgotOtp: String? = null,
    val rider: RiderDto? = null,
    val kycResolved: Boolean = false,
    val kycLoading: Boolean = false,
    val metrics: RiderMetricsDto? = null,
    val availableOrders: List<OrderDto> = emptyList(),
    val activeOrder: OrderDto? = null,
    val myOrders: List<OrderDto> = emptyList(),
    val loadingTrips: Boolean = false,
    val shifts: List<ShiftDto> = emptyList(),
    val settings: SettingsDto? = null,
    val dutyOn: Boolean = false,
    val actionBusy: Boolean = false,
    val codQrInfo: OrderResponse? = null,
    val codQrOrderId: String? = null,
    val lastKnownLat: Double? = null,
    val lastKnownLng: Double? = null,
    val error: String? = null,
    val info: String? = null
) {
    val kycStatus: String get() = rider?.kycStatus?.uppercase() ?: "NOT_SUBMITTED"
    val effectiveRiderId: String
        get() = rider?.effectiveId()?.ifBlank { null }
            ?: session?.riderId?.ifBlank { null }
            ?: session?.userId.orEmpty()
}

class RiderViewModel(private val container: AppContainer) : ViewModel() {

    var state by mutableStateOf(RiderUiState())
        private set

    /** Screens ke liye saved phone/name (login-free flow). */
    val deliveryPrefs: com.indfooddev.core.storage.DeliveryPrefs get() = container.deliveryPrefs

    init {
        val session = container.tokenStore.storedSession()
        state = state.copy(session = session, initialLoading = false)
        if (session != null || container.deliveryPrefs.phone.isNotBlank()) {
            loadKyc()
        } else {
            // Pehli baar: seedha KYC wizard (login nahi)
            state = state.copy(kycResolved = true, rider = null)
        }
    }

    fun clearMessages() {
        state = state.copy(error = null, info = null)
    }

    private fun fail(e: Exception) {
        state = state.copy(
            error = (e as? ApiException)?.message ?: e.message ?: "Kuch gadbad ho gayi, dobara try karo.",
            authBusy = false,
            kycLoading = false,
            loadingTrips = false,
            actionBusy = false
        )
    }

    fun setLastKnown(lat: Double?, lng: Double?) {
        state = state.copy(lastKnownLat = lat, lastKnownLng = lng)
    }

    // ------------------------------------------------------------ auth

    fun loginEmail(email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.loginEmail(email, password, "rider")
                onSession(session)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun register(name: String, phone: String, email: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.register(name, phone, email, password, "rider")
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
            container.deliveryPrefs.phone = ""
            state = state.copy(
                session = null, rider = null, kycResolved = true, dutyOn = false,
                metrics = null, availableOrders = emptyList(), activeOrder = null,
                myOrders = emptyList(), shifts = emptyList(), codQrInfo = null, codQrOrderId = null
            )
        }
    }

    private fun onSession(session: StoredSession) {
        state = state.copy(session = session, authBusy = false, kycResolved = false, rider = null)
        loadKyc()
    }

    // ------------------------------------------------------------ KYC

    fun loadKyc() {
        val phone = state.session?.phone?.ifBlank { null }
            ?: container.deliveryPrefs.phone.ifBlank { null }
        val uid = state.session?.userId?.ifBlank { null }
        if (phone == null && uid == null) {
            state = state.copy(kycResolved = true, rider = null)
            return
        }
        if (state.kycLoading) return
        viewModelScope.launch {
            state = state.copy(kycLoading = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.riderApi.kycStatus(
                        phone = phone,
                        userId = uid
                    )
                }
                // Rider null aaye to purana rider + upar wali kycStatus mehfooz rakho
                // (warna APPROVED rider bhi NOT_SUBMITTED samajh kar wizard khul jata tha).
                val rider = resp.rider ?: resp.kycStatus?.let { status ->
                    state.rider?.copy(kycStatus = status)
                }
                state = state.copy(
                    kycLoading = false,
                    kycResolved = true,
                    rider = rider,
                    dutyOn = rider?.isOnline ?: false
                )
                if (rider?.kycStatus?.uppercase() == "APPROVED") {
                    loadTrips()
                    loadStats()
                    loadShifts()
                    loadSettings()
                }
            }.onFailure {
                state = state.copy(kycLoading = false, kycResolved = true)
                fail(it as Exception)
            }
        }
    }

    fun submitKyc(request: KycSubmitRequest) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.riderApi.submitKyc(request) }
                if (resp.success != true) {
                    throw ApiException("KYC_FAILED", resp.message ?: "KYC submit fail ho gaya.", 0)
                }
                // Login-free KYC: number/naam phone mein save, backend token session banao.
                container.deliveryPrefs.saveProfile(request.name, request.phone, null)
                val issuedSession = container.authRepository.saveIssuedSession(
                    token = resp.token,
                    userId = resp.effectiveRider()?.userId ?: resp.user?.id.orEmpty(),
                    name = resp.effectiveRider()?.name ?: resp.user?.name ?: request.name,
                    phone = request.phone,
                    email = resp.effectiveRider()?.email ?: resp.user?.email.orEmpty(),
                    role = "rider",
                    riderId = resp.permanentRiderId ?: resp.effectiveRider()?.effectiveId().orEmpty()
                )
                state = state.copy(
                    actionBusy = false,
                    session = issuedSession ?: state.session,
                    rider = resp.effectiveRider() ?: state.rider,
                    info = resp.message ?: "KYC submit ho gaya — admin approval ka wait karo."
                )
                loadKyc()
            }.onFailure { fail(it as Exception) }
        }
    }

    // ------------------------------------------------------------ trips / duty

    fun loadTrips() {
        val session = state.session ?: return
        if (state.loadingTrips) return
        viewModelScope.launch {
            state = state.copy(loadingTrips = true)
            runCatching {
                val riderId = state.effectiveRiderId
                val filters = buildMap<String, String> {
                    put("availableForRider", "true")
                    if (riderId.isNotBlank()) put("riderUserId", riderId)
                    if (session.phone.isNotBlank()) put("riderPhone", session.phone)
                    state.lastKnownLat?.let { put("riderLat", it.toString()) }
                    state.lastKnownLng?.let { put("riderLng", it.toString()) }
                }
                val resp = apiCall { container.orderApi.listOrders(filters) }
                val available = resp.availableOrders.orEmpty()
                val mine = (resp.orders.orEmpty()).firstOrNull { isMine(it) }
                val active = resp.activeOrderForRider ?: mine
                    ?: state.activeOrder?.takeIf { isMine(it) }
                state = state.copy(
                    loadingTrips = false,
                    availableOrders = available.filter { it.orderId != active?.orderId },
                    activeOrder = active
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadMyOrders() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.orderApi.listOrders(emptyMap()) }
                state = state.copy(myOrders = resp.orders.orEmpty().filter { isMine(it) })
            }.onFailure { fail(it as Exception) }
        }
    }

    fun isMine(order: OrderDto): Boolean {
        val assigned = order.assignedRider.asAssignedRider() ?: return false
        val myIds = setOfNotNull(
            state.rider?.permanentRiderId, state.rider?.userId, state.rider?.id,
            state.session?.userId, state.session?.riderId
        ).filter { it.isNotBlank() }
        val assignedIds = setOfNotNull(assigned.permanentRiderId, assigned.userId).filter { it.isNotBlank() }
        if (assignedIds.any { it in myIds }) return true
        val myPhone = state.session?.phone.orEmpty()
        return myPhone.isNotBlank() && assigned.phone?.takeLast(10) == myPhone.takeLast(10)
    }

    fun toggleDuty(target: Boolean) {
        val session = state.session ?: return
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.riderApi.toggleDuty(
                        ToggleDutyRequest(
                            riderUserId = state.effectiveRiderId.ifBlank { session.userId },
                            phone = session.phone.ifBlank { null },
                            isOnline = target
                        )
                    )
                }
                val on = resp.isOnline ?: target
                state = state.copy(
                    actionBusy = false,
                    dutyOn = on,
                    rider = state.rider?.copy(isOnline = on),
                    info = resp.message ?: if (on) "Duty ON — orders milenge." else "Duty OFF."
                )
                if (on) loadTrips()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun acceptTrip(order: OrderDto) {
        val orderId = order.orderId ?: return
        riderAction(orderId, state.lastKnownLat, state.lastKnownLng) { id, lat, lng ->
            container.orderApi.acceptRider(RiderActionRequest(id, state.effectiveRiderId, lat, lng))
        }
    }

    fun rejectTrip(order: OrderDto) {
        val orderId = order.orderId ?: return
        riderAction(orderId, null, null) { id, _, _ ->
            container.orderApi.rejectRider(RiderActionRequest(id, state.effectiveRiderId))
        }
    }

    fun arriveAtShop(orderId: String) {
        riderAction(orderId, null, null) { id, _, _ ->
            container.orderApi.arriveRestaurant(RiderActionRequest(id, state.effectiveRiderId))
        }
    }

    fun pickupOrder(orderId: String) {
        riderAction(orderId, null, null) { id, _, _ ->
            container.orderApi.pickup(RiderActionRequest(id, state.effectiveRiderId))
        }
    }

    private fun riderAction(
        orderId: String,
        lat: Double?,
        lng: Double?,
        call: suspend (String, Double?, Double?) -> retrofit2.Response<com.indfooddev.core.network.OrderResponse>
    ) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { call(orderId, lat, lng) }
                state = state.copy(
                    actionBusy = false,
                    activeOrder = resp.order ?: state.activeOrder,
                    info = resp.message
                )
                loadTrips()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun verifyDelivery(orderId: String, otp: String, paymentType: String, proofPhoto: String?) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.orderApi.verifyDeliveryOtp(
                        VerifyOtpRequest(
                            orderId = orderId,
                            riderUserId = state.effectiveRiderId.ifBlank { null },
                            paymentType = paymentType,
                            deliveryProofPhoto = proofPhoto,
                            otp = otp.trim()
                        )
                    )
                }
                if (resp.success != true) {
                    val lockMsg = when {
                        (resp.lockedSeconds ?: 0) > 0 -> "Galat OTP — ${resp.lockedSeconds} sec lock hai. Sahi OTP customer se poochho."
                        (resp.failedAttempts ?: 0) > 0 -> "Galat OTP. Attempts: ${resp.failedAttempts}"
                        else -> resp.message ?: "Delivery OTP verify nahi hua."
                    }
                    throw ApiException("OTP_FAILED", lockMsg, 0)
                }
                state = state.copy(
                    actionBusy = false,
                    activeOrder = null,
                    codQrInfo = null,
                    codQrOrderId = null,
                    info = "Delivery complete! Order delivered ho gaya."
                )
                loadTrips()
                loadStats()
                loadMyOrders()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun generateCodQr(orderId: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.orderApi.generateCodQr(
                        RiderActionRequest(orderId, state.effectiveRiderId.ifBlank { null })
                    )
                }
                if (resp.success == true || resp.qrUrl != null || resp.paymentUrl != null) {
                    state = state.copy(
                        actionBusy = false,
                        codQrInfo = resp,
                        codQrOrderId = orderId,
                        info = if (resp.isPaid == true) "QR payment mil gaya!" else "QR bana diya — customer ko scan karne do."
                    )
                } else {
                    throw ApiException("QR_FAILED", resp.message ?: "COD QR nahi ban paya.", 0)
                }
            }.onFailure { fail(it as Exception) }
        }
    }

    fun checkCodQr(orderId: String) {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall {
                    container.orderApi.checkCodQr(com.indfooddev.core.network.OrderIdRequest(orderId))
                }
                state = state.copy(
                    codQrInfo = resp,
                    info = if (resp.isPaid == true) "QR payment mil gaya! Ab OTP verify karke deliver karo."
                    else "Abhi payment nahi mila — customer ko scan karne do."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun dismissCodQr() {
        state = state.copy(codQrInfo = null, codQrOrderId = null)
    }

    // ------------------------------------------------------------ stats / earnings / shifts

    fun loadStats() {
        val session = state.session ?: return
        viewModelScope.launch {
            runCatching {
                val resp = apiCall {
                    container.riderApi.dashboardStats(
                        userId = state.effectiveRiderId.ifBlank { session.userId },
                        phone = session.phone
                    )
                }
                // Stats wale rider object mein kycStatus khaali ho sakta hai —
                // purane APPROVED status ko kabhi overwrite mat karo (dashboard glitch ki wajah yahi thi).
                val oldRider = state.rider
                val newRider = resp.rider
                val mergedRider = when {
                    newRider == null -> oldRider
                    oldRider == null -> newRider
                    else -> newRider.copy(
                        kycStatus = newRider.kycStatus ?: oldRider.kycStatus,
                        permanentRiderId = newRider.permanentRiderId ?: oldRider.permanentRiderId,
                        userId = newRider.userId ?: oldRider.userId,
                        name = newRider.name ?: oldRider.name,
                        phone = newRider.phone ?: oldRider.phone,
                        walletBalance = newRider.walletBalance ?: oldRider.walletBalance,
                        completedTrips = newRider.completedTrips ?: oldRider.completedTrips,
                        rejectionReason = newRider.rejectionReason ?: oldRider.rejectionReason
                    )
                }
                state = state.copy(
                    metrics = resp.metrics ?: state.metrics,
                    rider = mergedRider
                )
            }
        }
    }

    fun loadSettings() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.restaurantApi.getSettings() }
                state = state.copy(settings = resp.settings)
            }
        }
    }

    fun loadShifts() {
        val riderId = state.effectiveRiderId
        if (riderId.isBlank()) return
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.riderApi.getShifts(riderId) }
                state = state.copy(shifts = resp.shifts.orEmpty())
            }.onFailure { fail(it as Exception) }
        }
    }

    fun bookShift(shiftId: String) = shiftAction(shiftId, book = true)
    fun cancelShift(shiftId: String) = shiftAction(shiftId, book = false)

    private fun shiftAction(shiftId: String, book: Boolean) {
        val riderId = state.effectiveRiderId
        if (riderId.isBlank()) return
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                if (book) {
                    apiCall { container.riderApi.bookShift(ShiftActionRequest(shiftId, riderId)) }
                } else {
                    apiCall { container.riderApi.cancelShift(ShiftActionRequest(shiftId, riderId)) }
                }
                state = state.copy(actionBusy = false, info = if (book) "Shift book ho gayi!" else "Shift cancel ho gayi.")
                loadShifts()
            }.onFailure { fail(it as Exception) }
        }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(RiderViewModel::class.java))
            return RiderViewModel(container) as T
        }
    }
}
