package com.indfooddev.admin.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.indfooddev.admin.data.AppContainer
import com.indfooddev.core.data.ApiException
import com.indfooddev.core.data.apiCall
import com.indfooddev.core.network.AdminStatsDto
import com.indfooddev.core.network.ApproveRestaurantRequest
import com.indfooddev.core.network.BroadcastPromoRequest
import com.indfooddev.core.network.CommissionRequest
import com.indfooddev.core.network.KycDecisionRequest
import com.indfooddev.core.network.OrderDto
import com.indfooddev.core.network.OtaRollbackRequest
import com.indfooddev.core.network.OtaUpdateDto
import com.indfooddev.core.network.PromoDto
import com.indfooddev.core.network.RejectRestaurantRequest
import com.indfooddev.core.network.RestaurantDto
import com.indfooddev.core.network.RiderDto
import com.indfooddev.core.network.SettingsDto
import com.indfooddev.core.network.ToggleBlockRequest
import com.indfooddev.core.network.UpdateSettingsRequest
import com.indfooddev.core.storage.StoredSession
import kotlinx.coroutines.launch

data class AdminUiState(
    val initialLoading: Boolean = true,
    val session: StoredSession? = null,
    val authBusy: Boolean = false,
    val loading: Boolean = false,
    val actionBusy: Boolean = false,
    val stats: AdminStatsDto? = null,
    val recentOrders: List<OrderDto> = emptyList(),
    val pendingKyc: List<RiderDto> = emptyList(),
    val restaurants: List<RestaurantDto> = emptyList(),
    val orders: List<OrderDto> = emptyList(),
    val settings: SettingsDto? = null,
    val promos: List<PromoDto> = emptyList(),
    val lookupRider: RiderDto? = null,
    val lookupOrders: List<OrderDto> = emptyList(),
    val otaUpdates: List<OtaUpdateDto> = emptyList(),
    val error: String? = null,
    val info: String? = null
)

class AdminViewModel(private val container: AppContainer) : ViewModel() {

    var state by mutableStateOf(AdminUiState())
        private set

    init {
        val session = container.tokenStore.storedSession()
        state = state.copy(session = session, initialLoading = false)
        if (session != null) loadAll()
    }

    fun clearMessages() {
        state = state.copy(error = null, info = null)
    }

    private fun fail(e: Exception) {
        state = state.copy(
            error = (e as? ApiException)?.message ?: e.message ?: "Kuch gadbad ho gayi, dobara try karo.",
            authBusy = false,
            loading = false,
            actionBusy = false
        )
    }

