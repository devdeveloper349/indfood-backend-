package com.indfooddev.core.network

import com.google.gson.JsonElement
import com.google.gson.JsonPrimitive
import com.google.gson.annotations.SerializedName

/**
 * Wire models for the existing INDFood backend (unchanged).
 * Field names match the backend JSON exactly (verified against the old
 * WebView apps + backend controllers). Everything is nullable/defaulted
 * because the backend omits fields depending on role/endpoint.
 */

fun JsonElement?.asTextOrNull(): String? {
    if (this == null || isJsonNull) return null
    return when {
        isJsonPrimitive -> (this as JsonPrimitive).let {
            when {
                it.isString -> it.asString
                it.isNumber -> it.asNumber.toString()
                it.isBoolean -> it.asBoolean.toString()
                else -> null
            }
        }
        else -> toString()
    }
}

data class AssignedRider(
    val name: String? = null,
    val phone: String? = null,
    val permanentRiderId: String? = null,
    val userId: String? = null
)

/** assignedRider is an object on most orders, absent/null on fresh ones. */
fun JsonElement?.asAssignedRider(): AssignedRider? {
    if (this == null || isJsonNull || !isJsonObject) return null
    val o = asJsonObject
    fun s(key: String): String? = runCatching { o.get(key)?.asTextOrNull() }.getOrNull()
    return AssignedRider(
        name = s("name"),
        phone = s("phone"),
        permanentRiderId = s("permanentRiderId"),
        userId = s("userId") ?: s("riderUserId") ?: s("id")
    )
}

data class ApiMessage(
    val success: Boolean? = null,
    val message: String? = null
)

// ---------------------------------------------------------------- auth

data class UserDto(
    val id: String? = null,
    val name: String? = null,
    val phone: String? = null,
    val email: String? = null,
    val role: String? = null,
    val restaurantId: String? = null,
    val permanentRiderId: String? = null
)

data class AuthResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val token: String? = null,
    val user: UserDto? = null,
    val rider: RiderDto? = null,
    val riderInfo: RiderDto? = null,
    val permanentRiderId: String? = null,
    val restaurant: RestaurantDto? = null,
    val kycStatus: String? = null,
    val authMethod: String? = null
) {
    fun effectiveRider(): RiderDto? = rider ?: riderInfo
}

data class LoginEmailRequest(
    val email: String,
    val password: String,
    val role: String = "customer"
)

data class RegisterRequest(
    val name: String,
    val phone: String,
    val email: String,
    val password: String,
    val role: String = "customer"
)

/** Phone login needs a real proof token (server OTP or Firebase ID token). */
data class PhoneLoginRequest(
    val phone: String,
    val name: String? = null,
    val role: String = "customer",
    val otp: String? = null,
    val firebaseIdToken: String? = null,
    val firebaseUid: String? = null
)

data class AdminLoginRequest(
    val username: String,
    val password: String
)

data class ForgotPasswordRequest(val email: String)

data class ForgotPasswordResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val otp: String? = null
)

data class ResetPasswordRequest(
    val email: String,
    val otp: String,
    val newPassword: String
)

data class LogoutRequest(val token: String? = null)

// ---------------------------------------------------------------- restaurants

data class MenuItemDto(
    val id: String? = null,
    val name: String? = null,
    val description: String? = null,
    val price: Double? = null,
    val category: String? = null,
    val image: String? = null,
    val rating: Double? = null,
    val isVeg: Boolean? = null,
    val isAvailable: Boolean? = null,
    val isBestSeller: Boolean? = null,
    val isPopular: Boolean? = null,
    val ordersCount: Int? = null
)

