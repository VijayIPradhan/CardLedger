import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';
import { payments, holders } from '../db/schema.js';
import { eq, and, inArray, getTableColumns } from 'drizzle-orm';
import { CreatePaymentSchema, UpdatePaymentSchema } from '@cardledger/shared';
import { isUuid, ownsHolder, ownsTransaction } from '../lib/holders.js';

export async function paymentRoutes(app: FastifyInstance) {
  const auth = { onRequest: [app.authenticate] };

  app.get<{ Querystring: { holder_id?: string } }>('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const { holder_id } = req.query;

    const conditions: ReturnType<typeof eq>[] = [eq(holders.user_id, userId)];
    if (holder_id) {
      if (!isUuid(holder_id)) return reply.status(400).send({ error: 'Invalid holder_id' });
      conditions.push(eq(payments.holder_id, holder_id));
    }

    return db
      .select({ ...getTableColumns(payments) })
      .from(payments)
      .innerJoin(holders, eq(payments.holder_id, holders.id))
      .where(and(...conditions))
      .orderBy(payments.payment_date);
  });

  app.get<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const [p] = await db
      .select({ ...getTableColumns(payments) })
      .from(payments)
      .innerJoin(holders, eq(payments.holder_id, holders.id))
      .where(and(eq(payments.id, req.params.id), eq(holders.user_id, userId)));
    if (!p) return reply.status(404).send({ error: 'Not found' });
    return p;
  });

  app.post('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const parsed = CreatePaymentSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

    if (!(await ownsHolder(userId, parsed.data.holder_id))) {
      return reply.status(404).send({ error: 'Holder not found' });
    }
    if (
      parsed.data.transaction_id &&
      !(await ownsTransaction(userId, parsed.data.transaction_id))
    ) {
      return reply.status(404).send({ error: 'Transaction not found' });
    }

    const { amount, transaction_id, ...rest } = parsed.data;
    const [p] = await db
      .insert(payments)
      .values({ ...rest, transaction_id: transaction_id ?? null, amount: String(amount) })
      .returning();
    return reply.status(201).send(p);
  });

  app.patch<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;
    const parsed = UpdatePaymentSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

    // Verify ownership via holder join
    const [existing] = await db
      .select({ id: payments.id })
      .from(payments)
      .innerJoin(holders, eq(payments.holder_id, holders.id))
      .where(and(eq(payments.id, req.params.id), eq(holders.user_id, userId)));
    if (!existing) return reply.status(404).send({ error: 'Not found' });

    if (parsed.data.holder_id && !(await ownsHolder(userId, parsed.data.holder_id))) {
      return reply.status(404).send({ error: 'Holder not found' });
    }
    if (
      parsed.data.transaction_id &&
      !(await ownsTransaction(userId, parsed.data.transaction_id))
    ) {
      return reply.status(404).send({ error: 'Transaction not found' });
    }

    const { amount, ...rest } = parsed.data;
    const update = amount !== undefined ? { ...rest, amount: String(amount) } : rest;
    const [p] = await db
      .update(payments)
      .set(update)
      .where(eq(payments.id, req.params.id))
      .returning();
    return p;
  });

  app.delete<{ Params: { id: string } }>('/:id', auth, async (req, reply) => {
    if (!isUuid(req.params.id)) return reply.status(400).send({ error: 'Invalid id' });
    const userId = req.user.sub;

    const [existing] = await db
      .select({ id: payments.id })
      .from(payments)
      .innerJoin(holders, eq(payments.holder_id, holders.id))
      .where(and(eq(payments.id, req.params.id), eq(holders.user_id, userId)));
    if (!existing) return reply.status(404).send({ error: 'Not found' });

    await db.delete(payments).where(eq(payments.id, req.params.id));
    return reply.status(204).send();
  });

  app.delete('/', auth, async (req, reply) => {
    const userId = req.user.sub;
    const { transaction_id } = req.query as { transaction_id?: string };

    if (!transaction_id) {
      return reply.status(400).send({ error: 'Missing transaction_id query parameter' });
    }
    if (!isUuid(transaction_id)) {
      return reply.status(400).send({ error: 'Invalid transaction_id query parameter' });
    }

    const deletedCount = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: payments.id })
        .from(payments)
        .innerJoin(holders, eq(payments.holder_id, holders.id))
        .where(and(eq(payments.transaction_id, transaction_id), eq(holders.user_id, userId)));

      if (existing.length === 0) return 0;

      // Delete strictly the owned payment IDs — never unfiltered by transaction_id
      await tx.delete(payments).where(
        inArray(
          payments.id,
          existing.map((e) => e.id),
        ),
      );
      return existing.length;
    });

    if (deletedCount === 0) return reply.status(404).send({ error: 'Not found' });
    return reply.status(204).send();
  });
}
