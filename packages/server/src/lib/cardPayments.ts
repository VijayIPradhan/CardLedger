import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  distributePayment,
  type CardPaymentAllocation,
  type CreateCardPaymentInput,
  type UpdateCardPaymentInput,
} from '@cardledger/shared';
import { db } from '../db/index.js';
import { card_payments, cards, transactions } from '../db/schema.js';
import {
  allocatedTransactionIds,
  loadAllocations,
  recomputeSettlement,
  replaceAllocations,
  type Tx,
} from '../db/allocations.js';
import { isUuid, ownsHolder, resolveCardHolder } from './holders.js';

/**
 * Card payments: one row per payment to a card's bank, applied to spend through
 * card_payment_allocations. Every write path (POST/PATCH/DELETE /card-payments and the older
 * bill_payment branch of /transactions) goes through here, so the rules live in one place:
 *
 * 1. a payment is allocated at most its own amount;
 * 2. a transaction is allocated at most what it costs;
 * 3. allocations only name spend on the payment's own card;
 * 4. settlement (payments_received / is_paid) is recomputed in the same DB transaction.
 *
 * The transactions a payment touches are locked FOR UPDATE (in sorted UUID order to prevent
 * deadlocks) before their remaining amounts are read.
 */

export class CardPaymentError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

type CardPaymentRow = typeof card_payments.$inferSelect;
export type CardPaymentWithAllocations = CardPaymentRow & { allocations: CardPaymentAllocation[] };

type AllocationSpec =
  | { allocations: Array<{ transaction_id: string; amount: number }> }
  | { transaction_ids: string[] }
  | Record<string, never>;

/** Strict decimal-string / finite-number conversion to integer paise (avoids 1.005 * 100 drift). */
function paise(rupees: number | string): number {
  const s = typeof rupees === 'number' ? rupees.toFixed(2) : String(rupees).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return 0;
  const sign = m[1] === '-' ? -1 : 1;
  const whole = Number(m[2]);
  const frac = (m[3] ?? '').padEnd(2, '0').slice(0, 2);
  return sign * (whole * 100 + Number(frac));
}

/** A card payment in the transaction shape the clients list (`type: 'bill_payment'`). */
export function billPaymentRow(p: CardPaymentWithAllocations) {
  const allocated = p.allocations.reduce((sum, a) => sum + paise(a.amount), 0);
  return {
    id: p.id,
    card_id: p.card_id,
    amount: p.amount,
    merchant: p.notes || 'Payment to Bank',
    txn_date: isoDay(p.payment_date),
    source: 'manual',
    type: 'bill_payment',
    category: null,
    tags: null,
    original_currency: null,
    original_amount: null,
    forex_markup_fee: null,
    reward_earned: null,
    reward_currency: null,
    is_paid: true, // bill payments don't have is_paid
    holder_id_at_time: p.holder_id, // map holder_id to holder_id_at_time
    // Older clients read a single link; only meaningful when there is exactly one.
    linked_transaction_id: p.allocations.length === 1 ? p.allocations[0].transaction_id : null,
    allocations: p.allocations,
    unallocated_amount: (Math.max(0, paise(p.amount) - allocated) / 100).toFixed(2),
    raw_sms_encrypted: null,
    dedupe_hash: null,
    created_at: p.created_at,
    bank_paid_amount: 0,
  };
}

/** The user's card payment, or null if it does not exist or is someone else's. */
export async function findCardPayment(
  userId: string,
  id: string,
): Promise<CardPaymentWithAllocations | null> {
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ payment: card_payments })
    .from(card_payments)
    .innerJoin(cards, eq(card_payments.card_id, cards.id))
    .where(and(eq(card_payments.id, id), eq(cards.user_id, userId)));
  if (!row) return null;
  const allocations = (await loadAllocations([id])).get(id) ?? [];
  return { ...row.payment, allocations };
}

export async function createCardPayment(
  userId: string,
  input: CreateCardPaymentInput,
): Promise<CardPaymentWithAllocations> {
  const [card] = await db
    .select({ id: cards.id })
    .from(cards)
    .where(and(eq(cards.id, input.card_id), eq(cards.user_id, userId)));
  if (!card) throw new CardPaymentError('Card not found', 404);

  const holderId = await payerFor(
    userId,
    input.card_id,
    input.payment_date,
    input.funded_by_holder_id,
  );

  const id = await db.transaction(async (tx) => {
    const [payment] = await tx
      .insert(card_payments)
      .values({
        card_id: input.card_id,
        holder_id: holderId,
        amount: input.amount.toFixed(2),
        payment_date: input.payment_date,
        notes: input.notes || 'Bill Payment',
      })
      .returning();
    const allocations = await planAllocations(tx, payment, input.amount, specOf(input));
    await writeAllocations(tx, payment, allocations, []);
    return payment.id;
  });
  return (await findCardPayment(userId, id))!;
}