data class RestaurantDto(
    val id: String? = null,
    val name: String? = null,
    val phone: String? = null,
    val ownerEmail: String? = null,
    val ownerName: String? = null,
    val address: String? = null,
    val city: String? = null,
    val pincode: String? = null,
    val cuisine: String? = null,
    val image: String? = null,
    val rating: Double? = null,
    val reviews: Int? = null,
    val reviewsCount: Int? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val commissionPercent: Double? = null,
    val verificationStatus: String? = null,
    val isApproved: Boolean? = null,
    val isActive: Boolean? = null,
    val isOpen: Boolean? = null,
    val fssaiNumber: String? = null,
    val fssaiDoc: String? = null,
    val rejectionReason: String? = null,
    val walletBalance: Double? = null,
    val deliveryRadiusKm: Double? = null,
    val isFreeDelivery: Boolean? = null,
    val freeDelivery: Boolean? = null,
    @SerializedName("free_delivery") val freeDeliverySnake: Boolean? = null,
    val deliveryFee: Double? = null,
    @SerializedName("avg_cost") val avgCost: Double? = null,
    @SerializedName("delivery_time_mins") val deliveryTimeMins: Int? = null,
    @SerializedName(value = "is_pure_veg", alternate = ["isVeg", "pureVeg", "isPureVeg"]) val isPureVeg: Boolean? = null,
    val createdAt: String? = null,
    val submittedAt: String? = null,
    val menu: List<MenuItemDto>? = null,
    @SerializedName("menuItemCount") val menuItemCount: Int? = null
)

data class RestaurantListResponse(
    val success: Boolean? = null,
    val restaurants: List<RestaurantDto>? = null,
    val defaultCommission: Double? = null,
    val total: Int? = null
)

data class RestaurantResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val restaurant: RestaurantDto? = null,
    val user: UserDto? = null,
    val token: String? = null,
    val isOpen: Boolean? = null
)

data class RegisterRestaurantRequest(
    val name: String,
    val ownerName: String? = null,
    val phone: String,
    val ownerEmail: String? = null,
    val fssaiNumber: String? = null,
    val fssaiDoc: String? = null,
    val address: String,
    val city: String? = null,
    val pincode: String? = null,
    val cuisine: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null
)

data class ToggleRestaurantRequest(val restaurantId: String)

data class UpdateLocationRequest(
    val restaurantId: String,
    val latitude: Double,
    val longitude: Double,
    val address: String? = null
)

data class AddMenuItemRequest(
    val restaurantId: String,
    val name: String,
    val description: String? = null,
    val price: Double,
    val category: String? = null,
    val isVeg: Boolean = true,
    val image: String? = null
)

data class ToggleMenuRequest(
    val restaurantId: String,
    val itemId: String
)

// ---------------------------------------------------------------- orders

data class OrderItemDto(
    val id: String? = null,
    val name: String? = null,
    val price: Double? = null,
    @SerializedName(value = "quantity", alternate = ["qty"]) val quantity: Int? = null,
    val image: String? = null
)

data class FinancialsDto(
    val foodTotal: Double? = null,
    val distanceKm: Double? = null,
    val deliveryFee: Double? = null,
    val platformFee: Double? = null,
    val promoDiscount: Double? = null,
    val customerTotalPaid: Double? = null,
    val riderPerKmRate: Double? = null,
    val riderDistancePay: Double? = null,
    val riderIncentive: Double? = null,
    val riderPayout: Double? = null,
    val restaurantCommissionPercent: Double? = null,
    val restaurantEarning: Double? = null,
    val restaurantNetPayout: Double? = null,
    val ownerCommission: Double? = null,
    val ownerNetProfit: Double? = null,
    val pickupDistanceKm: Double? = null
)

