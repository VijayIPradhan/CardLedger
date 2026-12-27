import { describe, it, expect } from 'vitest';
import { getCycleRange, getDaysUntilDue } from './domain/billingCycle.js';
import { getTotalUtilization, getUpcomingDues } from './domain/analytics.js';
import { computeFriendDebts, roundMoney } from './domain/debtEngine.js';
import { distributePayment } from './domain/paymentDistribution.js';
import { CreateTransactionSchema, ISODateSchema } from './schemas/index.js';
import { parseSms } from './sms/parser.js';
import { normalizeAmount, normalizeDate } from './sms/normalize.js';
import { dedupeHash } from './sms/dedupeHash.js';

describe('fintech audit regressions', () => {
  describe('billingCycle & analytics', () => {
    it('handles cycleDay === 1 without emitting YYYY-MM-00', () => {
      expect(getCycleRange(1, '2026-06-20')).toEqual({ start: '2026-06-01', end: '2026-06-30' });
      expect(getCycleRange(1, '2026-02-15')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
      expect(getCycleRange(1, '2024-02-15')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
      expect(getCycleRange(1, '2026-12-15')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    });

    it('clamps month-end days (29/30/31) in getCycleRange, getDaysUntilDue, and getUpcomingDues', () => {
      expect(getCycleRange(30, '2026-02-15')).toEqual({ start: '2026-01-30', end: '2026-02-27' });
      expect(getCycleRange(31, '2026-04-15')).toEqual({ start: '2026-03-31', end: '2026-04-29' });
      expect(getUpcomingDues([{ id: 'c1', payment_due_day: 31 }], '2026-02-10', 30)).toEqual([
        { cardId: 'c1', dueDate: '2026-02-28', daysUntil: 18 },
      ]);
      expect(getDaysUntilDue(31, '2026-02-10')).toBe(18);
    });

    it('excludes shared_limit_with child cards from total utilization', () => {
      expect(
        getTotalUtilization(
          [
            { id: 'c1', credit_limit: 100000 },
            { id: 'c2', credit_limit: 100000, shared_limit_with: 'c1' },
          ],
          { c1: 20000, c2: 10000 },
        ),
      ).toEqual({ spend: 30000, limit: 100000, percent: 30 });
    });
  });

  describe('debtEngine & paymentDistribution', () => {
    it('rounds IEEE-754 halfway values half-away-from-zero and normalizes -0', () => {
      expect(roundMoney(1.005)).toBe(1.01);
      expect(roundMoney(35.855)).toBe(35.86);
      expect(roundMoney(-1.005)).toBe(-1.01);
      expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    });

    it('does not let me paying my own bill corrupt friendAdvanceInHand', () => {
      const result = computeFriendDebts({
        holders: [
          { id: 'me', name: 'Me', relationship: 'me' },
          { id: 'alice', name: 'Alice', relationship: 'friend' },
        ],
        transactions: [
          {
            id: 't1',
            card_id: 'cardA',
            holder_id_at_time: 'me',
            type: 'spend',
            amount: 5000,
            txn_date: '2026-06-01',
            is_paid: false,
          },
        ],
        payments: [{ holder_id: 'alice', amount: 1000, transaction_id: null }],
        cardPayments: [
          { id: 'cp1', card_id: 'cardA', holder_id: 'me', amount: 5000, allocations: [] },
        ],
      });
      expect(result.friendAdvanceInHand).toBe(1000);
    });

    it('claws back refund credits independently of holder array order', () => {
      const alice = { id: 'alice', name: 'Alice', relationship: 'friend' as const };
      const bob = { id: 'bob', name: 'Bob', relationship: 'friend' as const };
      const txns = [
        {
          id: 't1',
          card_id: 'cardA',
          holder_id_at_time: 'alice',
          type: 'spend',
          amount: 1000,
          txn_date: '2026-06-01',
          is_paid: false,
        },
        {
          id: 't2',
          card_id: 'cardA',
          holder_id_at_time: 'bob',
          type: 'refund',
          amount: 300,
          txn_date: '2026-06-02',
          is_paid: false,
        },
      ];
      const r1 = computeFriendDebts({
        holders: [alice, bob],
        transactions: txns,
        payments: [],
        cardPayments: [],
      });
      const r2 = computeFriendDebts({
        holders: [bob, alice],
        transactions: txns,
        payments: [],
        cardPayments: [],
      });
      expect(r1.toCollectByCard.cardA).toBe(700);
      expect(r2.toCollectByCard.cardA).toBe(700);
    });

    it('ignores cross-holder linked cash payments in settlementByCard', () => {
      const result = computeFriendDebts({
        holders: [
          { id: 'alice', name: 'Alice', relationship: 'friend' },
          { id: 'bob', name: 'Bob', relationship: 'friend' },
        ],
        transactions: [
          {
            id: 'tBob',
            card_id: 'cardA',
            holder_id_at_time: 'bob',
            type: 'spend',
            amount: 1000,
            txn_date: '2026-06-01',
            is_paid: false,
          },
          {
            id: 'tAlice',
            card_id: 'cardA',
            holder_id_at_time: 'alice',
            type: 'spend',
            amount: 500,
            txn_date: '2026-06-01',
            is_paid: false,
          },
        ],
        payments: [{ holder_id: 'alice', amount: 500, transaction_id: 'tBob' }],
        cardPayments: [],
      });
      expect(result.toCollectByCard.cardA).toBe(1500);
    });

    it('rounds returned friendTotalSpend / friendTotalPaid aggregates', () => {
      const result = computeFriendDebts({
        holders: [{ id: 'alice', name: 'Alice', relationship: 'friend' }],
        transactions: [
          {
            id: 't1',
            card_id: 'c1',
            holder_id_at_time: 'alice',
            type: 'spend',
            amount: 0.1,
            txn_date: '2026-06-01',
            is_paid: false,
          },
          {
            id: 't2',
            card_id: 'c1',
            holder_id_at_time: 'alice',
            type: 'spend',
            amount: 0.2,
            txn_date: '2026-06-01',
            is_paid: false,
          },
        ],
        payments: [],
        cardPayments: [],
      });
      expect(result.friendTotalSpend).toBe(0.3);
    });

    it('guards distributePayment against NaN/Infinity/negative inputs', () => {
      expect(distributePayment(NaN, [{ transaction_id: 'a', remaining: 100 }])).toEqual({
        allocations: [],
        unallocated: 0,
      });
      expect(distributePayment(100, [{ transaction_id: 'a', remaining: NaN }])).toEqual({
        allocations: [],
        unallocated: 100,
      });
      expect(distributePayment(1.005, [{ transaction_id: 'a', remaining: 10 }])).toEqual({
        allocations: [{ transaction_id: 'a', amount: 1.01 }],
        unallocated: 0,
      });
    });
  });

  describe('schemas', () => {
    it('rejects Infinity, out-of-range amounts, and invalid calendar dates', () => {
      expect(ISODateSchema.safeParse('2026-02-31').success).toBe(false);
      expect(ISODateSchema.safeParse('2026-02-28').success).toBe(true);
      expect(
        CreateTransactionSchema.safeParse({
          card_id: '11111111-1111-1111-1111-111111111111',
          amount: Infinity,
          merchant: 'Test',
          txn_date: '2026-02-28',
          source: 'manual',
        }).success,
      ).toBe(false);
      expect(
        CreateTransactionSchema.safeParse({
          card_id: '11111111-1111-1111-1111-111111111111',
          amount: 100,
          merchant: 'Test',
          txn_date: '2026-02-31',
          source: 'manual',
        }).success,
      ).toBe(false);
    });
  });

  describe('sms parsing & dedupe', () => {
    it('parses HDFC Millennia Credit Card SMS (previously blocked by [^C]+)', async () => {
      const res = await parseSms({
        sender: 'BZ-HDFCBK',
        body: 'Rs.1,500.00 spent on HDFC Bank Millennia Credit Card XX9876 at Swiggy on 01-06-2026.',
      });
      expect(res?.amount).toBe(1500);
      expect(res?.last4).toBe('9876');
      expect(res?.type).toBe('spend');
      expect(res?.confidence).toBe('high');
    });

    it('rejects declined and limit-increase alerts', async () => {
      expect(
        await parseSms({
          sender: 'BZ-HDFCBK',
          body: 'Rs.1,500.00 spent on HDFC Bank Card XX9876 was declined due to insufficient limit.',
        }),
      ).toBeNull();
      expect(
        await parseSms({
          sender: 'UNKNOWN',
          body: 'Your Rs.12,345 credit limit increase on card ending 5678 is ready!',
        }),
      ).toBeNull();
    });

    it('classifies spend with cashback credited note as spend, not payment', async () => {
      const res = await parseSms({
        sender: 'BZ-HDFCBK',
        body: 'Rs.1,500.00 spent on HDFC Bank Regalia Card XX9876 at Amazon on 01-06-2026. Cashback of Rs.50 will be credited.',
      });
      expect(res?.type).toBe('spend');
    });

    it('handles unknown months and malformed amounts cleanly', () => {
      expect(normalizeDate('01-Foo-26')).toBe('01-Foo-26');
      expect(Number.isNaN(normalizeAmount('1,500.00.50'))).toBe(true);
      expect(Number.isNaN(normalizeAmount(','))).toBe(true);
    });

    it('buckets timestamps to minutes and avoids delimiter collisions in dedupeHash', async () => {
      const h1 = await dedupeHash({ sender: 'A|B', body: 'C', timestamp: 1_700_000_000_000 });
      const h2 = await dedupeHash({ sender: 'A', body: 'B|C', timestamp: 1_700_000_000_000 });
      expect(h1).not.toBe(h2);

      const t1 = await dedupeHash({
        sender: 'HDFCBK',
        body: 'Rs 100 spent',
        timestamp: 1_700_000_000_001,
      });
      const t2 = await dedupeHash({
        sender: 'HDFCBK',
        body: 'Rs 100 spent',
        timestamp: 1_700_000_000_999,
      });
      expect(t1).toBe(t2);
    });
  });
});
