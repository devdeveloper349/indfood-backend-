package com.indfooddev.core.network

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.QueryMap

/**
 * Retrofit contracts for the existing INDFood backend — same endpoints the
 * old WebView apps called, split by domain like ApnaMilk's ApiServices.
 * Base URL comes from each app's BuildConfig.API_BASE_URL (.../api/).
 */

interface AuthApi {

    @POST("auth/login-email")
    suspend fun loginEmail(@Body body: LoginEmailRequest): Response<AuthResponse>

    @POST("auth/register")
    suspend fun register(@Body body: RegisterRequest): Response<AuthResponse>

    /** Phone login needs a genuine proof (server OTP or Firebase ID token). */
    @POST("auth/login")
    suspend fun phoneLogin(@Body body: PhoneLoginRequest): Response<AuthResponse>

    @POST("auth/forgot-password")
    suspend fun forgotPassword(@Body body: ForgotPasswordRequest): Response<ForgotPasswordResponse>

    @POST("auth/reset-password")
    suspend fun resetPassword(@Body body: ResetPasswordRequest): Response<ApiMessage>

    /** Call BEFORE clearing the stored token so the interceptor attaches it. */
    @POST("auth/logout")
    suspend fun logout(@Body body: LogoutRequest): Response<ApiMessage>
}

interface RestaurantApi {

    @GET("restaurants")
    suspend fun getRestaurants(): Response<RestaurantListResponse>

    @GET("restaurants/{id}")
    suspend fun getRestaurant(@Path("id") id: String): Response<RestaurantResponse>

    @POST("restaurants/register")
    suspend fun registerRestaurant(@Body body: RegisterRestaurantRequest): Response<RestaurantResponse>

    /** Returns { success, isOpen, message } — isOpen read from RestaurantResponse. */
    @POST("restaurants/toggle-status")
    suspend fun toggleStatus(@Body body: ToggleRestaurantRequest): Response<RestaurantResponse>

    @POST("restaurants/update-location")
    suspend fun updateLocation(@Body body: UpdateLocationRequest): Response<RestaurantResponse>

    @POST("restaurants/menu")
    suspend fun addMenuItem(@Body body: AddMenuItemRequest): Response<ApiMessage>

    @POST("restaurants/menu/toggle")
    suspend fun toggleMenuItem(@Body body: ToggleMenuRequest): Response<ApiMessage>

    /** Public sanitized settings (also used by rider pricing fallback). */
    @GET("settings")
    suspend fun getSettings(): Response<SettingsResponse>
}

interface OrderApi {

    @POST("orders")
    suspend fun createOrder(
        @Header("X-Idempotency-Key") idempotencyKey: String,
        @Body body: CreateOrderRequest
    ): Response<CreateOrderResponse>

    /** Dynamic filters: restaurantId, availableForRider, riderUserId, riderPhone, customerId, status, lat/lng… */
    @GET("orders")
    suspend fun listOrders(@QueryMap filters: Map<String, String>): Response<OrderListResponse>

    @GET("orders/{id}")
    suspend fun getOrder(
        @Path("id") id: String,
        @Query("customerId") customerId: String? = null,
        @Header("x-customer-id") customerIdHeader: String? = null,
        @Header("x-user-id") userIdHeader: String? = null
    ): Response<OrderResponse>

    /** Restaurant: PLACED -> ACCEPTED / PREPARING / READY_FOR_PICKUP / CANCELLED */
    @POST("orders/status")
    suspend fun updateOrderStatus(@Body body: OrderStatusRequest): Response<OrderResponse>

    @POST("orders/accept-rider")
    suspend fun acceptRider(@Body body: RiderActionRequest): Response<OrderResponse>

    @POST("orders/reject-rider")
    suspend fun rejectRider(@Body body: RiderActionRequest): Response<OrderResponse>

    @POST("orders/arrive-restaurant")
    suspend fun arriveRestaurant(@Body body: RiderActionRequest): Response<OrderResponse>

    @POST("orders/handover")
    suspend fun handover(@Body body: HandoverRequest): Response<OrderResponse>

    @POST("orders/pickup")
    suspend fun pickup(@Body body: RiderActionRequest): Response<OrderResponse>

    /** Delivery completion with customer OTP (also aliased as /orders/deliver). */
    @POST("orders/verify-otp")
    suspend fun verifyDeliveryOtp(@Body body: VerifyOtpRequest): Response<OrderResponse>

