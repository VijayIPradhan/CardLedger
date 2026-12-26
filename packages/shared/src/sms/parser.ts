// packages/shared/src/sms/parser.ts
import type { SmsInput, ParseResult } from './types.js';
import { PARSER_RULES, FALLBACK_RULE } from './parserRules.js';
import { normalizeAmount, normalizeDate, normalizeMerchant } from './normalize.js';
import { dedupeHash as computeHash } from './dedupeHash.js';

const MAX_SMS_LENGTH = 2000;
const NON_TXN_RE =
  /\b(OTP|one[-\s]?time[-\s]?pass(?:word)?|verification code|declined|failed|unsuccessful|insufficient\s+(?:limit|balance|funds)|card\s+(?:is\s+)?blocked|credit\s+limit\s+(?:increase|is\s+ready)|pre[-\s]?approved|loan\s+offer)\b/i;

const COMPILED_RULES = PARSER_RULES.map((rule) => ({
  rule,
  regexes: rule.patterns.map((p) => new RegExp(p, rule.flags ?? 'i')),
}));
const COMPILED_FALLBACK = {
  rule: FALLBACK_RULE,
  regexes: FALLBACK_RULE.patterns.map((p) => new RegExp(p, FALLBACK_RULE.flags ?? 'i')),
};

function formatDateInTZ(tsMs: number, timeZone = 'Asia/Kolkata'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(tsMs));
  } catch {
    return new Date(tsMs).toISOString().split('T')[0];
  }
}

export async function parseSms(
  input: SmsInput,
  knownLast4s?: string[],
): Promise<ParseResult | null> {
  if (!input.body || input.body.length > MAX_SMS_LENGTH) return null;

  // Step 1: Reject OTP / declined / promotional non-transaction messages immediately
  if (NON_TXN_RE.test(input.body)) return null;

  // Step 2: Find matching bank rule by sender
  const matched =
    COMPILED_RULES.find(({ rule }) =>
      rule.senderPatterns.some((p) => input.sender.toUpperCase().includes(p.toUpperCase())),
    ) ?? null;

  // Step 3: Try bank rule first, then fallback
  const rulesToTry = matched ? [matched, COMPILED_FALLBACK] : [COMPILED_FALLBACK];

  for (const { rule, regexes } of rulesToTry) {
    for (const regex of regexes) {
      const match = regex.exec(input.body);
      if (!match?.groups) continue;

      const { amount: rawAmt, last4, date: rawDate, merchant: rawMerchant } = match.groups;

      if (!rawAmt) continue;
      const amount = normalizeAmount(rawAmt);
      if (!Number.isFinite(amount) || amount <= 0) continue;

      // Filter by known last 4 digits if provided — continue rather than aborting remaining rules
      if (last4 && knownLast4s && knownLast4s.length > 0 && !knownLast4s.includes(last4)) {
        continue;
      }

      // Check spend verbs BEFORE credited/received so "spent X ... cashback credited" stays spend
      const bodyLower = input.body.toLowerCase();
      let type: 'spend' | 'payment' = 'spend';
      if (/\b(spent|debited|purchased|charged)\b/.test(bodyLower)) {
        type = 'spend';
      } else if (
        /\b(refund|refunded|reversal|reversed|payment\s+received|bill\s+payment|credited\s+to\s+your\s+(?:credit\s+)?card)\b/.test(
          bodyLower,
        )
      ) {
        type = 'payment';
      } else if (/\b(credited|received)\b/.test(bodyLower)) {
        type = 'payment';
      }

      // If merchant is not captured by regex, try to extract it from word-bounded 'at ...'
      let merchant = rawMerchant;
      if (!merchant) {
        const atMatch = input.body.match(/\bat\s+([a-zA-Z0-9*.\s]+?)(?:\s+on|\.|$)/i);
        if (atMatch && atMatch[1]) {
          merchant = atMatch[1].trim();
        }
      }

      const isFallback = rule === FALLBACK_RULE;
      const hasAll = !!(rawAmt && last4 && rawDate && merchant);
      const confidence: 'high' | 'low' = !isFallback && hasAll ? 'high' : 'low';

      const hash = await computeHash(input);

      return {
        bank: rule.bank,
        last4: last4 ?? '',
        amount,
        merchant: normalizeMerchant(merchant ?? ''),
        date: rawDate ? normalizeDate(rawDate) : formatDateInTZ(input.timestamp ?? Date.now()),
        type,
        confidence,
        dedupeHash: hash,
        raw: input,
      };
    }
  }

  return null;
}
