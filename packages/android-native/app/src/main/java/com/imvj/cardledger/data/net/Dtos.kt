package com.imvj.cardledger.data.net

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** Accepts either a JSON number (123.45) or a Postgres numeric string ("123.45"). */
object FlexibleDoubleSerializer : KSerializer<Double> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("FlexibleDouble", PrimitiveKind.DOUBLE)

    override fun serialize(encoder: Encoder, value: Double) = encoder.encodeDouble(value)

    override fun deserialize(decoder: Decoder): Double {
        if (decoder is JsonDecoder) {
            val el = decoder.decodeJsonElement()
            if (el is JsonPrimitive) return el.doubleOrNull ?: el.content.toDoubleOrNull() ?: 0.0
        }
        return decoder.decodeDouble()
    }
}

/** Nullable counterpart of FlexibleDoubleSerializer for nullable Postgres numeric columns. */
object FlexibleNullableDoubleSerializer : KSerializer<Double?> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("FlexibleNullableDouble", PrimitiveKind.DOUBLE)

    override fun serialize(encoder: Encoder, value: Double?) {
        if (value == null) encoder.encodeNull() else encoder.encodeDouble(value)
    }

    override fun deserialize(decoder: Decoder): Double? {
        if (decoder is JsonDecoder) {
            val el = decoder.decodeJsonElement()
            if (el is kotlinx.serialization.json.JsonNull) return null
            if (el is JsonPrimitive) return el.doubleOrNull ?: el.content.toDoubleOrNull()
        }
        return if (decoder.decodeNotNullMark()) decoder.decodeDouble() else decoder.decodeNull()
    }
}

@Serializable data class LoginRequest(val username: String, val password: String)
@Serializable data class LoginResponse(val token: String)

@Serializable data class GoogleLoginRequest(val idToken: String)

@Serializable
data class CardDto(
    val id: String,
    val last4: String,
    val network: String,
    val bank: String,
    val nickname: String,
    val billing_cycle_day: Int,
    val payment_due_day: Int,
    val credit_limit: String,
    val current_spend: String? = null,
    val bin: String? = null,
    val variant: String? = null,
    val shared_limit_with: String? = null,
    val palette: PaletteDto? = null,
    val created_at: String? = null,
)

@Serializable
data class CreateCardDto(
    val last4: String,
    val network: String,
    val bank: String,
    val nickname: String,
    val billing_cycle_day: Int,
    val payment_due_day: Int,
    val credit_limit: Double,
    val bin: String? = null,
    val variant: String? = null,
    val shared_limit_with: String? = null,
    val palette: PaletteDto? = null,
    val rewards_schema: kotlinx.serialization.json.JsonElement? = null,
)

@Serializable
data class HolderDto(
    val id: String,
    val name: String,
    val phone: String,
    val relationship: String,
    val created_at: String? = null,
)

@Serializable
data class CreateHolderDto(val name: String, val phone: String, val relationship: String)

@Serializable
data class AssignmentDto(
    val id: String,
    val card_id: String,
    val holder_id: String,
    val handed_over_date: String,
    val returned_date: String? = null,
    val created_at: String? = null,
)

@Serializable
data class CreateAssignmentDto(val card_id: String, val holder_id: String, val handed_over_date: String)

@Serializable
data class UpdateAssignmentDto(val returned_date: String? = null)

@Serializable
data class TransactionDto(
    val id: String,
    val card_id: String,
    val amount: String,
    val merchant: String,
    val txn_date: String,
    val source: String,
    val type: String,
    val is_paid: Boolean = false,
    val holder_id_at_time: String,
    /** bill_payment rows: set when the payment settles exactly one transaction. */
    val linked_transaction_id: String? = null,
    /** bill_payment rows: the spend this payment settles, and what is left unallocated. */
    val allocations: List<AllocationDto> = emptyList(),
    val unallocated_amount: String? = null,
    val raw_sms_encrypted: String? = null,
    val dedupe_hash: String? = null,
    val category: String? = null,
    val tags: List<String>? = null,
    val original_currency: String? = null,
    val original_amount: String? = null,
    val forex_markup_fee: String? = null,
    val reward_earned: String? = null,
    val reward_currency: String? = null,
    val created_at: String? = null,
    val bank_paid_amount: Double? = null,
)

@Serializable
data class AllocationDto(val transaction_id: String, val amount: String)

