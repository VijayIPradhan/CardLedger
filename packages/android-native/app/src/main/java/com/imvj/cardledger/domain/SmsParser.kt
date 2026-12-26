package com.imvj.cardledger.domain

import java.security.MessageDigest
import kotlinx.serialization.Serializable

@Serializable
data class SmsInput(val sender: String, val body: String, val timestamp: Long)
@Serializable
data class ParseResult(
    val bank: String, val last4: String, val amount: Double, val merchant: String,
    val date: String, val type: String, val is_paid: Boolean = false, val confidence: String, val dedupeHash: String, val raw: SmsInput,
)

private data class Rule(val bank: String, val senders: List<String>, val patterns: List<Regex>)

private val OTP_PATTERNS = listOf(
    Regex("\\bOTP\\b", RegexOption.IGNORE_CASE),
    Regex("one[-\\s]?time[-\\s]?pass", RegexOption.IGNORE_CASE),
    Regex("verification code", RegexOption.IGNORE_CASE),
    Regex("\\bOTP\\s+is\\b", RegexOption.IGNORE_CASE),
    Regex("\\bCVV\\b", RegexOption.IGNORE_CASE),
    Regex("\\bdo\\s+not\\s+share\\b", RegexOption.IGNORE_CASE),
    Regex("\\bvalid\\s+for\\s+\\d+\\s+min", RegexOption.IGNORE_CASE),
    Regex("\\bexpires?\\s+in\\s+\\d+\\s+min", RegexOption.IGNORE_CASE),
    Regex("\\bPIN\\s+is\\b", RegexOption.IGNORE_CASE),
    Regex("\\bsecurity\\s+code\\b", RegexOption.IGNORE_CASE),
    Regex("\\bverification\\s+PIN\\b", RegexOption.IGNORE_CASE),
    Regex("\\b2FA\\b", RegexOption.IGNORE_CASE),
    Regex("\\bpasscode\\b", RegexOption.IGNORE_CASE),
)

/** Returns true if the SMS body is an OTP/security message (not a transaction). */
fun isOtpMessage(body: String): Boolean = OTP_PATTERNS.any { it.containsMatchIn(body) }

private val MONTHS = mapOf(
    "jan" to 1, "feb" to 2, "mar" to 3, "apr" to 4, "may" to 5, "jun" to 6,
    "jul" to 7, "aug" to 8, "sep" to 9, "oct" to 10, "nov" to 11, "dec" to 12,
)

private fun ci(p: String) = Regex(p, RegexOption.IGNORE_CASE)

private const val MAX_SMS_LENGTH = 2000
private val NON_TXN_RE = Regex(
    """\b(declined|failed|unsuccessful|insufficient\s+(?:limit|balance|funds)|card\s+(?:is\s+)?blocked|credit\s+limit\s+(?:increase|is\s+ready)|pre[-\s]?approved|loan\s+offer)\b""",
    RegexOption.IGNORE_CASE,
)

private val RULES = listOf(
    Rule("HDFC", listOf("BZ-HDFCBK", "HD-HDFCBK", "HDFCBK"), listOf(
        ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent on HDFC Bank[^.\n]{0,60}?Card\s+(?:XX|ending\s*)(?<last4>\d{4})\b\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)\s+on\s+(?<date>\d{2}-\d{2}-\d{4})"""))),
    Rule("ICICI", listOf("BZ-ICICIB", "ICICIB", "ICICIBK"), listOf(
        ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent on\s+.{1,60}?Card ending\s+(?<last4>\d{4})\b\s+on\s+(?<date>[A-Za-z]+ \d{1,2},? \d{4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)"""))),
    Rule("SBI", listOf("AD-SBIINB", "SBI-UPI", "SBIINB", "SBICRD"), listOf(
        ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+debited from SBI Credit Card\s+(?:XX|ending\s*)(?<last4>\d{4})\b\s+on\s+(?<date>\d{2}/\d{2}/\d{4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)"""))),
    Rule("Axis", listOf("AX-AXISBK", "AXISBK"), listOf(
        ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent (?:via|on) (?:your )?[^.\n]{0,60}?Axis Bank Card ending\s+(?<last4>\d{4})\b\s+on\s+(?<date>\d{2}-[A-Za-z]{3}-\d{2,4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)"""))),
)