data class OrderDto(
    val orderId: String? = null,
    val displayOrderId: String? = null,
    val indOrderId: String? = null,
    val customerId: String? = null,
    val customerName: String? = null,
    val customerPhone: String? = null,
    val restaurantId: String? = null,
    val restaurantName: String? = null,
    val restaurantAddress: String? = null,
    val restaurantPhone: String? = null,
    val restaurantLat: Double? = null,
    val restaurantLng: Double? = null,
    val customerLat: Double? = null,
    val customerLng: Double? = null,
    val riderLat: Double? = null,
    val riderLng: Double? = null,
    val items: List<OrderItemDto>? = null,
    val deliveryAddress: String? = null,
    val paymentMethod: String? = null,
    val paymentStatus: String? = null,
    val orderStatus: String? = null,
    val status: String? = null,
    val financials: FinancialsDto? = null,
    val foodTotal: Double? = null,
    val deliveryFee: Double? = null,
    val platformFee: Double? = null,
    val promoDiscount: Double? = null,
    val totalAmount: Double? = null,
    val grandTotal: Double? = null,
    val total: Double? = null,
    val amount: Double? = null,
    val codAmount: Double? = null,
    val distanceKm: Double? = null,
    val pickupCode: JsonElement? = null,
    val deliveryOtp: JsonElement? = null,
    val assignedRider: JsonElement? = null,
    val createdAt: String? = null,
    val cookingInstructions: String? = null,
    val deliveryInstructions: String? = null,
    val riderArrivedAtRestaurant: Boolean? = null
) {
    /** Canonical status (backend stores orderStatus; some lists use status). */
    fun status(): String = (orderStatus ?: status ?: "PLACED").uppercase()

    fun displayId(): String = indOrderId ?: displayOrderId ?: orderId ?: "—"

    fun payable(): Double =
        financials?.customerTotalPaid ?: totalAmount ?: grandTotal ?: total ?: amount ?: codAmount ?: 0.0
}

data class OrderListResponse(
    val success: Boolean? = null,
    val orders: List<OrderDto>? = null,
    val availableOrders: List<OrderDto>? = null,
    val activeOrderForRider: OrderDto? = null
)

data class OrderResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val order: OrderDto? = null,
    val isPaid: Boolean? = null,
    val amount: Double? = null,
    val failedAttempts: Int? = null,
    val lockedSeconds: Int? = null,
    val businessName: String? = null,
    val qrUrl: String? = null,
    val paymentUrl: String? = null
)

data class RazorpayOrderDto(
    val id: String? = null,
    val key: String? = null,
    val amount: Double? = null,
    val currency: String? = null
)

data class CreateOrderResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val order: OrderDto? = null,
    val razorpayOrder: RazorpayOrderDto? = null,
    val customerToken: String? = null,
    val isIdempotentReplay: Boolean? = null
)

data class OrderItemRequest(
    val id: String?,
    val name: String,
    val price: Double,
    val quantity: Int
)

data class CreateOrderRequest(
    val idempotencyKey: String,
    val customerId: String? = null,
    val customerName: String? = null,
    val customerPhone: String,
    val restaurantId: String,
    val items: List<OrderItemRequest>,
    val deliveryAddress: String,
    val customerLat: Double? = null,
    val customerLng: Double? = null,
    val distanceKm: Double? = null,
    val paymentMethod: String = "COD",
    val promoCode: String? = null,
    val cookingInstructions: String? = null,
    val deliveryInstructions: String? = null
)

data class OrderStatusRequest(
    val orderId: String,
    val status: String,
    val prepTime: Int? = null
)

data class RiderActionRequest(
    val orderId: String,
    val riderUserId: String? = null,
    val riderLat: Double? = null,
    val riderLng: Double? = null
)

data class HandoverRequest(
    val orderId: String,
    val pickupCode: String
)

data class VerifyOtpRequest(
    val orderId: String,
    val riderUserId: String? = null,
    val paymentType: String = "CASH",
    val deliveryProofPhoto: String? = null,
    val otp: String
)

data class VerifyPaymentRequest(
    val orderId: String,
    @SerializedName("razorpay_order_id") val razorpayOrderId: String,
    @SerializedName("razorpay_payment_id") val razorpayPaymentId: String,
    @SerializedName("razorpay_signature") val razorpaySignature: String
)

data class OrderIdRequest(val orderId: String)

data class RiderLocationRequest(
    val orderId: String? = null,
    val riderUserId: String? = null,
    val riderId: String? = null,
    val latitude: Double,
    val longitude: Double
)

// ---------------------------------------------------------------- promos / settings