/**
 * POST card-payments: one payment to the bank. The server splits it across transaction_ids in
 * order (each up to what it still owes) and keeps any rest unallocated, in one request.
 */
@Serializable
data class CreateCardPaymentDto(
    val card_id: String,
    val amount: Double,
    val payment_date: String,
    val funded_by_holder_id: String? = null,
    val notes: String? = null,
    val transaction_ids: List<String>? = null,
)

@Serializable
data class CreateTransactionDto(
    val card_id: String,
    val amount: Double,
    val merchant: String,
    val txn_date: String,
    val source: String,
    val type: String = "spend",
    val is_paid: Boolean = false,
    val holder_id_at_time: String? = null,
    val funded_by_holder_id: String? = null,
    val linked_transaction_id: String? = null,
    val raw_sms_encrypted: String? = null,
    val dedupe_hash: String? = null,
    val category: String? = null,
    val tags: List<String>? = null,
    val original_currency: String? = null,
    val original_amount: Double? = null,
    val forex_markup_fee: Double? = null,
)

@Serializable
data class UpdateTransactionDto(
    val amount: Double? = null,
    val merchant: String? = null,
    val txn_date: String? = null,
    val is_paid: Boolean? = null,
    val holder_id_at_time: String? = null,
    val category: String? = null,
    val tags: List<String>? = null,
    val linked_transaction_id: String? = null,
)

@Serializable
data class PaymentDto(
    val id: String,
    val holder_id: String,
    val transaction_id: String? = null,
    val amount: String,
    val payment_date: String,
    val notes: String? = null,
    val created_at: String? = null,
)

@Serializable
data class CreatePaymentDto(
    val holder_id: String,
    val transaction_id: String? = null,
    val amount: Double,
    val payment_date: String,
    val notes: String? = null,
)

@Serializable
data class BankVariantDto(
    val name: String,
    val variants: List<String>,
)

@Serializable
data class BankVariantMetadataDto(
    val banks: List<BankVariantDto>,
)

@Serializable
data class DetectPaletteRequest(
    val bank: String,
    val network: String? = null,
    val variant: String? = null,
)

@Serializable
data class PaletteDto(
    val identified_card: String? = null,
    val confidence: Double? = null,
    val primary_hex: String,
    val secondary_hex: String? = null,
    val accent_hex: String? = null,
    val background_type: String? = null,
    val gradient_direction: String? = null,
    val svg: String? = null,
)

@Serializable
data class PaletteResponse(
    val identified_card: String? = null,
    val confidence: Double? = null,
    val primary_hex: String,
    val secondary_hex: String? = null,
    val accent_hex: String? = null,
    val background_type: String? = null,
    val gradient_direction: String? = null,
    val svg: String? = null,
)

@Serializable
data class DueItemDto(
    val cardId: String,
    val dueDate: String,
    val daysUntil: Int,
)

@Serializable
data class SpendByHolderDto(
    val holderId: String,
    val holderName: String,
    val isMe: Boolean = false,
    val spend: Double = 0.0,
)

@Serializable
data class TopMerchantDto(
    val merchant: String,
    val amount: Double = 0.0,
    val count: Int = 0,
)

@Serializable
data class DailySpendDto(
    val date: String,
    val dayLabel: String,
    val amount: Double = 0.0,
    val isToday: Boolean = false,
)

@Serializable
data class UpcomingBillDto(
    val merchant: String,
    val amount: Double = 0.0,
    val expectedDate: String,
)

@Serializable
data class ProjectionDto(
    val cardId: String,
    val currentCycleStart: String,
    val currentCycleEnd: String,
    val currentUnbilled: Double = 0.0,
    val upcomingBills: List<UpcomingBillDto> = emptyList(),
    val projectedTotal: Double = 0.0,
)

@Serializable
data class FriendDebtDto(
    val holderId: String,
    val holderName: String,
    val phone: String = "",
    val totalSpend: Double = 0.0,
    val totalPaid: Double = 0.0,
    val remainingToPay: Double = 0.0,
    val byCard: Map<String, Double> = emptyMap(),
    val rawByCard: Map<String, Double> = emptyMap(),
    /**
     * Per-card spend not yet flagged paid, before any cash or card payment is applied. This is
     * the "usage" the card tiles pair with to-collect; `rawByCard` is lifetime spend and would
     * sit oddly beside a live balance.
     */
    val unpaidByCard: Map<String, Double> = emptyMap(),
)

