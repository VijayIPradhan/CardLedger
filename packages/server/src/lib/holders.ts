import { and, eq } from 'drizzle-orm';
import { resolveHolder } from '@cardledger/shared';
import { db } from '../db/index.js';
import { assignments, cards, holders, transactions } from '../db/schema.js';

/**
 * Who had the card on `date`: the assignment covering that date, else the card's first
 * assignment, else the user's own "me" holder. Null only if the user has no "me" holder.
 */
export async function resolveCardHolder(
  userId: string,
  cardId: string,
  date: string,
): Promise<string | null> {
  const rows = await db.select().from(assignments).where(eq(assignments.card_id, cardId));
  const mapped = rows.map((a) => ({
    id: a.id,
    card_id: a.card_id,
    holder_id: a.holder_id,
    handed_over_date: String(a.handed_over_date),
    returned_date: a.returned_date ? String(a.returned_date) : null,
    created_at: String(a.created_at),
  }));
  const resolved = resolveHolder(cardId, date, mapped) ?? mapped[0]?.holder_id ?? null;
  if (resolved) return resolved;
  return (await meHolderId(userId)) ?? null;
}

export async function meHolderId(userId: string): Promise<string | undefined> {
  const [me] = await db
    .select({ id: holders.id })
    .from(holders)
    .where(and(eq(holders.relationship, 'me'), eq(holders.user_id, userId)))
    .limit(1);
  return me?.id;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** True if the holder exists and belongs to the user. */
export async function ownsHolder(userId: string, holderId: string): Promise<boolean> {
  if (!isUuid(holderId)) return false;
  const [h] = await db
    .select({ id: holders.id })
    .from(holders)
    .where(and(eq(holders.id, holderId), eq(holders.user_id, userId)));
  return !!h;
}

/** True if the card exists and belongs to the user. */
export async function ownsCard(userId: string, cardId: string): Promise<boolean> {
  if (!isUuid(cardId)) return false;
  const [c] = await db
    .select({ id: cards.id })
    .from(cards)
    .where(and(eq(cards.id, cardId), eq(cards.user_id, userId)));
  return !!c;
}

/** True if the transaction exists on a card owned by the user (and matches cardId when provided). */
export async function ownsTransaction(
  userId: string,
  transactionId: string,
  cardId?: string,
): Promise<boolean> {
  if (!isUuid(transactionId)) return false;
  const conditions = [eq(transactions.id, transactionId), eq(cards.user_id, userId)];
  if (cardId) conditions.push(eq(transactions.card_id, cardId));
  const [t] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .innerJoin(cards, eq(transactions.card_id, cards.id))
    .where(and(...conditions));
  return !!t;
}