data class PromoDto(
    val id: String? = null,
    val code: String? = null,
    val discount: Double? = null,
    val minOrder: Double? = null,
    val title: String? = null,
    val description: String? = null,
    val active: Boolean? = null,
    val usedBy: List<JsonElement>? = null
)

data class PromoListResponse(
    val success: Boolean? = null,
    val promocodes: List<PromoDto>? = null
)

data class PromoApplyRequest(
    val code: String,
    val customerPhone: String? = null,
    val customerEmail: String? = null,
    val cartTotal: Double? = null
)

data class PromoApplyResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val discount: Double? = null,
    val code: String? = null
)

data class BroadcastPromoRequest(
    val code: String,
    val discount: Double,
    val minOrder: Double? = null,
    val title: String? = null
)

data class PromoToggleRequest(val promoId: String)

data class SettingsDto(
    val riderPerKmRate: Double? = null,
    val riderIncentiveBonus: Double? = null,
    val riderIncentiveActive: Boolean? = null,
    val riderMinBasePay: Double? = null,
    val businessName: String? = null,
    val businessUpiId: String? = null,
    val defaultRestaurantCommission: Double? = null,
    val defaultPlatformFee: Double? = null,
    val customerBaseDeliveryFee: Double? = null,
    val customerPerKmDeliveryFee: Double? = null,
    val maxCustomerDeliveryFee: Double? = null,
    val maxServiceableRadiusKm: Double? = null
)

data class SettingsResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val settings: SettingsDto? = null
)

data class UpdateSettingsRequest(
    val riderPerKmRate: Double? = null,
    val riderIncentiveBonus: Double? = null,
    val riderIncentiveActive: Boolean? = null,
    val riderMinBasePay: Double? = null,
    val businessName: String? = null,
    val businessUpiId: String? = null,
    val defaultRestaurantCommission: Double? = null,
    val defaultPlatformFee: Double? = null,
    val customerBaseDeliveryFee: Double? = null,
    val customerPerKmDeliveryFee: Double? = null,
    val maxCustomerDeliveryFee: Double? = null,
    val maxServiceableRadiusKm: Double? = null
)

// ---------------------------------------------------------------- rider / KYC

data class BankDetailsDto(
    val accountName: String? = null,
    val bankName: String? = null,
    val accountNumber: String? = null,
    val ifsc: String? = null,
    val upiId: String? = null
)

data class RiderDto(
    val id: String? = null,
    val userId: String? = null,
    val name: String? = null,
    val phone: String? = null,
    val email: String? = null,
    val permanentRiderId: String? = null,
    val kycStatus: String? = null,
    val isOnline: Boolean? = null,
    val isBlocked: Boolean? = null,
    val walletBalance: Double? = null,
    val totalEarnings: Double? = null,
    val completedTrips: Int? = null,
    val bikeNumber: String? = null,
    val vehicleType: String? = null,
    val panNumber: String? = null,
    val drivingLicense: String? = null,
    val dob: String? = null,
    val age: Int? = null,
    val address: String? = null,
    val city: String? = null,
    val pincode: String? = null,
    val rejectionReason: String? = null,
    val createdAt: String? = null,
    val selfiePhoto: String? = null,
    val isTopRider: Boolean? = null,
    val tier: String? = null,
    val bankDetails: BankDetailsDto? = null
) {
    fun effectiveId(): String = permanentRiderId ?: userId ?: id ?: ""
}

data class KycSubmitRequest(
    val userId: String? = null,
    val name: String,
    val phone: String,
    val dob: String? = null,
    val address: String? = null,
    val city: String? = null,
    val pincode: String? = null,
    val selfiePhoto: String? = null,
    val vehicleType: String? = null,
    val bikeNumber: String? = null,
    val vehicleNumber: String? = null,
    val panNumber: String? = null,
    val drivingLicense: String? = null,
    val dlPhoto: String? = null,
    val bankDetails: BankDetailsDto? = null
)

data class KycStatusResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val rider: RiderDto? = null,
    val permanentRiderId: String? = null,
    val kycStatus: String? = null
)

