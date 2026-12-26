export interface CycleRange {
  start: string;
  end: string;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function clampDay(year: number, month: number, day: number): number {
  return Math.max(1, Math.min(day, daysInMonth(year, month)));
}

function toISO(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function getCycleRange(cycleDay: number, today: string): CycleRange {
  const [y, m, d] = today.split('-').map(Number);
  const clampedTodayCycleDay = clampDay(y, m, cycleDay);
  let startYear = y;
  let startMonth = m;
  if (d < clampedTodayCycleDay) {
    startMonth -= 1;
    if (startMonth === 0) {
      startMonth = 12;
      startYear -= 1;
    }
  }
  const startDay = clampDay(startYear, startMonth, cycleDay);
  const start = toISO(startYear, startMonth, startDay);

  let endYear = startYear;
  let endMonth = startMonth + 1;
  if (endMonth === 13) {
    endMonth = 1;
    endYear += 1;
  }
  const nextStartDay = clampDay(endYear, endMonth, cycleDay);
  let end: string;
  if (nextStartDay === 1) {
    end = toISO(startYear, startMonth, daysInMonth(startYear, startMonth));
  } else {
    end = toISO(endYear, endMonth, nextStartDay - 1);
  }
  return { start, end };
}

const MS_PER_DAY = 86_400_000;

export function getDaysUntilDue(paymentDueDay: number, today: string): number {
  const [y, m, d] = today.split('-').map(Number);
  let dueYear = y;
  let dueMonth = m;
  const thisMonthDue = clampDay(y, m, paymentDueDay);
  if (d > thisMonthDue) {
    dueMonth += 1;
    if (dueMonth === 13) {
      dueMonth = 1;
      dueYear += 1;
    }
  }
  const dueDay = clampDay(dueYear, dueMonth, paymentDueDay);
  const due = Date.UTC(dueYear, dueMonth - 1, dueDay);
  const now = Date.UTC(y, m - 1, d);
  return Math.max(0, Math.round((due - now) / MS_PER_DAY));
}
