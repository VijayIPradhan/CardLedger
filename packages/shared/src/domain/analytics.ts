import { clampDay, getDaysUntilDue } from './billingCycle.js';

export interface Utilization {
  spend: number;
  limit: number;
  percent: number; // 1-decimal; 0 when limit <= 0
}

export interface UpcomingDue {
  cardId: string;
  dueDate: string; // ISO yyyy-MM-dd
  daysUntil: number;
}

function pct(spend: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.round((spend / limit) * 1000) / 10;
}

export function getCardUtilization(creditLimit: number, cycleSpend: number): Utilization {
  return { spend: cycleSpend, limit: creditLimit, percent: pct(cycleSpend, creditLimit) };
}

export function getTotalUtilization(
  cards: { id: string; credit_limit: number; shared_limit_with?: string | null }[],
  spendByCardId: Record<string, number>,
): Utilization {
  const limit = cards.filter((c) => !c.shared_limit_with).reduce((s, c) => s + c.credit_limit, 0);
  const spend = Math.round(cards.reduce((s, c) => s + (spendByCardId[c.id] ?? 0), 0) * 100) / 100;
  return { spend, limit, percent: pct(spend, limit) };
}

export function getUpcomingDues(
  cards: { id: string; payment_due_day: number }[],
  today: string,
  withinDays: number,
): UpcomingDue[] {
  const [y, m, d] = today.split('-').map(Number);
  return cards
    .map((card) => {
      let dueYear = y;
      let dueMonth = m;
      const thisMonthDue = clampDay(y, m, card.payment_due_day);
      if (d > thisMonthDue) {
        dueMonth += 1;
        if (dueMonth === 13) {
          dueMonth = 1;
          dueYear += 1;
        }
      }
      const dueDay = clampDay(dueYear, dueMonth, card.payment_due_day);
      const dueDate = `${dueYear}-${String(dueMonth).padStart(2, '0')}-${String(dueDay).padStart(
        2,
        '0',
      )}`;
      return {
        cardId: card.id,
        dueDate,
        daysUntil: getDaysUntilDue(card.payment_due_day, today),
      };
    })
    .filter((x) => x.daysUntil <= withinDays)
    .sort((a, b) => a.daysUntil - b.daysUntil);
}
