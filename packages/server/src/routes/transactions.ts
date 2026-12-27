import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';
import {
  transactions,
  holders,
  cards,
  payments,
  card_payments,
  card_payment_allocations,
} from '../db/schema.js';
import { eq, and, getTableColumns, desc, sql } from 'drizzle-orm';
import { withAllocations, recomputeSettlement } from '../db/allocations.js';
import {
  addShareToPayment,
  billPaymentRow,
  createCardPayment,
  deleteCardPayment,
  findCardPayment,
  updateCardPayment,
} from '../lib/cardPayments.js';
import { isUuid, ownsHolder, ownsTransaction, resolveCardHolder } from '../lib/holders.js';
import { handle } from './cardPayments.js';
import { CreateTransactionSchema, UpdateTransactionSchema } from '@cardledger/shared';

class TxnValidationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function transactionRoutes(app: FastifyInstance) {
  const auth = { onRequest: [app.authenticate] };

  app.get<{ Querystring: { card_id?: string; holder_id?: string } }>(
    '/',
    auth,
    async (req, reply) => {
      const userId = req.user.sub;
      const { card_id, holder_id } = req.query;

      // Scope to the user's cards via an inner join; also filter by optional params
      const conditions: ReturnType<typeof eq>[] = [eq(cards.user_id, userId)];
      if (card_id) {
        if (!isUuid(card_id)) return reply.status(400).send({ error: 'Invalid card_id' });
        conditions.push(eq(transactions.card_id, card_id));
      }
      if (holder_id) {
        if (!isUuid(holder_id)) return reply.status(400).send({ error: 'Invalid holder_id' });
        conditions.push(eq(transactions.holder_id_at_time, holder_id));
      }

      const txns = await db
        .select({ ...getTableColumns(transactions) })
        .from(transactions)
        .innerJoin(cards, eq(transactions.card_id, cards.id))
        .where(and(...conditions))
        .orderBy(desc(transactions.txn_date));

      const cpConditions: ReturnType<typeof eq>[] = [eq(cards.user_id, userId)];
      if (card_id) cpConditions.push(eq(card_payments.card_id, card_id));

      // Fetch card_payments to merge as 'bill_payment' transactions: one row per payment, with
      // its allocations attached rather than a row per allocation.
      const cPayments = await withAllocations(
        await db
          .select({ ...getTableColumns(card_payments) })
          .from(card_payments)
          .innerJoin(cards, eq(card_payments.card_id, cards.id))
          .where(and(...cpConditions)),
      );

      const cpMap = new Map<string, number>();
      cPayments.forEach((p) => {
        for (const a of p.allocations) {
          cpMap.set(a.transaction_id, (cpMap.get(a.transaction_id) || 0) + Number(a.amount));
        }
      });

      const formattedTxns = txns.map((txn) => {
        let d = txn.txn_date as any;
        if (d instanceof Date) {
          d = d.toISOString().split('T')[0];
        } else if (typeof d === 'string') {
          d = d.split('T')[0];
        }

        return {
          ...txn,
          txn_date: d,
          bank_paid_amount: Math.round((cpMap.get(txn.id) || 0) * 100) / 100,
        };
      });

      const formattedPayments = cPayments.map(billPaymentRow);

      // A card payment belongs to a card's history, never a holder's.
      const filteredPayments = holder_id ? [] : formattedPayments;

      return [...formattedTxns, ...filteredPayments].sort((a, b) => {
        const dateA = new Date(a.txn_date).getTime();
        const dateB = new Date(b.txn_date).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    },
  );

  app.get<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const [txn] = await db
      .select({ ...getTableColumns(transactions) })
      .from(transactions)
      .innerJoin(cards, eq(transactions.card_id, cards.id))
      .where(and(eq(transactions.id, req.params.id), eq(cards.user_id, userId)));
    if (!txn) return reply.status(404).send({ error: 'Not found' });

    let d = txn.txn_date as any;
    if (d instanceof Date) {
      d = d.toISOString().split('T')[0];
    } else if (typeof d === 'string') {
      d = d.split('T')[0];
    }

    return { ...txn, txn_date: d };
  });