export async function updateCardPayment(
  userId: string,
  id: string,
  input: UpdateCardPaymentInput,
): Promise<CardPaymentWithAllocations> {
  if (!isUuid(id)) throw new CardPaymentError('Not found', 404);

  await db.transaction(async (tx) => {
    // Verify ownership and lock the payment row INSIDE the transaction before reading allocations.
    const [owned] = await tx
      .select({ id: card_payments.id })
      .from(card_payments)
      .innerJoin(cards, eq(card_payments.card_id, cards.id))
      .where(and(eq(card_payments.id, id), eq(cards.user_id, userId)));
    if (!owned) throw new CardPaymentError('Not found', 404);

    const [current] = await tx
      .select()
      .from(card_payments)
      .where(eq(card_payments.id, id))
      .for('update');
    const currentAllocations = (await loadAllocations([id], tx)).get(id) ?? [];

    const holderId = input.funded_by_holder_id
      ? await payerFor(
          userId,
          current.card_id,
          input.payment_date ?? current.payment_date,
          input.funded_by_holder_id,
        )
      : undefined;

    const changes = {
      ...(input.amount !== undefined && { amount: input.amount.toFixed(2) }),
      ...(input.payment_date !== undefined && { payment_date: input.payment_date }),
      ...(input.notes !== undefined && { notes: input.notes }),
      ...(holderId && { holder_id: holderId }),
    };

    const [payment] =
      Object.keys(changes).length > 0
        ? await tx.update(card_payments).set(changes).where(eq(card_payments.id, id)).returning()
        : [current];
    const amount = paise(payment.amount) / 100;

    let spec = specOf(input);
    if (!('allocations' in spec) && !('transaction_ids' in spec) && input.amount !== undefined) {
      // A payment wholly against one transaction stays wholly against it when its amount changes.
      const [only] = currentAllocations;
      if (currentAllocations.length === 1 && paise(only.amount) === paise(current.amount)) {
        spec = { transaction_ids: [only.transaction_id] };
      }
    }

    if ('allocations' in spec || 'transaction_ids' in spec) {
      const before = currentAllocations.map((a) => a.transaction_id);
      const allocations = await planAllocations(tx, payment, amount, spec);
      await writeAllocations(tx, payment, allocations, before);
    } else {
      const allocated = currentAllocations.reduce((sum, a) => sum + paise(a.amount), 0);
      if (allocated > paise(amount)) {
        throw new CardPaymentError(
          `Payment is allocated ${(allocated / 100).toFixed(2)}; it cannot be less than that`,
        );
      }
    }
  });
  return (await findCardPayment(userId, id))!;
}

/** Deletes the payment; what it settled is recomputed from the allocations that remain. */
export async function deleteCardPayment(userId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  return db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: card_payments.id })
      .from(card_payments)
      .innerJoin(cards, eq(card_payments.card_id, cards.id))
      .where(and(eq(card_payments.id, id), eq(cards.user_id, userId)));
    if (!owned) return false;
    await tx
      .select({ id: card_payments.id })
      .from(card_payments)
      .where(eq(card_payments.id, id))
      .for('update');
    const affected = await allocatedTransactionIds(tx, id);
    await tx.delete(card_payments).where(eq(card_payments.id, id));
    await recomputeSettlement(tx, affected);
    return true;
  });
}

/**
 * Older Android builds send a split payment as the full payment followed by one request per
 * share. Merge inside a single locked transaction so concurrent shares never lose updates.
 */
export async function addShareToPayment(
  userId: string,
  paymentId: string,
  cardId: string,
  transactionId: string | undefined,
  amount: number,
): Promise<CardPaymentWithAllocations> {
  if (!isUuid(paymentId)) throw new CardPaymentError('Parent payment is not on this card');

  await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: card_payments.id })
      .from(card_payments)
      .innerJoin(cards, eq(card_payments.card_id, cards.id))
      .where(and(eq(card_payments.id, paymentId), eq(cards.user_id, userId)));
    if (!owned) throw new CardPaymentError('Parent payment is not on this card');

    const [payment] = await tx
      .select()
      .from(card_payments)
      .where(eq(card_payments.id, paymentId))
      .for('update');
    if (payment.card_id !== cardId) {
      throw new CardPaymentError('Parent payment is not on this card');
    }
    if (!transactionId) return;

    const currentAllocations = (await loadAllocations([paymentId], tx)).get(paymentId) ?? [];
    const mergedPaise = new Map(currentAllocations.map((a) => [a.transaction_id, paise(a.amount)]));
    mergedPaise.set(transactionId, (mergedPaise.get(transactionId) ?? 0) + paise(amount));

    const spec: AllocationSpec = {
      allocations: [...mergedPaise].map(([transaction_id, p]) => ({
        transaction_id,
        amount: p / 100,
      })),
    };
    const before = currentAllocations.map((a) => a.transaction_id);
    const planned = await planAllocations(tx, payment, paise(payment.amount) / 100, spec);
    await writeAllocations(tx, payment, planned, before);
  });
  return (await findCardPayment(userId, paymentId))!;
}

