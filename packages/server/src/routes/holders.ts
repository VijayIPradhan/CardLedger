import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';
import { holders, transactions, assignments, payments, card_payments } from '../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { CreateHolderSchema, UpdateHolderSchema } from '@cardledger/shared';
import { isUuid } from '../lib/holders.js';

export async function holderRoutes(app: FastifyInstance) {
  const auth = { onRequest: [app.authenticate] };

  app.get('/', auth, async (req) => {
    const userId = req.user.sub;
    return db.select().from(holders).where(eq(holders.user_id, userId)).orderBy(holders.name);
  });

  app.get<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const [h] = await db
      .select()
      .from(holders)
      .where(and(eq(holders.id, req.params.id), eq(holders.user_id, userId)));
    if (!h) return reply.status(404).send({ error: 'Not found' });
    return h;
  });

  app.post('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const parsed = CreateHolderSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const [h] = await db
      .insert(holders)
      .values({ ...parsed.data, user_id: userId })
      .returning();
    return reply.status(201).send(h);
  });

  app.patch<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const parsed = UpdateHolderSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    if (parsed.data.relationship === 'friend') {
      const [existing] = await db
        .select({ id: holders.id, relationship: holders.relationship })
        .from(holders)
        .where(and(eq(holders.id, req.params.id), eq(holders.user_id, userId)));
      if (!existing) return reply.status(404).send({ error: 'Not found' });
      if (existing.relationship === 'me') {
        const allMe = await db
          .select({ id: holders.id })
          .from(holders)
          .where(and(eq(holders.user_id, userId), eq(holders.relationship, 'me')));
        if (allMe.length <= 1) {
          return reply.status(409).send({ error: 'Cannot change the sole "me" holder' });
        }
      }
    }
    const [h] = await db
      .update(holders)
      .set(parsed.data)
      .where(and(eq(holders.id, req.params.id), eq(holders.user_id, userId)))
      .returning();
    if (!h) return reply.status(404).send({ error: 'Not found' });
    return h;
  });

  app.delete<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;

    try {
      const deleted = await db.transaction(async (tx) => {
        // Lock the holder row inside the transaction
        const [h] = await tx
          .select({ id: holders.id })
          .from(holders)
          .where(and(eq(holders.id, req.params.id), eq(holders.user_id, userId)))
          .for('update');
        if (!h) return null;

        // Check for dependent rows atomically
        const [txn] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(eq(transactions.holder_id_at_time, req.params.id))
          .limit(1);
        const [asg] = await tx
          .select({ id: assignments.id })
          .from(assignments)
          .where(eq(assignments.holder_id, req.params.id))
          .limit(1);
        const [pmt] = await tx
          .select({ id: payments.id })
          .from(payments)
          .where(eq(payments.holder_id, req.params.id))
          .limit(1);
        const [cp] = await tx
          .select({ id: card_payments.id })
          .from(card_payments)
          .where(eq(card_payments.holder_id, req.params.id))
          .limit(1);
        if (txn || asg || pmt || cp) {
          throw new Error('CONFLICT');
        }

        await tx.delete(holders).where(eq(holders.id, req.params.id));
        return h;
      });

      if (!deleted) return reply.status(404).send({ error: 'Not found' });
      return reply.status(204).send();
    } catch (e) {
      if (e instanceof Error && e.message === 'CONFLICT') {
        return reply
          .status(409)
          .send({ error: 'Holder has transactions, assignments, or payments' });
      }
      throw e;
    }
  });
}