private val FALLBACK = Rule("UNKNOWN", emptyList(), listOf(
    ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent at\s+(?<merchant>[^.\n]{1,60}?)\s+on\s+(?<date>[\d/\-]+)"""),
    ci("""(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)[^.\n]{0,80}?\bcard\b[^.\n]{0,40}?(?:ending|XX|x{2,4})\s*(?<last4>\d{4})\b"""),
))

private fun groupOrNull(m: MatchResult, name: String): String? =
    try { m.groups[name]?.value } catch (e: Exception) { null }

private fun normalizeAmount(raw: String): Double {
    val cleaned = raw.replace(Regex("^(Rs\\.?|₹|INR)\\s*", RegexOption.IGNORE_CASE), "").replace(",", "").trim()
    if (!Regex("^\\d+(?:\\.\\d+)?$").matches(cleaned)) return Double.NaN
    return cleaned.toDoubleOrNull() ?: Double.NaN
}

private fun normalizeDate(raw: String): String {
    val s = raw.trim()
    Regex("^(\\d{1,2})[-/](\\d{1,2})[-/](\\d{4})$").find(s)?.let {
        val (d, mm, yy) = it.destructured; return "%s-%02d-%02d".format(yy, mm.toInt(), d.toInt())
    }
    Regex("^(\\d{1,2})[-\\s]([A-Za-z]{3})[-\\s](\\d{2,4})$").find(s)?.let {
        val (d, mon, yr) = it.destructured
        val month = MONTHS[mon.lowercase()] ?: return s
        val y = if (yr.length == 2) "20$yr" else yr
        return "%s-%02d-%02d".format(y, month, d.toInt())
    }
    Regex("^([A-Za-z]{3})\\s+(\\d{1,2}),?\\s+(\\d{4})$").find(s)?.let {
        val (mon, d, y) = it.destructured
        val month = MONTHS[mon.lowercase()] ?: return s
        return "%s-%02d-%02d".format(y, month, d.toInt())
    }
    return s
}

private fun normalizeMerchant(raw: String) = raw.replace(Regex("\\s+"), " ").trim()

fun dedupeHash(input: SmsInput): String {
    val tsBucket = input.timestamp / 60_000L
    val senderNorm = input.sender.trim().uppercase()
    val bodyNorm = input.body.replace(Regex("\\s+"), " ").trim()
    val raw = "${senderNorm.length}:$senderNorm|${bodyNorm.length}:$bodyNorm|$tsBucket"
    val md = MessageDigest.getInstance("SHA-256")
    return md.digest(raw.toByteArray()).joinToString("") { "%02x".format(it) }
}

private val SPEND_VERB_RE = Regex("""\b(spent|debited|purchased|charged)\b""", RegexOption.IGNORE_CASE)
private val REFUND_VERB_RE = Regex("""\b(refund|refunded|reversal|reversed|payment\s+received|bill\s+payment|credited|received)\b""", RegexOption.IGNORE_CASE)
private val AT_MERCHANT_RE = Regex("""\bat\s+([a-zA-Z0-9*.\s]+?)(?:\s+on|\.|$)""", RegexOption.IGNORE_CASE)

fun parseSms(input: SmsInput, knownLast4s: List<String>? = null): ParseResult? {
    if (input.body.isBlank() || input.body.length > MAX_SMS_LENGTH) return null
    if (isOtpMessage(input.body) || NON_TXN_RE.containsMatchIn(input.body)) return null
    val senderUpper = input.sender.uppercase()
    val matched = RULES.firstOrNull { r -> r.senders.any { senderUpper.contains(it.uppercase()) } }
    val rules = if (matched != null) listOf(matched, FALLBACK) else listOf(FALLBACK)
    for (rule in rules) {
        for (pattern in rule.patterns) {
            val m = pattern.find(input.body) ?: continue
            val rawAmt = groupOrNull(m, "amount") ?: continue
            val amount = normalizeAmount(rawAmt)
            if (!amount.isFinite() || amount <= 0.0) continue
            val last4 = groupOrNull(m, "last4")

            if (last4 != null && !knownLast4s.isNullOrEmpty() && !knownLast4s.contains(last4)) {
                continue
            }

            val rawDate = groupOrNull(m, "date")
            val rawMerchant = groupOrNull(m, "merchant")

            val type = when {
                SPEND_VERB_RE.containsMatchIn(input.body) -> "spend"
                REFUND_VERB_RE.containsMatchIn(input.body) -> "refund"
                else -> "spend"
            }

            val merchant = rawMerchant ?: AT_MERCHANT_RE.find(input.body)?.groupValues?.getOrNull(1)?.trim()

            val isFallback = rule.bank == "UNKNOWN"
            val hasAll = last4 != null && rawDate != null && merchant != null
            val confidence = if (!isFallback && hasAll) "high" else "low"
            return ParseResult(
                bank = rule.bank,
                last4 = last4 ?: "",
                amount = amount,
                merchant = normalizeMerchant(merchant ?: ""),
                date = if (rawDate != null) normalizeDate(rawDate)
                       else java.time.Instant.ofEpochMilli(input.timestamp).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString(),
                type = type,
                is_paid = false,
                confidence = confidence,
                dedupeHash = dedupeHash(input),
                raw = input,
            )
        }
    }
    return null
}