function specOf(input: {
  allocations?: AllocationSpecItem[];
  transaction_ids?: string[];
}): AllocationSpec {
  if (input.allocations) return { allocations: input.allocations };
  if (input.transaction_ids) return { transaction_ids: input.transaction_ids };
  return {};
}
type AllocationSpecItem = { transaction_id: string; amount: number };

/** Who paid: the funder if given (must be the user's), else whoever had the card that day. */
async function payerFor(
  userId: string,
  cardId: string,
  date: unknown,
  fundedBy: string | undefined,
): Promise<string> {
  if (fundedBy) {
    if (!(await ownsHolder(userId, fundedBy))) throw new CardPaymentError('Unknown holder');
    return fundedBy;
  }
  const holderId = await resolveCardHolder(userId, cardId, isoDay(date));
  if (!holderId) throw new CardPaymentError('No holder found for this card', 422);
  return holderId;
}

/**
 * Turns an allocation spec into concrete allocations, checking rules 1-3. Locks the named
 * transactions in sorted UUID order to prevent deadlocks.
 */
async function planAllocations(
  tx: Tx,
  payment: CardPaymentRow,
  amount: number,
  spec: AllocationSpec,
): Promise<AllocationSpecItem[]> {
  const ids =
    'allocations' in spec
      ? spec.allocations.map((a) => a.transaction_id)
      : 'transaction_ids' in spec
        ? spec.transaction_ids
        : [];
  if (ids.length === 0) return [];
  if (new Set(ids).size !== ids.length) throw new CardPaymentError('A transaction is listed twice');

  const sortedIds = [...ids].sort();
  const locked = await tx
    .select({
      id: transactions.id,
      card_id: transactions.card_id,
      amount: transactions.amount,
      type: transactions.type,
    })
    .from(transactions)
    .where(inArray(transactions.id, sortedIds))
    .orderBy(asc(transactions.id))
    .for('update');
  const byId = new Map(locked.map((t) => [t.id, t]));
  for (const tid of ids) {
    const t = byId.get(tid);
    if (!t || t.card_id !== payment.card_id) {
      throw new CardPaymentError('Linked transaction is not on this card');
    }
    if (t.type !== 'spend') throw new CardPaymentError('Only spend can be settled by a payment');
  }

  const othersRes = await tx.execute(sql`
    SELECT transaction_id, SUM(amount) AS allocated FROM card_payment_allocations
    WHERE card_payment_id <> ${payment.id}
      AND transaction_id IN (${sql.join(
        ids.map((i) => sql`${i}::uuid`),
        sql`, `,
      )})
    GROUP BY transaction_id`);
  const others = new Map(
    (othersRes.rows as Array<{ transaction_id: string; allocated: string }>).map((r) => [
      r.transaction_id,
      paise(r.allocated),
    ]),
  );
  const remainingPaise = (tid: string) => paise(byId.get(tid)!.amount) - (others.get(tid) ?? 0);

  if ('transaction_ids' in spec) {
    return distributePayment(
      amount,
      ids.map((tid) => ({ transaction_id: tid, remaining: remainingPaise(tid) / 100 })),
    ).allocations;
  }

  let total = 0;
  for (const a of (spec as { allocations: AllocationSpecItem[] }).allocations) {
    if (paise(a.amount) > remainingPaise(a.transaction_id)) {
      throw new CardPaymentError(
        `Transaction ${a.transaction_id} only has ${(remainingPaise(a.transaction_id) / 100).toFixed(2)} left to pay`,
      );
    }
    total += paise(a.amount);
  }
  if (total > paise(amount)) {
    throw new CardPaymentError('Allocations add up to more than the payment');
  }
  return (spec as { allocations: AllocationSpecItem[] }).allocations;
}

/** Stores the allocations and recomputes settlement for everything they touched, old and new. */
async function writeAllocations(
  tx: Tx,
  payment: CardPaymentRow,
  allocations: AllocationSpecItem[],
  previouslyAllocated: string[],
) {
  await replaceAllocations(tx, payment.id, allocations);
  await recomputeSettlement(tx, [
    ...previouslyAllocated,
    ...allocations.map((a) => a.transaction_id),
  ]);
}

function isoDay(value: unknown): string {
  if (value instanceof Date) return value.toISOString().split('T')[0];
  return String(value ?? '').split('T')[0];
}
