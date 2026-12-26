/**
 * The authoritative friend-debt engine.
 *
 * Every "who owes what" figure in the product comes from here. Before this module the same
 * math existed in seven places — the summary route, two Android ViewModels, three web
 * screens, and `getFriendCollectionTotal` in analytics.ts — and they disagreed: the web
 * variants ignored `is_paid` and the `card_payments` table entirely, so they reported debt
 * that had already been settled. Clients now render these results and compute nothing.
 *
 * Deliberately pure and dependency-free: no db handles, no Date.now(), no ORM row shapes.
 * `today` is always passed in. That is what makes the rules below testable, and they are
 * the rules that were previously only encoded in comments.
 *
 * ── Vocabulary ────────────────────────────────────────────────────────────────
 * Gross Spend     all `spend` rows less `refund` rows, whatever their is_paid flag
 * Cash Payment    a `payments` row: money a friend actually handed over / transferred
 * Card Payment    a `card_payments` row: you forwarding collected cash to a bank
 * Settled Spend   a transaction flagged is_paid — its bill has been paid to the bank
 * To Collect      per card: unsettled spend, less cash and card payments against it
 * Outstanding     per friend: gross spend less every rupee of cash received
 * Advance In Hand cash received that has not yet gone out as a settled bill; negative when
 *                 bills were paid before the cash came in, i.e. out of my own pocket
 *
 * ── Two different questions, two different answers ────────────────────────────
 * "What does this friend owe me?" is friend-level: gross spend less every rupee they have
 * handed over, including lump sums that name no card. That is `remainingToPay`, and `is_paid`
 * has no say in it — a bill you paid out of your own pocket does not make their money appear.
 *
 * "What must I still collect for this card?" is card-level, and in this ledger settling a
 * bill is how a transaction is recorded as done with: the cash came in, the bill went out,
 * the row gets flagged is_paid. So per card only *unsettled* spend counts, less cash linked
 * to it and less card payments made against it.
 *
 * The two therefore do not have to agree, and where a friend pays in unlinked lump sums they
 * will not — the per-card figures can sum higher than the friend-level one. See `byCard`.
 */

export interface DebtHolder {
  id: string;
  name: string;
  phone?: string | null;
  relationship: string;
}

export interface DebtTransaction {
  id: string;
  card_id: string;
  holder_id_at_time: string;
  amount: number | string;
  type: string;
  is_paid: boolean;
  txn_date: string;
}

export interface DebtPayment {
  holder_id: string;
  transaction_id?: string | null;
  amount: number | string;
}

export interface DebtCardPayment {
  /** The row's own id. Needed so a card payment can be listed and edited, not for the math. */
  id?: string;
  card_id: string;
  holder_id: string;
  amount: number | string;
  /** ISO date. Debt is date-independent; this only places the row in a billing cycle. */
  payment_date?: string;
  /** What the payment settles (card_payment_allocations). Absent or empty: all unallocated. */
  allocations?: CardPaymentAllocation[];
}

export interface CardPaymentAllocation {
  transaction_id: string;
  amount: number | string;
}

/**
 * The part of a card payment that still reduces what is owed: its amount less whatever is
 * allocated to transactions flagged is_paid. Settled spend has left the unpaid sums already;
 * subtracting the payment that settled it too would count the same money twice. Unallocated
 * money and money allocated to unsettled spend both count.
 */
export function effectiveCardPaymentAmount(
  cp: DebtCardPayment,
  txnById: Map<string, Pick<DebtTransaction, 'is_paid'>>,
): number {
  const settled = (cp.allocations ?? []).reduce(
    (sum, a) => (txnById.get(a.transaction_id)?.is_paid ? sum + money(a.amount) : sum),
    0,
  );
  return Math.max(0, roundMoney(money(cp.amount) - settled));
}

export interface FriendDebt {
  holderId: string;
  holderName: string;
  phone: string;
  /** Gross spend less refunds, across every card. Not reduced by card payments or is_paid. */
  totalSpend: number;
  /** Cash payments received from this friend, linked or not. */
  totalPaid: number;
  /** totalSpend less totalPaid, floored at zero. Counts unlinked cash too. */
  remainingToPay: number;
  /**
   * Per-card amount still to collect: spend not yet flagged is_paid, less cash linked to
   * those unsettled transactions, less card payments made for this friend on that card.
   *
   * Two things are deliberately absent. Settled spend, because flagging a bill paid is how
   * this ledger marks a transaction finished with. And unlinked cash, because a lump-sum
   * transfer names no card. Summing `byCard` therefore does NOT reproduce `remainingToPay`
   * — expect it to come out higher wherever lump sums are involved.
   */
  byCard: Record<string, number>;
  /** Per-card gross spend, settled or not, before any cash is applied. */
  rawByCard: Record<string, number>;
  /**
   * Per-card spend not yet flagged is_paid, before any cash or card payment is applied.
   *
   * This is what the card tiles show as "usage": it is `byCard` plus whatever has been settled
   * against the card, so the pair reads as "of this much still on the card, this much is left to
   * collect". `rawByCard` would put lifetime spend next to a live to-collect figure instead.
   */
  unpaidByCard: Record<string, number>;
}

