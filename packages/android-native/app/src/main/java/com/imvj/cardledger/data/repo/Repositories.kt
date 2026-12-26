package com.imvj.cardledger.data.repo

import com.imvj.cardledger.data.net.*
import retrofit2.HttpException

private suspend fun <T> call(block: suspend () -> T): Result<T> =
    try { Result.success(block()) } catch (e: Exception) { Result.failure(e) }

fun isConflict(e: Throwable): Boolean = e is HttpException && e.code() == 409
fun isUnauthorized(e: Throwable): Boolean = e is HttpException && e.code() == 401

class AuthRepository(private val api: ApiService) {
    suspend fun login(username: String, password: String): Result<String> =
        call { api.login(LoginRequest(username, password)).token }
    suspend fun loginWithGoogle(idToken: String): Result<String> =
        call { api.loginWithGoogle(GoogleLoginRequest(idToken)).token }
}

private fun ensureSuccess(res: retrofit2.Response<Unit>) {
    if (!res.isSuccessful) throw HttpException(res)
}

class CardRepository(private val api: ApiService) {
    suspend fun list() = call { api.getCards() }
    suspend fun get(id: String) = call { api.getCard(id) }
    suspend fun create(b: CreateCardDto) = call { api.createCard(b) }
    suspend fun update(id: String, b: CreateCardDto) = call { api.updateCard(id, b) }
    suspend fun delete(id: String) = call { ensureSuccess(api.deleteCard(id)) }
}

class HolderRepository(private val api: ApiService) {
    suspend fun list() = call { api.getHolders() }
    suspend fun create(b: CreateHolderDto) = call { api.createHolder(b) }
    suspend fun update(id: String, b: CreateHolderDto) = call { api.updateHolder(id, b) }
    suspend fun delete(id: String) = call { ensureSuccess(api.deleteHolder(id)) }
}

class AssignmentRepository(private val api: ApiService) {
    suspend fun list(cardId: String? = null, active: Boolean? = null) =
        call { api.getAssignments(cardId, if (active == true) "true" else null) }
    suspend fun create(b: CreateAssignmentDto) = call { api.createAssignment(b) }
    suspend fun returnCard(id: String) = call {
        val today = java.time.LocalDate.now().toString()
        api.updateAssignment(id, UpdateAssignmentDto(returned_date = today))
    }
    suspend fun delete(id: String) = call { ensureSuccess(api.deleteAssignment(id)) }
}

class TransactionRepository(private val api: ApiService) {
    suspend fun list(cardId: String? = null, holderId: String? = null) = call { api.getTransactions(cardId, holderId) }
    suspend fun create(b: CreateTransactionDto) = call { api.createTransaction(b) }
    suspend fun createCardPayment(b: CreateCardPaymentDto) = call { api.createCardPayment(b) }
    suspend fun update(id: String, b: UpdateTransactionDto) = call { api.updateTransaction(id, b) }
    suspend fun delete(id: String) = call { ensureSuccess(api.deleteTransaction(id)) }
}

class MetadataRepository(private val api: ApiService) {
    suspend fun getBankMetadata() = call { api.getBankMetadata() }
}

class PaymentRepository(private val api: ApiService) {
    suspend fun list(holderId: String? = null) = call { api.getPayments(holderId) }
    suspend fun create(b: CreatePaymentDto) = call { api.createPayment(b) }
    suspend fun deleteByTransactionId(txnId: String) = call { ensureSuccess(api.deletePaymentByTransaction(txnId)) }
}

/**
 * The single source of every money figure in the app.
 *
 * All financial math lives on the server (@cardledger/shared). Nothing downstream of this
 * repository recomputes spend, debt or utilisation — screens format what these return.
 */
class DashboardRepository(private val api: ApiService) {
    suspend fun getSummary() = call { api.getDashboardSummary() }
    suspend fun getCardDetail(cardId: String) = call { api.getCardDetail(cardId) }
    suspend fun getHolderDetails() = call { api.getHolderDetails() }
}

class BillingCycleRepository(private val api: ApiService) {
    suspend fun list(cardId: String? = null, status: String? = null) = call { api.getBillingCycles(cardId, status) }
    suspend fun get(id: String) = call { api.getBillingCycleDetail(id) }
    suspend fun create(b: CreateBillingCycleDto) = call { api.createBillingCycle(b) }
    suspend fun update(id: String, b: UpdateBillingCycleDto) = call { api.updateBillingCycle(id, b) }
    suspend fun close(id: String) = call { api.closeBillingCycle(id) }
}
