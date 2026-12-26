import 'dotenv/config';
import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyRateLimit from '@fastify/rate-limit';
import authPlugin from './plugins/auth.js';
import { authRoutes } from './routes/auth.js';
import { cardRoutes } from './routes/cards.js';
import { holderRoutes } from './routes/holders.js';
import { assignmentRoutes } from './routes/assignments.js';
import { transactionRoutes } from './routes/transactions.js';
import { cardPaymentRoutes } from './routes/cardPayments.js';
import { paymentRoutes } from './routes/payments.js';
import { metadataRoutes } from './routes/metadata.js';
import { smsRoutes } from './routes/sms.js';
import { summaryRoutes } from './routes/summary.js';
import { summaryDetailRoutes } from './routes/summaryDetail.js';
import { budgetRoutes } from './routes/budgets.js';
import { cardRecommendRoutes } from './routes/cards_recommend.js';
import { statementRoutes } from './routes/statements.js';
import { reminderRoutes, notificationPreferenceRoutes } from './routes/reminders.js';
import { billingCycleRoutes } from './routes/billingCycles.js';

import { db } from './db/index.js';
import { sql } from 'drizzle-orm';

const isTest = process.env.NODE_ENV === 'test';

export async function buildApp() {
  const app = Fastify({
    trustProxy: true,
    logger: isTest
      ? false
      : {
          level: process.env.LOG_LEVEL ?? 'info',
          // JSON in production (structured logs); readable serializers for requests
          serializers: {
            req(req) {
              return { method: req.method, url: req.url, ip: req.ip };
            },
            res(res) {
              return { statusCode: res.statusCode };
            },
          },
        },
  });

  // Global error handler — logs full error before sending sanitized response
  app.setErrorHandler((err, req, reply) => {
    app.log.error({ err, method: req.method, url: req.url }, 'Unhandled error');
    const status = err.statusCode ?? 500;
    reply.status(status).send({
      error: status < 500 ? err.message : 'Internal Server Error',
    });
  });

  const corsOrigin = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : ['http://localhost:5173'];
  await app.register(fastifyCors, { origin: corsOrigin });
  await app.register(fastifyRateLimit, {
    max: 100,
    timeWindow: '1 minute',
  });

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/ready', async (_req, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'not_ready' });
    }
  });

  await app.register(authPlugin);

  await app.register(authRoutes);
  await app.register(cardRoutes, { prefix: '/cards' });
  await app.register(holderRoutes, { prefix: '/holders' });
  await app.register(assignmentRoutes, { prefix: '/assignments' });
  await app.register(transactionRoutes, { prefix: '/transactions' });
  await app.register(cardPaymentRoutes, { prefix: '/card-payments' });
  await app.register(paymentRoutes, { prefix: '/payments' });
  await app.register(budgetRoutes, { prefix: '/budgets' });
  await app.register(cardRecommendRoutes, { prefix: '/cards' }); // will mount on /cards/recommend
  await app.register(statementRoutes, { prefix: '/statements' });
  await app.register(metadataRoutes, { prefix: '/metadata' });
  await app.register(smsRoutes, { prefix: '/sms' });
  await app.register(summaryRoutes, { prefix: '/dashboard' });
  await app.register(summaryDetailRoutes, { prefix: '/dashboard' });
  await app.register(reminderRoutes, { prefix: '/reminders' });
  await app.register(notificationPreferenceRoutes, { prefix: '/notification-preferences' });
  await app.register(billingCycleRoutes, { prefix: '/billing-cycles' });

  return app;
}