export interface FriendDebtResult {
  friendDebts: FriendDebt[];
  toCollectByCard: Record<string, number>;
  totalToCollect: number;
  friendTotalSpend: number;
  friendTotalPaid: number;
  friendRemainingToPay: number;
  /**
   * Collected cash still sitting with me. Signed: negative means I paid bills ahead of the cash
   * arriving and am that much out of pocket.
   */
  friendAdvanceInHand: number;
}

export interface FriendDebtInput {
  holders: DebtHolder[];
  transactions: DebtTransaction[];
  payments: DebtPayment[];
  cardPayments: DebtCardPayment[];
}

export function money(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const shifted = abs.toString().includes('e') ? abs * 100 : Number(`${abs}e2`);
  const rounded = (sign * Math.round(shifted)) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Computes per-friend and per-card debt.
 *
 * Uses a two-pass calculation so refund credits claw back card-level `toCollectByCard`
 * independently of the order of `input.holders`, and meters `friendAdvanceInHand` strictly
 * against friend-owed unsettled spend so `me` paying `me`'s own bill never drives it negative.
 */
export function computeFriendDebts(input: FriendDebtInput): FriendDebtResult {
  const { holders, transactions, payments, cardPayments } = input;

  const txnById = new Map(transactions.map((t) => [t.id, t]));
  const txnsByHolder = groupBy(transactions, (t) => t.holder_id_at_time);
  const paymentsByHolder = groupBy(payments, (p) => p.holder_id);
  const cardPaymentsByHolder = groupBy(cardPayments, (p) => p.holder_id);

  const friends = holders.filter((h) => h.relationship === 'friend');
  const friendIds = new Set(friends.map((f) => f.id));

  let friendTotalSpend = 0; // gross spend less refunds, across all friends
  let friendTotalPaid = 0; // cash received, across all friends
  let friendTotalSettled = 0; // spend whose bill has been paid to a bank
  let friendTotalForwarded = 0; // collected cash sent on to a bank as a card payment

  const toCollectByCard: Record<string, number> = {};
  const refundCreditByCard: Record<string, number> = {};
  const friendDebts: FriendDebt[] = [];

  // Track unsettled spend by card across FRIENDS only so `me` paying `me`'s own card bill
  // never falsely reduces `friendAdvanceInHand`.
  const globalFriendUnsettledByCard: Record<string, number> = {};
  for (const txn of transactions) {
    if (
      friendIds.has(txn.holder_id_at_time) &&
      (txn.type === 'spend' || txn.type === 'refund') &&
      !txn.is_paid
    ) {
      const delta = txn.type === 'refund' ? -money(txn.amount) : money(txn.amount);
      globalFriendUnsettledByCard[txn.card_id] = roundMoney(
        (globalFriendUnsettledByCard[txn.card_id] || 0) + delta,
      );
    }
  }

  for (const friend of friends) {
    const friendTxns = txnsByHolder.get(friend.id) ?? [];
    const friendPayments = paymentsByHolder.get(friend.id) ?? [];
    const friendCardPayments = cardPaymentsByHolder.get(friend.id) ?? [];

    const rawByCard: Record<string, number> = {};
    const unsettledByCard: Record<string, number> = {};
    let expenses = 0;
    let settled = 0;

    for (const txn of friendTxns) {
      if (txn.type !== 'spend' && txn.type !== 'refund') continue;
      const delta = txn.type === 'refund' ? -money(txn.amount) : money(txn.amount);
      expenses += delta;
      rawByCard[txn.card_id] = roundMoney((rawByCard[txn.card_id] || 0) + delta);
      if (txn.is_paid) {
        settled += delta;
      } else {
        unsettledByCard[txn.card_id] = roundMoney((unsettledByCard[txn.card_id] || 0) + delta);
      }
    }

    const paid = friendPayments.reduce((sum, p) => sum + money(p.amount), 0);

    const settlementByCard: Record<string, number> = {};
    for (const p of friendPayments) {
      if (!p.transaction_id) continue;
      const txn = txnById.get(p.transaction_id);
      // Only attribute linked cash payments to spend belonging to this friend
      if (txn && !txn.is_paid && txn.holder_id_at_time === friend.id && txn.type === 'spend') {
        settlementByCard[txn.card_id] = (settlementByCard[txn.card_id] || 0) + money(p.amount);
      }
    }
    const cardPaymentByCard: Record<string, number> = {};
    for (const cp of friendCardPayments) {
      const effective = effectiveCardPaymentAmount(cp, txnById);
      if (effective <= 0) continue;
      settlementByCard[cp.card_id] = (settlementByCard[cp.card_id] || 0) + effective;
      cardPaymentByCard[cp.card_id] = (cardPaymentByCard[cp.card_id] || 0) + effective;
    }

    for (const cId of Object.keys(cardPaymentByCard)) {
      const unsettled = Math.max(0, unsettledByCard[cId] || 0);
      const counted = Math.min(unsettled, cardPaymentByCard[cId]);
      friendTotalForwarded += counted;
      globalFriendUnsettledByCard[cId] = Math.max(
        0,
        roundMoney((globalFriendUnsettledByCard[cId] || 0) - counted),
      );
    }

    friendTotalSpend += expenses;
    friendTotalPaid += paid;
    friendTotalSettled += settled;
    const remainingToPay = Math.max(0, roundMoney(expenses - paid));

    const byCard: Record<string, number> = {};
    const unpaidByCard: Record<string, number> = {};
    for (const cId of Object.keys(rawByCard)) {
      const unsettled = unsettledByCard[cId] || 0;
      unpaidByCard[cId] = Math.max(0, roundMoney(unsettled));
      if (unsettled <= 0) {
        byCard[cId] = 0;
        if (unsettled < 0) {
          // Defer refund credit to second pass so holder order never affects totals
          refundCreditByCard[cId] = roundMoney((refundCreditByCard[cId] || 0) + unsettled);
        }
        continue;
      }
      byCard[cId] = Math.max(0, roundMoney(unsettled - (settlementByCard[cId] || 0)));
      if (byCard[cId] > 0) {
        toCollectByCard[cId] = roundMoney((toCollectByCard[cId] || 0) + byCard[cId]);
      }
    }

    friendDebts.push({
      holderId: friend.id,
      holderName: friend.name,
      phone: friend.phone ?? '',
      totalSpend: roundMoney(expenses),
      totalPaid: roundMoney(paid),
      remainingToPay,
      byCard,
      rawByCard,
      unpaidByCard,
    });
  }

  // Second pass: apply order-independent refund credits per card
  for (const [cId, credit] of Object.entries(refundCreditByCard)) {
    if (toCollectByCard[cId]) {
      toCollectByCard[cId] = Math.max(0, roundMoney(toCollectByCard[cId] + credit));
    }
  }

  friendDebts.sort((a, b) => b.remainingToPay - a.remainingToPay);

  // Self-funded card payments reduce friend advance only against remaining friend unsettled spend
  const nonFriendHolders = holders.filter((h) => h.relationship !== 'friend');
  for (const holder of nonFriendHolders) {
    const holderCardPayments = cardPaymentsByHolder.get(holder.id) ?? [];
    for (const cp of holderCardPayments) {
      const effective = effectiveCardPaymentAmount(cp, txnById);
      if (effective <= 0) continue;

      const unsettled = Math.max(0, globalFriendUnsettledByCard[cp.card_id] || 0);
      const counted = Math.min(unsettled, effective);
      friendTotalForwarded += counted;
      globalFriendUnsettledByCard[cp.card_id] = Math.max(0, roundMoney(unsettled - counted));
    }
  }

  const roundedTotalSpend = roundMoney(friendTotalSpend);
  const roundedTotalPaid = roundMoney(friendTotalPaid);
  const totalToCollect = roundMoney(Object.values(toCollectByCard).reduce((a, b) => a + b, 0));
  const friendRemainingToPay = Math.max(0, roundMoney(roundedTotalSpend - roundedTotalPaid));
  const friendAdvanceInHand = roundMoney(
    roundedTotalPaid - friendTotalSettled - friendTotalForwarded,
  );

  return {
    friendDebts,
    toCollectByCard,
    totalToCollect,
    friendTotalSpend: roundedTotalSpend,
    friendTotalPaid: roundedTotalPaid,
    friendRemainingToPay,
    friendAdvanceInHand,
  };
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}
