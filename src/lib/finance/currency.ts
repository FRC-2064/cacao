/**
 * Shared USD formatting and cent-rounding helpers so every money input, toast,
 * and table cell across Cacao speaks consistent 2-decimal currency.
 */

const USD_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

/** Format a numeric USD value as `$1,234.56` (always 2 decimal places). */
export function formatUSD(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return USD_FORMATTER.format(safe);
}

/** Round a numeric amount to exact cents (2 decimal places). */
export function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * Parse a form input (`string | number | undefined`) into a rounded cent
 * number, or `undefined` when blank or non-numeric.
 */
export function parseMoneyInput(value: string | number | null | undefined): number | undefined {
  if (value === '' || value === null || value === undefined) return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? roundCents(parsed) : undefined;
}