  app.post('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const parsed = CreateTransactionSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

    // Verify the target card belongs to this user
    const [card] = await db
      .select({ id: cards.id, rewards_schema: cards.rewards_schema })
      .from(cards)
      .where(and(eq(cards.id, parsed.data.card_id), eq(cards.user_id, userId)));
    if (!card) return reply.status(404).send({ error: 'Card not found' });

    const {
      amount,
      holder_id_at_time: holderOverride,
      funded_by_holder_id,
      linked_transaction_id,
      ...rest
    } = parsed.data;

    // Verify ownership of all caller-supplied referenced IDs
    if (holderOverride && !(await ownsHolder(userId, holderOverride))) {
      return reply.status(404).send({ error: 'Holder not found' });
    }
    if (funded_by_holder_id && !(await ownsHolder(userId, funded_by_holder_id))) {
      return reply.status(404).send({ error: 'Holder not found' });
    }
    if (linked_transaction_id) {
      if (!(await ownsTransaction(userId, linked_transaction_id))) {
        return reply.status(404).send({ error: 'Linked transaction not found' });
      }
      if (!(await ownsTransaction(userId, linked_transaction_id, parsed.data.card_id))) {
        return reply.status(400).send({ error: 'Linked transaction is not on this card' });
      }
    }

    let holderId = holderOverride ?? null;
    if (!holderId) {
      holderId = await resolveCardHolder(userId, parsed.data.card_id, parsed.data.txn_date);
    }
    if (!holderId) {
      return reply.status(422).send({ error: 'No holder assignment found for txn_date' });
    }

    let finalHolderId = holderId;
    if ((rest.type === 'payment' || rest.type === 'bill_payment') && funded_by_holder_id) {
      const [me] = await db
        .select()
        .from(holders)
        .where(and(eq(holders.relationship, 'me'), eq(holders.user_id, userId)))
        .limit(1);
      if (me && funded_by_holder_id !== me.id) {
        finalHolderId = me.id; // Keep payment transaction assigned to 'me' so it doesn't reduce friend's spend
      }
    }

    if (rest.type === 'payment' && funded_by_holder_id && linked_transaction_id) {
      // Fast path for friend collections: record payment against the friend without touching card usage.
      const paymentDate = rest.txn_date || new Date().toISOString().split('T')[0];
      const [newPayment] = await db
        .insert(payments)
        .values({
          holder_id: funded_by_holder_id,
          transaction_id: linked_transaction_id,
          amount: amount.toFixed(2),
          payment_date: paymentDate,
        })
        .returning();
      return reply.status(201).send({
        id: newPayment.id,
        card_id: parsed.data.card_id,
        amount: amount.toFixed(2),
        merchant: rest.merchant || 'Friend Payment',
        txn_date: paymentDate,
        source: 'manual',
        type: 'payment',
        is_paid: true,
        holder_id_at_time: finalHolderId,
        linked_transaction_id,
        created_at: newPayment.created_at,
      });
    }

    if (rest.type === 'bill_payment') {
      return handle(reply, async () => {
        const payment = parsed.data.parent_payment_id
          ? await addShareToPayment(
              userId,
              parsed.data.parent_payment_id,
              parsed.data.card_id,
              linked_transaction_id,
              amount,
            )
          : await createCardPayment(userId, {
              card_id: parsed.data.card_id,
              amount,
              payment_date: rest.txn_date,
              funded_by_holder_id: funded_by_holder_id ?? holderOverride,
              notes: rest.merchant,
              transaction_ids: linked_transaction_id ? [linked_transaction_id] : undefined,
            });
        return billPaymentRow(payment);
      });
    }

    const txn = await db.transaction(async (tx) => {
      let rewardEarned: string | undefined;
      let rewardCurrency: string | undefined;

      if (rest.type === 'spend' && card.rewards_schema) {
        try {
          const schema = card.rewards_schema as any;
          const lowerCategory = rest.category?.toLowerCase() || 'other';
          const rate = schema.categories?.[lowerCategory] ?? schema.base_rate ?? 0;
          if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
            rewardEarned = (Math.round(amount * rate) / 100).toFixed(2);
            rewardCurrency = schema.currency || 'points';
          }
        } catch {
          // ignore malformed rewards_schema
        }
      }

      const insertValues = {
        ...rest,
        amount: amount.toFixed(2),
        holder_id_at_time: finalHolderId,
        original_amount:
          rest.original_amount !== undefined ? rest.original_amount.toFixed(2) : undefined,
        forex_markup_fee:
          rest.forex_markup_fee !== undefined ? rest.forex_markup_fee.toFixed(2) : undefined,
        reward_earned: rewardEarned,
        reward_currency: rewardCurrency,
      };

      const [newTxn] = await tx.insert(transactions).values(insertValues).returning();

      // Atomically create a friend payment record when funded by someone else without a linked txn
      if (rest.type === 'payment' && funded_by_holder_id) {
        await tx.insert(payments).values({
          holder_id: funded_by_holder_id,
          transaction_id: newTxn.id,
          amount: amount.toFixed(2),
          payment_date: rest.txn_date || new Date().toISOString().split('T')[0],
        });
      }
      return newTxn;
    });

