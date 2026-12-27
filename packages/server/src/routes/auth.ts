import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';
import { users, holders } from '../db/schema.js';
import { eq, or } from 'drizzle-orm';
import argon2 from 'argon2';
import { LoginSchema, GoogleLoginSchema } from '@cardledger/shared';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';

const RegisterSchema = z.object({
  username: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional(),
  password: z.string().min(8).max(128),
});

const LinkPasswordSchema = z.object({
  password: z.string().min(8).max(128),
  currentPassword: z.string().min(1).max(128).optional(),
});

const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || undefined;
const googleClient = new OAuth2Client(googleClientId);

export async function authRoutes(app: FastifyInstance) {
  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = LoginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const username = parsed.data.username.trim();
      const { password } = parsed.data;
      const emailCandidate = username.toLowerCase();
      // Match user by exact username OR by normalized email address
      const [user] = await db
        .select()
        .from(users)
        .where(or(eq(users.username, username), eq(users.email, emailCandidate)));

      if (!user || !user.password_hash) {
        return reply.status(401).send({ error: 'Invalid credentials' });
      }

      const valid = await argon2.verify(user.password_hash, password);
      if (!valid) {
        return reply.status(401).send({ error: 'Invalid credentials' });
      }

      const token = app.jwt.sign({ sub: user.id, username: user.username }, { expiresIn: '30d' });
      return reply.send({ token });
    },
  );

  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = RegisterSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const { username, password } = parsed.data;
      const email = parsed.data.email?.toLowerCase();

      // Check if user already exists by username or email
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          email
            ? or(eq(users.username, username), eq(users.email, email))
            : eq(users.username, username),
        );

      // Always return 409 for existing accounts — never allow unauthenticated password overwrites
      if (existing) {
        return reply.status(409).send({ error: 'Username or email already exists' });
      }

      const hash = await argon2.hash(password);

      try {
        const newUser = await db.transaction(async (tx) => {
          const [created] = await tx
            .insert(users)
            .values({ username, email, password_hash: hash })
            .returning();

          await tx.insert(holders).values({
            user_id: created.id,
            name: 'Me',
            phone: '0000000000',
            relationship: 'me',
          });
          return created;
        });

        const token = app.jwt.sign(
          { sub: newUser.id, username: newUser.username },
          { expiresIn: '30d' },
        );
        return reply.status(201).send({ token });
      } catch (e: any) {
        if (e?.code === '23505' || e?.cause?.code === '23505') {
          return reply.status(409).send({ error: 'Username or email already exists' });
        }
        throw e;
      }
    },
  );

  // Requires authentication — only the logged-in user can link/reset their own password
  app.post(
    '/auth/link-password',
    {
      onRequest: [app.authenticate],
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = LinkPasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const { password, currentPassword } = parsed.data;
      const userId = request.user.sub;

      const [existing] = await db.select().from(users).where(eq(users.id, userId));
      if (!existing) {
        return reply.status(404).send({ error: 'User not found' });
      }

      // Require current password verification when replacing an existing password
      if (existing.password_hash) {
        if (!currentPassword) {
          return reply.status(400).send({ error: 'currentPassword is required' });
        }
        const valid = await argon2.verify(existing.password_hash, currentPassword);
        if (!valid) {
          return reply.status(401).send({ error: 'Invalid current password' });
        }
      }

      const hash = await argon2.hash(password);
      const [updated] = await db
        .update(users)
        .set({ password_hash: hash })
        .where(eq(users.id, userId))
        .returning();

      const token = app.jwt.sign(
        { sub: updated.id, username: updated.username },
        { expiresIn: '30d' },
      );
      return reply.send({ token });
    },
  );

  app.post(
    '/auth/google',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!googleClientId) {
        return reply.status(503).send({ error: 'Google login is not configured' });
      }

      const parsed = GoogleLoginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const { idToken } = parsed.data;

      try {
        const ticket = await googleClient.verifyIdToken({
          idToken,
          audience: googleClientId,
        });
        const payload = ticket.getPayload();
        if (!payload || !payload.sub) {
          return reply.status(401).send({ error: 'Invalid Google token' });
        }

        const googleId = payload.sub;
        const verifiedEmail =
          payload.email_verified === true ? payload.email?.toLowerCase() : undefined;

        // Look up by google_id first; only match/link by email when Google verified ownership
        let [user] = await db
          .select()
          .from(users)
          .where(
            verifiedEmail
              ? or(eq(users.google_id, googleId), eq(users.email, verifiedEmail))
              : eq(users.google_id, googleId),
          );

        if (!user) {
          if (!verifiedEmail) {
            return reply.status(401).send({ error: 'Google account email must be verified' });
          }
          const base = verifiedEmail.split('@')[0];
          const uniqueUsername = `${base}_${googleId.substring(0, 8)}`;

          user = await db.transaction(async (tx) => {
            const [newUser] = await tx
              .insert(users)
              .values({ username: uniqueUsername, email: verifiedEmail, google_id: googleId })
              .returning();

            await tx.insert(holders).values({
              user_id: newUser.id,
              name: 'Me',
              phone: '0000000000',
              relationship: 'me',
            });
            return newUser;
          });
        } else if (!user.google_id) {
          if (!verifiedEmail) {
            return reply.status(401).send({ error: 'Google account email must be verified' });
          }
          await db.update(users).set({ google_id: googleId }).where(eq(users.id, user.id));
        }

        const token = app.jwt.sign({ sub: user.id, username: user.username }, { expiresIn: '30d' });
        return reply.send({ token });
      } catch (e) {
        app.log.error(e);
        return reply.status(401).send({ error: 'Google verification failed' });
      }
    },
  );
}
