// packages/shared/src/sms/dedupeHash.ts
import type { SmsInput } from './types.js';

export async function dedupeHash(input: SmsInput): Promise<string> {
  const tsBucket = input.timestamp !== undefined ? Math.floor(input.timestamp / 60_000) : null;
  const raw = JSON.stringify([
    input.sender.trim().toUpperCase(),
    input.body.replace(/\s+/g, ' ').trim(),
    tsBucket,
  ]);
  const encoder = new TextEncoder();
  const data = encoder.encode(raw);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}