    fun login(username: String, password: String) {
        viewModelScope.launch {
            state = state.copy(authBusy = true, error = null)
            runCatching {
                val session = container.authRepository.adminLogin(username, password)
                state = state.copy(session = session, authBusy = false, info = "Welcome, ${session.name.ifBlank { "Admin" }}!")
                loadAll()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun logout() {
        viewModelScope.launch {
            runCatching { container.authRepository.logout() }
            state = AdminUiState(initialLoading = false)
        }
    }

    private fun loadAll() {
        loadDashboard()
        loadOrders()
        loadRestaurants()
        loadPendingKyc()
        loadSettings()
        loadPromos()
        loadOtaVersions()
    }

    fun loadDashboard() {
        viewModelScope.launch {
            state = state.copy(loading = true)
            runCatching {
                val resp = apiCall { container.adminApi.dashboard() }
                val pending = resp.pendingKycList
                state = state.copy(
                    loading = false,
                    stats = resp.stats ?: state.stats,
                    recentOrders = resp.recentOrders.orEmpty(),
                    pendingKyc = if (!pending.isNullOrEmpty()) pending else state.pendingKyc,
                    settings = resp.settings ?: resp.stats?.settings ?: state.settings
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadOrders() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.orderApi.listOrders(emptyMap()) }
                state = state.copy(orders = resp.orders.orEmpty().sortedByDescending { it.createdAt.orEmpty() })
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadRestaurants() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.adminApi.adminRestaurants() }
                state = state.copy(restaurants = resp.restaurants.orEmpty())
            }.onFailure { fail(it as Exception) }
        }
    }

    fun approveRestaurant(restaurantId: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.approveRestaurant(ApproveRestaurantRequest(restaurantId)) }
                state = state.copy(actionBusy = false, info = resp.message ?: "Restaurant approve ho gaya.")
                loadRestaurants()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun rejectRestaurant(restaurantId: String, reason: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.adminApi.rejectRestaurant(
                        RejectRestaurantRequest(restaurantId, reason.ifBlank { null }, reason.ifBlank { null })
                    )
                }
                state = state.copy(actionBusy = false, info = resp.message ?: "Restaurant reject ho gaya.")
                loadRestaurants()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadPendingKyc() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.adminApi.pendingKyc() }
                state = state.copy(pendingKyc = resp.pending.orEmpty())
            }.onFailure { fail(it as Exception) }
        }
    }

    fun approveKyc(rider: RiderDto) {
        kycDecision(rider, approve = true, reason = null)
    }

    fun rejectKyc(rider: RiderDto, reason: String) {
        kycDecision(rider, approve = false, reason = reason)
    }

    private fun kycDecision(rider: RiderDto, approve: Boolean, reason: String?) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val body = KycDecisionRequest(
                    userId = rider.userId ?: rider.id,
                    phone = rider.phone,
                    reason = reason
                )
                val resp = if (approve) {
                    apiCall { container.adminApi.approveKyc(body) }
                } else {
                    apiCall { container.adminApi.rejectKyc(body) }
                }
                state = state.copy(
                    actionBusy = false,
                    info = resp.message ?: if (approve) "Rider KYC approve ho gaya." else "Rider KYC reject ho gaya."
                )
                loadPendingKyc()
                loadDashboard()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadSettings() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.adminApi.adminSettings() }
                state = state.copy(settings = resp.settings ?: state.settings)
            }.onFailure { fail(it as Exception) }
        }
    }

    fun saveSettings(request: UpdateSettingsRequest) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.updateSettings(request) }
                state = state.copy(
                    actionBusy = false,
                    settings = resp.settings ?: state.settings,
                    info = resp.message ?: "Settings save ho gayin."
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun updateCommission(restaurantId: String?, percent: Double) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall {
                    container.adminApi.updateCommission(CommissionRequest(restaurantId, percent))
                }
                state = state.copy(actionBusy = false, info = resp.message ?: "Commission update ho gaya.")
                loadRestaurants()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadPromos() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.adminApi.adminPromos() }
                state = state.copy(promos = resp.promocodes.orEmpty())
            }.onFailure { fail(it as Exception) }
        }
    }

    fun broadcastPromo(request: BroadcastPromoRequest) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.broadcastPromo(request) }
                state = state.copy(actionBusy = false, info = resp.message ?: "Promo broadcast ho gaya.")
                loadPromos()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun togglePromo(promoId: String) {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall {
                    container.adminApi.togglePromo(com.indfooddev.core.network.PromoToggleRequest(promoId))
                }
                state = state.copy(info = resp.message)
                loadPromos()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun lookupRider(q: String) {
        viewModelScope.launch {
            state = state.copy(loading = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.riderLookup(q.trim()) }
                state = state.copy(
                    loading = false,
                    lookupRider = resp.rider,
                    lookupOrders = resp.orders.orEmpty(),
                    info = if (resp.rider == null) "Is search par koi rider nahi mila." else null
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun toggleBlockRider(riderId: String) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.toggleBlockRider(ToggleBlockRequest(riderId)) }
                state = state.copy(
                    actionBusy = false,
                    info = resp.message ?: "Rider block status badal gaya.",
                    lookupRider = state.lookupRider?.copy(isBlocked = resp.isBlocked ?: !(state.lookupRider?.isBlocked ?: false))
                )
            }.onFailure { fail(it as Exception) }
        }
    }

    fun loadOtaVersions() {
        viewModelScope.launch {
            runCatching {
                val resp = apiCall { container.adminApi.otaVersions() }
                state = state.copy(otaUpdates = resp.updates.orEmpty())
            }
        }
    }

    fun rollbackOta(appId: String, version: String?) {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.otaRollback(OtaRollbackRequest(appId, version)) }
                state = state.copy(actionBusy = false, info = resp.message ?: "OTA rollback ho gaya.")
                loadOtaVersions()
            }.onFailure { fail(it as Exception) }
        }
    }

    fun resetDatabase() {
        viewModelScope.launch {
            state = state.copy(actionBusy = true, error = null)
            runCatching {
                val resp = apiCall { container.adminApi.resetDatabase() }
                state = state.copy(actionBusy = false, info = resp.message ?: "Database reset ho gaya.")
                loadAll()
            }.onFailure { fail(it as Exception) }
        }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(AdminViewModel::class.java))
            return AdminViewModel(container) as T
        }
    }
}
