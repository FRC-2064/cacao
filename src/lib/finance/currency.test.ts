import { describe, expect, it } from 'vitest';
import { formatUSD, parseMoneyInput, roundCents } from './currency';

describe('currency helpers', () => {
  it('always formats USD with two decimal places', () => {
    expect(formatUSD(0)).toBe('$0.00');
    expect(formatUSD(37.39)).toBe('$37.39');
    expect(formatUSD(50)).toBe('$50.00');
    expect(formatUSD(1234.5)).toBe('$1,234.50');
    expect(formatUSD(-12.3)).toBe('-$12.30');
    expect(formatUSD(Number.NaN)).toBe('$0.00');
  });

  it('rounds floating-point amounts to exact cents', () => {
    expect(roundCents(0.1 + 0.2)).toBe(0.3);
    expect(roundCents(37.394)).toBe(37.39);
    expect(roundCents(37.395)).toBe(37.4);
  });

  it('parses numeric and string money inputs safely', () => {
    expect(parseMoneyInput('37.39')).toBe(37.39);
    expect(parseMoneyInput(37.39)).toBe(37.39);
    expect(parseMoneyInput('50')).toBe(50);
    expect(parseMoneyInput('')).toBeUndefined();
    expect(parseMoneyInput(undefined)).toBeUndefined();
    expect(parseMoneyInput('not-a-number')).toBeUndefined();
  });
});
