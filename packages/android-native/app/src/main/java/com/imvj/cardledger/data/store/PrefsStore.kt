package com.imvj.cardledger.data.store

import android.content.Context
import androidx.datastore.preferences.core.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

class PrefsStore(private val context: Context) {
    private val ds get() = prefsDataStore(context)

    private val PIN = stringPreferencesKey("cl_pin_hash")
    private val BIO = booleanPreferencesKey("cl_biometric_enabled")
    private val REM = booleanPreferencesKey("cl_reminders_enabled")
    private val REM_DAYS = intPreferencesKey("cl_reminder_days")
    private val SMS_SETUP = booleanPreferencesKey("cl_sms_setup")
    private val AI_SMS_PARSING = booleanPreferencesKey("cl_ai_sms_parsing")
    private val REVIEW_QUEUE = stringPreferencesKey("cl_review_queue")
    private val PROCESSED_HASHES = stringSetPreferencesKey("cl_processed_hashes")
    private val COLLECTED_CARDS = stringSetPreferencesKey("cl_collected_cards")

    private fun pbkdf2Hash(pin: String, salt: ByteArray, iterations: Int = 100_000): String {
        val spec = PBEKeySpec(pin.toCharArray(), salt, iterations, 256)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val derived = factory.generateSecret(spec).encoded
        val saltHex = salt.joinToString("") { "%02x".format(it) }
        val hashHex = derived.joinToString("") { "%02x".format(it) }
        return "pbkdf2\$$iterations\$$saltHex\$$hashHex"
    }

    private fun hash(pin: String): String {
        val salt = ByteArray(16)
        SecureRandom().nextBytes(salt)
        return pbkdf2Hash(pin, salt)
    }

    private fun legacyHash(pin: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest((pin + "cl-salt-v1").toByteArray()).joinToString("") { "%02x".format(it) }
    }

    private fun hexToBytes(hex: String): ByteArray =
        ByteArray(hex.length / 2) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }

    suspend fun isPinSet(): Boolean = ds.data.map { it[PIN] != null }.first()
    suspend fun setPin(pin: String) { ds.edit { it[PIN] = hash(pin) } }
    suspend fun verifyPin(pin: String): Boolean {
        val stored = ds.data.map { it[PIN] }.first() ?: return false
        return if (stored.startsWith("pbkdf2$")) {
            val parts = stored.split('$')
            if (parts.size != 4) return false
            val iterations = parts[1].toIntOrNull() ?: return false
            val salt = hexToBytes(parts[2])
            MessageDigest.isEqual(
                pbkdf2Hash(pin, salt, iterations).toByteArray(),
                stored.toByteArray(),
            )
        } else {
            val matched = MessageDigest.isEqual(legacyHash(pin).toByteArray(), stored.toByteArray())
            // Transparently upgrade legacy hash to salted PBKDF2 on successful unlock
            if (matched) setPin(pin)
            matched
        }
    }

    suspend fun biometricEnabled(): Boolean = ds.data.map { it[BIO] ?: true }.first()
    suspend fun setBiometric(v: Boolean) { ds.edit { it[BIO] = v } }

    suspend fun remindersEnabled(): Boolean = ds.data.map { it[REM] ?: true }.first()
    suspend fun setReminders(v: Boolean) { ds.edit { it[REM] = v } }
    suspend fun reminderDays(): Int = ds.data.map { it[REM_DAYS] ?: 3 }.first()
    suspend fun setReminderDays(n: Int) { ds.edit { it[REM_DAYS] = n } }

    suspend fun smsSetupDone(): Boolean = ds.data.map { it[SMS_SETUP] ?: false }.first()
    suspend fun setSmsSetup(v: Boolean) { ds.edit { it[SMS_SETUP] = v } }

    val aiSmsParsingFlow = ds.data.map { it[AI_SMS_PARSING] ?: false }
    suspend fun aiSmsParsingEnabled(): Boolean = aiSmsParsingFlow.first()
    suspend fun setAiSmsParsing(v: Boolean) { ds.edit { it[AI_SMS_PARSING] = v } }

    suspend fun getReviewQueueJson(): String = ds.data.map { it[REVIEW_QUEUE] ?: "[]" }.first()
    suspend fun setReviewQueueJson(json: String) { ds.edit { it[REVIEW_QUEUE] = json } }

    suspend fun getProcessedHashes(): Set<String> = ds.data.map { it[PROCESSED_HASHES] ?: emptySet() }.first()
    suspend fun setProcessedHashes(hashes: Set<String>) { ds.edit { it[PROCESSED_HASHES] = hashes } }

    suspend fun getCollectedCards(): Set<String> = ds.data.map { it[COLLECTED_CARDS] ?: emptySet() }.first()
    suspend fun toggleCollectedCard(cardId: String) {
        ds.edit { prefs ->
            val current = prefs[COLLECTED_CARDS] ?: emptySet()
            if (current.contains(cardId)) {
                prefs[COLLECTED_CARDS] = current - cardId
            } else {
                prefs[COLLECTED_CARDS] = current + cardId
            }
        }
    }

    /** Clears all account-specific preferences and cached SMS data on logout. */
    suspend fun clearUserState() {
        ds.edit { prefs ->
            prefs.remove(PIN)
            prefs.remove(REVIEW_QUEUE)
            prefs.remove(PROCESSED_HASHES)
            prefs.remove(COLLECTED_CARDS)
            prefs.remove(SMS_SETUP)
            prefs.remove(AI_SMS_PARSING)
        }
    }
}