data class KycPendingResponse(
    val success: Boolean? = null,
    val pending: List<RiderDto>? = null
)

data class KycDecisionRequest(
    val userId: String? = null,
    val phone: String? = null,
    val reason: String? = null
)

data class ToggleDutyRequest(
    val riderUserId: String,
    val phone: String? = null,
    val isOnline: Boolean
)

data class ToggleDutyResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val isOnline: Boolean? = null
)

data class MetricAmount(
    val amount: Double? = null,
    val hasComparison: Boolean? = null,
    val diffPercent: Double? = null,
    val trend: String? = null
)

data class MetricCount(
    val count: Int? = null,
    val hasComparison: Boolean? = null,
    val diff: Int? = null,
    val progress: Double? = null
)

data class MetricDistance(
    val distanceKm: Double? = null,
    val hasComparison: Boolean? = null,
    val diffPercent: Double? = null,
    val trend: String? = null
)

data class RiderMetricsDto(
    val todayEarnings: MetricAmount? = null,
    val completedOrders: MetricCount? = null,
    val thisWeekDistance: MetricDistance? = null,
    val incentiveBonus: MetricAmount? = null
)

data class RiderDashboardResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val metrics: RiderMetricsDto? = null,
    val rider: RiderDto? = null
)

data class ShiftDto(
    val id: String? = null,
    val name: String? = null,
    val time: String? = null,
    val isBooked: Boolean? = null
)

data class ShiftListResponse(
    val success: Boolean? = null,
    val shifts: List<ShiftDto>? = null
)

data class ShiftActionRequest(
    val shiftId: String,
    val riderId: String
)

// ---------------------------------------------------------------- admin

data class WalletDto(
    val totalRevenue: Double? = null,
    val totalCommission: Double? = null,
    val totalPlatformFee: Double? = null,
    val totalDeliveryMargin: Double? = null,
    val netProfit: Double? = null
)

data class AdminStatsDto(
    val totalOrders: Int? = null,
    val completedOrders: Int? = null,
    val activeOrders: Int? = null,
    val totalRiders: Int? = null,
    val approvedRiders: Int? = null,
    val pendingKycRiders: Int? = null,
    val totalRestaurants: Int? = null,
    val wallet: WalletDto? = null,
    val settings: SettingsDto? = null
)

data class AdminDashboardResponse(
    val success: Boolean? = null,
    val stats: AdminStatsDto? = null,
    val settings: SettingsDto? = null,
    val recentOrders: List<OrderDto>? = null,
    val pendingKycList: List<RiderDto>? = null
)

data class ApproveRestaurantRequest(val restaurantId: String)

data class RejectRestaurantRequest(
    val restaurantId: String,
    val reason: String? = null,
    val rejectionReason: String? = null
)

data class CommissionRequest(
    val restaurantId: String? = null,
    val commissionPercent: Double
)

data class RiderLookupResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val rider: RiderDto? = null,
    val orders: List<OrderDto>? = null
)

data class ToggleBlockRequest(val riderId: String)

data class ToggleBlockResponse(
    val success: Boolean? = null,
    val message: String? = null,
    val isBlocked: Boolean? = null
)

// ---------------------------------------------------------------- OTA (legacy web packages)

data class OtaCheckResponse(
    val success: Boolean? = null,
    val hasUpdate: Boolean? = null,
    val currentVersion: String? = null,
    val latestVersion: String? = null,
    val releaseNotes: JsonElement? = null,
    val packageSize: Double? = null
)

data class OtaUpdateDto(
    val appId: String? = null,
    val version: String? = null,
    val status: String? = null,
    val releaseNotes: JsonElement? = null,
    val packageSize: Double? = null,
    val publishedAt: String? = null,
    val minNativeBuild: Int? = null
)

data class OtaVersionsResponse(
    val success: Boolean? = null,
    val updates: List<OtaUpdateDto>? = null
)

data class OtaRollbackRequest(
    val appId: String,
    val version: String? = null
)
