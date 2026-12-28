package com.indfooddev.core.data

import com.indfooddev.core.network.AdminApi
import com.indfooddev.core.network.AdminLoginRequest
import com.indfooddev.core.network.AuthApi
import com.indfooddev.core.network.AuthResponse
import com.indfooddev.core.network.ForgotPasswordRequest
import com.indfooddev.core.network.ForgotPasswordResponse
import com.indfooddev.core.network.LoginEmailRequest
import com.indfooddev.core.network.LogoutRequest
import com.indfooddev.core.network.PhoneLoginRequest
import com.indfooddev.core.network.RegisterRequest
import com.indfooddev.core.network.ResetPasswordRequest
import com.indfooddev.core.storage.StoredSession
import com.indfooddev.core.storage.TokenStore

/**
 * Shared auth session handling for all 4 apps (same layered pattern as
 * ApnaMilk's AuthRepository): every login response is normalised into a
 * [StoredSession], saved to the encrypted TokenStore, and any rotated
 * token (backend may re-issue tokens) is persisted back.
 */
class AuthRepository(
    private val authApi: AuthApi,
    private val adminApi: AdminApi?,
    private val tokenStore: TokenStore
) {

    suspend fun loginEmail(email: String, password: String, role: String): StoredSession {
        val resp = apiCall {
            authApi.loginEmail(LoginEmailRequest(email.trim(), password, role))
        }
        return saveSession(resp, role)
    }

    suspend fun register(
        name: String,
        phone: String,
        email: String,
        password: String,
        role: String
    ): StoredSession {
        val resp = apiCall {
            authApi.register(
                RegisterRequest(
                    name = name.trim(),
                    phone = phone.trim(),
                    email = email.trim(),
                    password = password,
                    role = role
                )
            )
        }
        return saveSession(resp, role)
    }

    suspend fun phoneLogin(request: PhoneLoginRequest): StoredSession {
        val resp = apiCall { authApi.phoneLogin(request) }
        return saveSession(resp, request.role)
    }

    suspend fun adminLogin(username: String, password: String): StoredSession {
        val api = adminApi ?: throw ApiException("CONFIG", "Admin API available nahi hai.", 0)
        val resp = apiCall { api.adminLogin(AdminLoginRequest(username.trim(), password)) }
        return saveSession(resp, "admin")
    }

    suspend fun forgotPassword(email: String): ForgotPasswordResponse =
        apiCall { authApi.forgotPassword(ForgotPasswordRequest(email.trim())) }

    suspend fun resetPassword(email: String, otp: String, newPassword: String) {
        apiCall { authApi.resetPassword(ResetPasswordRequest(email.trim(), otp.trim(), newPassword)) }
    }

    /** Server logout is best-effort; local session is always cleared. */
    suspend fun logout() {
        runCatching {
            apiCall { authApi.logout(LogoutRequest(tokenStore.token())) }
        }
        tokenStore.clear()
    }

    fun storedSession(): StoredSession? = tokenStore.storedSession()

    fun clearSession() = tokenStore.clear()

    /**
     * Login-free flow mein backend jo token deta hai (KYC application,
     * restaurant registration, guest order) usay session bana kar save karo.
     * Token ke baghair koi session nahi banta.
     */
    fun saveIssuedSession(
        token: String?,
        userId: String = "",
        name: String = "",
        phone: String = "",
        email: String = "",
        role: String = "",
        restaurantId: String = "",
        riderId: String = ""
    ): StoredSession? {
        if (token.isNullOrBlank()) return tokenStore.storedSession()
        val session = StoredSession(
            token = token,
            userId = userId,
            name = name,
            phone = phone,
            email = email,
            role = role,
            restaurantId = restaurantId,
            riderId = riderId
        )
        tokenStore.save(session)
        return session
    }

    /** Persist a rotated/renewed token while keeping identity fields. */
    fun updateToken(newToken: String?) {
        if (newToken.isNullOrBlank()) return
        val current = tokenStore.storedSession()
        if (current != null) {
            tokenStore.save(current.copy(token = newToken))
        }
    }

    private fun saveSession(resp: AuthResponse, roleHint: String): StoredSession {
        val token = resp.token
            ?: throw ApiException("NO_TOKEN", resp.message ?: "Login jawab mein token nahi mila.", 0)
        if (resp.success == false) {
            throw ApiException("AUTH_FAILED", resp.message ?: "Login fail ho gaya.", 0)
        }
        val user = resp.user
        val rider = resp.effectiveRider()
        val session = StoredSession(
            token = token,
            userId = user?.id ?: rider?.userId ?: rider?.id.orEmpty(),
            name = user?.name ?: rider?.name.orEmpty(),
            phone = user?.phone ?: rider?.phone.orEmpty(),
            email = user?.email ?: rider?.email.orEmpty(),
            role = user?.role ?: roleHint,
            restaurantId = user?.restaurantId ?: resp.restaurant?.id.orEmpty(),
            riderId = resp.permanentRiderId ?: user?.permanentRiderId
                ?: rider?.effectiveId().orEmpty()
        )
        tokenStore.save(session)
        return session
    }
}