@Serializable
data class BudgetProgressDto(
    val id: String,
    val category: String,
    val limit: Double = 0.0,
    val spent: Double = 0.0,
    val progressPercent: Double = 0.0,
)

@Serializable
data class BudgetDto(
    val id: String,
    val user_id: String,
    val category: String,
    val limit_amount: String,
    val created_at: String? = null,
)

@Serializable
data class CreateBudgetDto(
    val category: String,
    val limit_amount: Double,
)

@Serializable
data class CardRecommendationDto(
    val card_id: String,
    val nickname: String,
    val bank: String,
    val network: String,
    val last4: String,
    val palette: PaletteDto? = null,
    val rewardEarned: Double = 0.0,
    val rewardCurrency: String = "points",
    val rateApplied: Double = 0.0,
)

@Serializable
data class CardCycleGroupDto(
    val label: String,
    /** null for the catch-all "Earlier transactions" bucket. */
    val start: String? = null,
    val end: String? = null,
    val transactionIds: List<String> = emptyList(),
    val total: Double = 0.0,
    val unpaidCount: Int = 0,
)

@Serializable
data class CardFriendBreakdownDto(
    val holderId: String,
    val holderName: String,
    val owed: Double = 0.0,
    val collectedInHand: Double = 0.0,
    /** Unpaid spend on this card by this friend — `owed` plus whatever cash has come in for it. */
    val usage: Double = 0.0,
)

/** Payload of GET dashboard/card/{cardId}. Every figure here is computed server-side. */
@Serializable
data class CardDetailDto(
    val cardId: String,
    val toCollect: Double = 0.0,
    val collectedInHand: Double = 0.0,
    /** Unpaid friend usage of this card, net of refunds. Not derivable from the two above. */
    val friendUsage: Double = 0.0,
    /** Total unpaid usage on this card across ALL holders (friends + me), net of refunds. */
    val totalCardUsage: Double = 0.0,
    /** Friend usage inside the cycle now running — what the next bill will ask for. */
    val friendCycleUsage: Double = 0.0,
    val friendBreakdown: List<CardFriendBreakdownDto> = emptyList(),
    val cycles: List<CardCycleGroupDto> = emptyList(),
    val currentHolderId: String? = null,
    val collectedByTransaction: Map<String, Double> = emptyMap(),
    /** Gross spend across the shared-limit group, paid or not. */
    val totalSpend: Double = 0.0,
    /** What the group currently owes the bank: unpaid spend less payments made to it. */
    val currentSpend: Double = 0.0,
    val sharedLimitGroup: List<String> = emptyList(),
)

@Serializable
data class HolderCardBreakdownDto(
    val cardId: String,
    val unpaidAmount: Double = 0.0,
    val grossAmount: Double = 0.0,
)

/** One entry of GET dashboard/holders — a friend's balance, computed server-side. */
@Serializable
data class HolderDetailDto(
    val holderId: String,
    val holderName: String,
    val phone: String = "",
    val relationship: String = "friend",
    val totalSpend: Double = 0.0,
    val totalPaid: Double = 0.0,
    val outstanding: Double = 0.0,
    val byCard: List<HolderCardBreakdownDto> = emptyList(),
)

@Serializable
data class DashboardSummaryDto(
    val totalSpend: Double = 0.0,
    val totalLimit: Double = 0.0,
    val totalUtilizationPercent: Double = 0.0,
    val friendTotalSpend: Double = 0.0,
    val friendTotalPaid: Double = 0.0,
    val friendRemainingToPay: Double = 0.0,
    val friendAdvanceInHand: Double = 0.0,
    val totalToCollect: Double = 0.0,
    val netPosition: Double = 0.0,
    val unpaidCount: Int = 0,
    val unpaidAmount: Double = 0.0,
    val monthlySpend: Double = 0.0,
    val prevMonthSpend: Double = 0.0,
    val avgDailySpend: Double = 0.0,
    val spendByNetwork: Map<String, Double> = emptyMap(),
    val spendByCard: Map<String, Double> = emptyMap(),
    val toCollectByCard: Map<String, Double> = emptyMap(),
    val dues: List<DueItemDto> = emptyList(),
    val spendByHolder: List<SpendByHolderDto> = emptyList(),
    val topMerchants: List<TopMerchantDto> = emptyList(),
    val dailySpend: List<DailySpendDto> = emptyList(),
    val projections: List<ProjectionDto> = emptyList(),
    val friendDebts: List<FriendDebtDto> = emptyList(),
    val totalRewards: Double = 0.0,
    val totalForex: Double = 0.0,
    val budgetProgress: List<BudgetProgressDto> = emptyList(),
)