    @POST("orders/generate-cod-qr")
    suspend fun generateCodQr(@Body body: RiderActionRequest): Response<OrderResponse>

    @POST("orders/check-cod-qr")
    suspend fun checkCodQr(@Body body: OrderIdRequest): Response<OrderResponse>

    @POST("orders/rider-location")
    suspend fun updateRiderLocation(@Body body: RiderLocationRequest): Response<ApiMessage>

    @POST("orders/verify-payment")
    suspend fun verifyPayment(@Body body: VerifyPaymentRequest): Response<OrderResponse>

    @POST("orders/cancel-unpaid")
    suspend fun cancelUnpaid(@Body body: OrderIdRequest): Response<ApiMessage>
}

interface RiderApi {

    @GET("kyc/status")
    suspend fun kycStatus(
        @Query("phone") phone: String? = null,
        @Query("userId") userId: String? = null
    ): Response<KycStatusResponse>

    @POST("kyc/submit")
    suspend fun submitKyc(@Body body: KycSubmitRequest): Response<AuthResponse>

    @GET("rider/dashboard-stats")
    suspend fun dashboardStats(
        @Query("userId") userId: String,
        @Query("phone") phone: String
    ): Response<RiderDashboardResponse>

    @POST("rider/toggle-status")
    suspend fun toggleDuty(@Body body: ToggleDutyRequest): Response<ToggleDutyResponse>

    @GET("shifts")
    suspend fun getShifts(@Query("riderId") riderId: String): Response<ShiftListResponse>

    @POST("shifts/book")
    suspend fun bookShift(@Body body: ShiftActionRequest): Response<ApiMessage>

    @POST("shifts/cancel")
    suspend fun cancelShift(@Body body: ShiftActionRequest): Response<ApiMessage>
}

interface PromoApi {

    @GET("promocodes/active")
    suspend fun activePromos(): Response<PromoListResponse>

    @POST("promocodes/apply")
    suspend fun applyPromo(@Body body: PromoApplyRequest): Response<PromoApplyResponse>
}

interface AdminApi {

    @POST("admin/login")
    suspend fun adminLogin(@Body body: AdminLoginRequest): Response<AuthResponse>

    @GET("admin/dashboard")
    suspend fun dashboard(): Response<AdminDashboardResponse>

    @GET("admin/restaurants")
    suspend fun adminRestaurants(@Query("status") status: String? = null): Response<RestaurantListResponse>

    @POST("admin/restaurants/approve")
    suspend fun approveRestaurant(@Body body: ApproveRestaurantRequest): Response<ApiMessage>

    @POST("admin/restaurants/reject")
    suspend fun rejectRestaurant(@Body body: RejectRestaurantRequest): Response<ApiMessage>

    @GET("admin/settings")
    suspend fun adminSettings(): Response<SettingsResponse>

    @POST("admin/settings")
    suspend fun updateSettings(@Body body: UpdateSettingsRequest): Response<SettingsResponse>

    @POST("admin/restaurant-commission")
    suspend fun updateCommission(@Body body: CommissionRequest): Response<ApiMessage>

    @GET("kyc/pending")
    suspend fun pendingKyc(): Response<KycPendingResponse>

    @POST("kyc/approve")
    suspend fun approveKyc(@Body body: KycDecisionRequest): Response<ApiMessage>

    @POST("kyc/reject")
    suspend fun rejectKyc(@Body body: KycDecisionRequest): Response<ApiMessage>

    @GET("admin/rider-lookup")
    suspend fun riderLookup(@Query("q") q: String): Response<RiderLookupResponse>

    @POST("admin/rider-toggle-block")
    suspend fun toggleBlockRider(@Body body: ToggleBlockRequest): Response<ToggleBlockResponse>

    @GET("promocodes/admin")
    suspend fun adminPromos(): Response<PromoListResponse>

    @POST("promocodes/broadcast")
    suspend fun broadcastPromo(@Body body: BroadcastPromoRequest): Response<ApiMessage>

    @POST("promocodes/toggle")
    suspend fun togglePromo(@Body body: PromoToggleRequest): Response<ApiMessage>

    @POST("admin/reset-database")
    suspend fun resetDatabase(): Response<ApiMessage>

    @GET("ota/versions")
    suspend fun otaVersions(): Response<OtaVersionsResponse>

    @POST("ota/rollback")
    suspend fun otaRollback(@Body body: OtaRollbackRequest): Response<ApiMessage>
}
