package com.imvj.cardledger.domain

import kotlin.math.roundToLong

data class BillAmount(val transactionId: String, val remainingAmount: Double)
data class PaymentAllocation(val transactionId: String, val amount: Double)
data class DistributionResult(val allocations: List<PaymentAllocation>, val excess: Double)

private fun toPaise(rupees: Double): Long {
    if (!rupees.isFinite() || rupees <= 0.0) return 0L
    return (rupees * 100.0).roundToLong()
}

fun distributePayment(paymentAmount: Double, bills: List<BillAmount>): DistributionResult {
    var left = toPaise(paymentAmount)
    if (left == 0L || bills.isEmpty()) {
        return DistributionResult(
            allocations = emptyList(),
            excess = left / 100.0
        )
    }

    val allocations = mutableListOf<PaymentAllocation>()

    for (bill in bills) {
        if (left == 0L) break
        val take = minOf(left, toPaise(bill.remainingAmount))
        if (take == 0L) continue
        allocations.add(PaymentAllocation(bill.transactionId, take / 100.0))
        left -= take
    }

    return DistributionResult(allocations, left / 100.0)
}
