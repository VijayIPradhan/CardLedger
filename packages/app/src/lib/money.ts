const inrFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function roundMoney(value: number | string | null | undefined): number {
  const num = typeof value === 'string' ? Number(value) : (value ?? 0);
  if (!Number.isFinite(num)) return 0;
  const sign = num < 0 ? -1 : 1;
  const abs = Math.abs(num);
  const shifted = abs.toString().includes('e') ? abs * 100 : Number(`${abs}e2`);
  const rounded = (sign * Math.round(shifted)) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Formats a rupee value with Indian grouping and exactly 2 decimal digits (e.g. `14321.6` -> `₹14,321.60`). */
export function formatInr(value: number | string | null | undefined): string {
  return `₹${inrFormatter.format(roundMoney(value))}`;
}

/** Formats a numeric amount without the currency symbol, with exactly 2 decimal digits. */
export function formatAmount(value: number | string | null | undefined): string {
  return inrFormatter.format(roundMoney(value));
}
