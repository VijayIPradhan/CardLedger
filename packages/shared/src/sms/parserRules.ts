// packages/shared/src/sms/parserRules.ts
import type { ParserRule } from './types.js';

// Named-group regex patterns for each bank.
// Required groups: amount, last4, date, merchant → confidence = 'high'
// Missing any group → confidence = 'low'
export const PARSER_RULES: ParserRule[] = [
  {
    bank: 'HDFC',
    senderPatterns: ['BZ-HDFCBK', 'HD-HDFCBK', 'HDFCBK'],
    patterns: [
      // "Rs.1,500.00 spent on HDFC Bank Millennia Credit Card XX9876 at Swiggy on 01-06-2026."
      String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent on HDFC Bank[^.\n]{0,60}?Card\s+(?:XX|ending\s*)(?<last4>\d{4})\b\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)\s+on\s+(?<date>\d{2}-\d{2}-\d{4})`,
    ],
  },
  {
    bank: 'ICICI',
    senderPatterns: ['BZ-ICICIB', 'ICICIB', 'ICICIBK'],
    patterns: [
      // "ICICI Bank: Rs.899.00 spent on Amazon Pay Card ending 5432 on Jun 01, 2026 at Amazon."
      String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent on\s+.{1,60}?Card ending\s+(?<last4>\d{4})\b\s+on\s+(?<date>[A-Za-z]+ \d{1,2},? \d{4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)`,
    ],
  },
  {
    bank: 'SBI',
    senderPatterns: ['AD-SBIINB', 'SBI-UPI', 'SBIINB', 'SBICRD'],
    patterns: [
      // "Rs.2,300.50 debited from SBI Credit Card XX1111 on 01/06/2026 at Big Bazaar."
      String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+debited from SBI Credit Card\s+(?:XX|ending\s*)(?<last4>\d{4})\b\s+on\s+(?<date>\d{2}\/\d{2}\/\d{4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)`,
    ],
  },
  {
    bank: 'Axis',
    senderPatterns: ['AX-AXISBK', 'AXISBK'],
    patterns: [
      // "Rs.1,999.00 spent via your Flipkart Axis Bank Card ending 7890 on 01-Jun-26 at Flipkart."
      String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent (?:via|on) (?:your )?[^.\n]{0,60}?Axis Bank Card ending\s+(?<last4>\d{4})\b\s+on\s+(?<date>\d{2}-[A-Za-z]{3}-\d{2,4})\s+at\s+(?<merchant>[A-Za-z0-9&'.*\- ]+?)(?:\.|$)`,
    ],
  },
];

// Fallback: tried when no bank rule matches the sender (bounded spans prevent ReDoS)
export const FALLBACK_RULE: ParserRule = {
  bank: 'UNKNOWN',
  senderPatterns: [],
  patterns: [
    // Generic spend pattern — captures amount + merchant + date, no last4 → always low confidence
    String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)\s+spent at\s+(?<merchant>[^.\n]{1,60}?)\s+on\s+(?<date>[\d\/\-]+)`,
    // Generic debit pattern — bounded gap to avoid quadratic backtracking
    String.raw`(?:Rs\.?|INR|₹)\s*(?<amount>\d[\d,]*(?:\.\d{1,2})?)[^.\n]{0,80}?\bcard\b[^.\n]{0,40}?(?:ending|XX|x{2,4})\s*(?<last4>\d{4})\b`,
  ],
};
