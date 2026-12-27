import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';
import { cards, transactions, assignments, card_payments } from '../db/schema.js';
import { eq, getTableColumns, and } from 'drizzle-orm';
import { CreateCardSchema, UpdateCardSchema } from '@cardledger/shared';
// Shared with the dashboard summary so the two can never drift on what "current spend" means.
import { currentSpendSql } from '../db/sqlFragments.js';
import { isUuid, ownsCard } from '../lib/holders.js';

class ConflictError extends Error {}

export async function cardRoutes(app: FastifyInstance) {
  const auth = { onRequest: [app.authenticate] };

  app.get('/', auth, async (req) => {
    const userId = req.user.sub;
    return db
      .select({ ...getTableColumns(cards), current_spend: currentSpendSql })
      .from(cards)
      .where(eq(cards.user_id, userId))
      .orderBy(cards.created_at);
  });

  app.get<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const [card] = await db
      .select({ ...getTableColumns(cards), current_spend: currentSpendSql })
      .from(cards)
      .where(and(eq(cards.id, req.params.id), eq(cards.user_id, userId)));
    if (!card) return reply.status(404).send({ error: 'Not found' });
    return card;
  });

  app.post('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const parsed = CreateCardSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const { credit_limit, ...rest } = parsed.data;
    if (rest.shared_limit_with && !(await ownsCard(userId, rest.shared_limit_with))) {
      return reply.status(404).send({ error: 'Shared limit card not found' });
    }
    const [card] = await db
      .insert(cards)
      .values({ ...rest, credit_limit: String(credit_limit), user_id: userId })
      .returning();
    return reply.status(201).send(card);
  });

  app.patch<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const parsed = UpdateCardSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const { credit_limit, ...rest } = parsed.data;
    if (rest.shared_limit_with) {
      if (rest.shared_limit_with === req.params.id) {
        return reply.status(400).send({ error: 'Card cannot share limit with itself' });
      }
      const [target] = await db
        .select({ id: cards.id, shared_limit_with: cards.shared_limit_with })
        .from(cards)
        .where(and(eq(cards.id, rest.shared_limit_with), eq(cards.user_id, userId)));
      if (!target) {
        return reply.status(404).send({ error: 'Shared limit card not found' });
      }
      if (target.shared_limit_with === req.params.id) {
        return reply.status(400).send({ error: 'Circular shared credit limit is not allowed' });
      }
    }
    const update =
      credit_limit !== undefined ? { ...rest, credit_limit: String(credit_limit) } : rest;
    const [card] = await db
      .update(cards)
      .set(update)
      .where(and(eq(cards.id, req.params.id), eq(cards.user_id, userId)))
      .returning();
    if (!card) return reply.status(404).send({ error: 'Not found' });
    return card;
  });

  app.delete<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    try {
      const deleted = await db.transaction(async (tx) => {
        // Lock the card row inside the transaction to close TOCTOU windows
        const [card] = await tx
          .select({ id: cards.id })
          .from(cards)
          .where(and(eq(cards.id, req.params.id), eq(cards.user_id, userId)))
          .for('update');
        if (!card) return null;

        const [txn] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(eq(transactions.card_id, req.params.id))
          .limit(1);
        if (txn) throw new ConflictError('Card has transactions');

        const [cp] = await tx
          .select({ id: card_payments.id })
          .from(card_payments)
          .where(eq(card_payments.card_id, req.params.id))
          .limit(1);
        if (cp) throw new ConflictError('Card has bill payments');

        await tx.delete(assignments).where(eq(assignments.card_id, req.params.id));
        const [result] = await tx
          .delete(cards)
          .where(eq(cards.id, req.params.id))
          .returning({ id: cards.id });
        return result;
      });

      if (!deleted) return reply.status(404).send({ error: 'Not found' });
      return reply.status(204).send();
    } catch (e) {
      if (e instanceof ConflictError) return reply.status(409).send({ error: e.message });
      throw e;
    }
  });
}