    return reply.status(201).send(txn);
  });

  app.patch<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const parsed = UpdateTransactionSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

    // Try transactions first
    const [existing] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(cards, eq(transactions.card_id, cards.id))
      .where(and(eq(transactions.id, req.params.id), eq(cards.user_id, userId)));

    if (!existing) {
      // Fallback to card_payments
      if (!(await findCardPayment(userId, req.params.id))) {
        return reply.status(404).send({ error: 'Not found' });
      }
      const {
        amount,
        txn_date,
        merchant,
        holder_id_at_time,
        linked_transaction_id: link,
      } = parsed.data;
      return handle(reply, async () =>
        billPaymentRow(
          await updateCardPayment(userId, req.params.id, {
            amount,
            payment_date: txn_date,
            notes: merchant,
            funded_by_holder_id: holder_id_at_time,
            transaction_ids: link === undefined ? undefined : link ? [link] : [],
          }),
        ),
      );
    }

    const { amount, txn_date, linked_transaction_id: _ignored, ...rest } = parsed.data;
    if (rest.holder_id_at_time && !(await ownsHolder(userId, rest.holder_id_at_time))) {
      return reply.status(404).send({ error: 'Holder not found' });
    }

    try {
      const updated = await db.transaction(async (tx) => {
        // Lock transaction row before checking allocations
        const [locked] = await tx
          .select()
          .from(transactions)
          .where(eq(transactions.id, req.params.id))
          .for('update');
        if (!locked) return null;

        const [allocAgg] = await tx
          .select({
            total: sql<string>`COALESCE(SUM(${card_payment_allocations.amount}), 0)`,
          })
          .from(card_payment_allocations)
          .where(eq(card_payment_allocations.transaction_id, locked.id));
        const allocatedPaise = Math.round(Number(allocAgg?.total ?? 0) * 100);

        if (allocatedPaise > 0) {
          if (rest.type !== undefined && rest.type !== 'spend') {
            throw new TxnValidationError(
              'Cannot change type of a transaction that has bill payment allocations',
            );
          }
          if (amount !== undefined && Math.round(amount * 100) < allocatedPaise) {
            throw new TxnValidationError(
              `Transaction has ${(allocatedPaise / 100).toFixed(2)} allocated; amount cannot be less than that`,
            );
          }
        }

        const update: Record<string, unknown> = { ...rest };
        if (amount !== undefined) update.amount = amount.toFixed(2);
        if (txn_date !== undefined) update.txn_date = txn_date;
        if (rest.original_amount !== undefined) {
          update.original_amount = rest.original_amount.toFixed(2);
        }
        if (rest.forex_markup_fee !== undefined) {
          update.forex_markup_fee = rest.forex_markup_fee.toFixed(2);
        }

        // Preserve accurate paid state if amount increases beyond existing allocations
        const wasSettledByAlloc =
          allocatedPaise > 0 &&
          Math.round(Number(locked.payments_received) * 100) >=
            Math.round(Number(locked.amount) * 100);
        if (amount !== undefined && rest.is_paid === undefined) {
          const newAmountPaise = Math.round(amount * 100);
          if (allocatedPaise >= newAmountPaise) {
            update.is_paid = true;
          } else if (wasSettledByAlloc) {
            update.is_paid = false;
          }
        }

        const [txn] = await tx
          .update(transactions)
          .set(update)
          .where(eq(transactions.id, locked.id))
          .returning();

        // Only propagate date/holder updates to linked payments when editing a payment-typed txn itself;
        // never blindly overwrite partial friend payment amounts.
        if (
          locked.type === 'payment' &&
          (amount !== undefined || txn_date !== undefined || rest.holder_id_at_time !== undefined)
        ) {
          const paymentUpdate: Record<string, unknown> = {};
          if (amount !== undefined) paymentUpdate.amount = amount.toFixed(2);
          if (txn_date !== undefined) paymentUpdate.payment_date = txn_date;
          if (rest.holder_id_at_time !== undefined)
            paymentUpdate.holder_id = rest.holder_id_at_time;
          await tx.update(payments).set(paymentUpdate).where(eq(payments.transaction_id, txn.id));
        }

        if (amount !== undefined) {
          await recomputeSettlement(tx, [txn.id]);
          const [refreshed] = await tx
            .select()
            .from(transactions)
            .where(eq(transactions.id, txn.id));
          return refreshed;
        }
        return txn;
      });

      if (!updated) return reply.status(404).send({ error: 'Not found' });
      return updated;
    } catch (e) {
      if (e instanceof TxnValidationError) {
        return reply.status(e.status).send({ error: e.message });
      }
      throw e;
    }
  });

  app.delete<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;

    const [existing] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(cards, eq(transactions.card_id, cards.id))
      .where(and(eq(transactions.id, req.params.id), eq(cards.user_id, userId)));

    if (!existing) {
      if (!(await deleteCardPayment(userId, req.params.id))) {
        return reply.status(404).send({ error: 'Not found' });
      }
      return reply.send({ success: true });
    }

    // Friend payments recorded against it go too. Its allocations cascade, so the card payments
    // that settled it simply become unallocated by that much.
    await db.transaction(async (tx) => {
      await tx.delete(payments).where(eq(payments.transaction_id, req.params.id));
      await tx.delete(transactions).where(eq(transactions.id, req.params.id));
    });
    return reply.status(204).send();
  });
}