// Reminder DTOs
@Serializable
data class ReminderDto(
    val id: String,
    val user_id: String,
    val card_id: String? = null,
    val reminder_type: String,
    val scheduled_for: String,
    val card_cycle_start: String? = null,
    val card_cycle_end: String? = null,
    @Serializable(with = FlexibleNullableDoubleSerializer::class)
    val threshold_amount: Double? = null,
    val requires_usage: Boolean = false,
    val status: String,
    val fired_at: String? = null,
    val dismissed_at: String? = null,
    val notified_via: List<String>? = null,
    val created_at: String,
    val updated_at: String,
)

@Serializable
data class CreateReminderDto(
    val card_id: String? = null,
    val reminder_type: String,
    val scheduled_for: String,
    val card_cycle_start: String? = null,
    val card_cycle_end: String? = null,
    val threshold_amount: Double? = null,
    val requires_usage: Boolean? = null,
)

@Serializable
data class NotificationPreferenceDto(
    val id: String,
    val user_id: String,
    val card_id: String? = null,
    val reminder_type: String,
    val days_before: Int? = null,
    val enabled: Boolean = true,
    val push_enabled: Boolean = true,
    val email_enabled: Boolean = false,
    val preferred_time: String = "09:00:00",
    val created_at: String,
    val updated_at: String,
)

@Serializable
data class UpdateNotificationPreferenceDto(
    val card_id: String? = null,
    val reminder_type: String,
    val days_before: Int? = null,
    val enabled: Boolean = true,
    val push_enabled: Boolean? = null,
    val email_enabled: Boolean? = null,
    val preferred_time: String? = null,
)

// Billing Cycle DTOs
@Serializable
data class BillingCycleDto(
    val id: String,
    val user_id: String,
    val card_id: String,
    val cycle_start: String,
    val cycle_end: String,
    val statement_date: String,
    val payment_due_date: String,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val total_spend: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val total_refunds: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val previous_balance: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val statement_amount: Double,
    @Serializable(with = FlexibleNullableDoubleSerializer::class)
    val minimum_due: Double? = null,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val paid_amount: Double = 0.0,
    val paid_on: String? = null,
    val status: String,
    val is_locked: Boolean = false,
    val statement_pdf_url: String? = null,
    val notes: String? = null,
    val created_at: String,
    val updated_at: String,
    val transaction_count: Int? = null,
    val card_payment_count: Int? = null,
)

@Serializable
data class BillingCycleDetailDto(
    val id: String,
    val user_id: String,
    val card_id: String,
    val cycle_start: String,
    val cycle_end: String,
    val statement_date: String,
    val payment_due_date: String,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val total_spend: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val total_refunds: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val previous_balance: Double = 0.0,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val statement_amount: Double,
    @Serializable(with = FlexibleNullableDoubleSerializer::class)
    val minimum_due: Double? = null,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val paid_amount: Double = 0.0,
    val paid_on: String? = null,
    val status: String,
    val is_locked: Boolean = false,
    val statement_pdf_url: String? = null,
    val notes: String? = null,
    val created_at: String,
    val updated_at: String,
    val transactions: List<TransactionDto> = emptyList(),
    val card_payments: List<CardPaymentItemDto> = emptyList(),
)

@Serializable
data class CardPaymentItemDto(
    val id: String,
    @Serializable(with = FlexibleDoubleSerializer::class)
    val amount: Double,
    val payment_date: String,
    val holder_name: String = "Unknown",
    val notes: String? = null,
)

@Serializable
data class CreateBillingCycleDto(
    val card_id: String,
    val cycle_start: String,
    val cycle_end: String,
    val statement_date: String,
    val payment_due_date: String,
    val statement_amount: Double,
    val minimum_due: Double? = null,
    val notes: String? = null,
)

@Serializable
data class UpdateBillingCycleDto(
    val paid_amount: Double? = null,
    val paid_on: String? = null,
    val status: String? = null,
    val is_locked: Boolean? = null,
    val statement_amount: Double? = null,
    val notes: String? = null,
)

// FCM Token Registration
@Serializable
data class FcmTokenRequest(
    val token: String,
    val device_type: String = "android",
)
