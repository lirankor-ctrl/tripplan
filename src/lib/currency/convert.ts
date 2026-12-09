// Converting expense amounts into one display currency. Pure functions:
// the stored prices are never changed, only the displayed values.

import type { ParsedPrice } from '../expenses';
import { roundMoney, toIsoCode } from './codes';
import { convertAmount, type RateTable } from './rates';

export interface ConvertedAmount {
  code: string | null;          // ISO code of the original amount
  amount: number;               // original amount
  converted: number | null;     // in the display currency, rounded to its minor unit; null = no rate
}

export function convertParsed(p: ParsedPrice, display: string, table: RateTable | null): ConvertedAmount | null {
  if (p.amount == null) return null;
  const code = toIsoCode(p.currency);
  const raw = code ? convertAmount(p.amount, code, display, table) : null;
  return { code, amount: p.amount, converted: raw == null ? null : roundMoney(raw, display) };
}

export interface ConvertedTotal {
  total: number;                                  // sum of the convertible lines
  complete: boolean;                              // false when something could not be converted
  convertedCount: number;                         // lines included in the total
  count: number;                                  // lines with an amount
  missing: string[];                              // currencies without a rate
  originals: Array<{ code: string; total: number }>;
  rateDates: string[];                            // effective dates of the rates used
}

// Line values are rounded first, so the displayed lines add up to the total.
export function convertTotal(parsed: ParsedPrice[], display: string, table: RateTable | null): ConvertedTotal {
  let total = 0;
  let convertedCount = 0;
  let count = 0;
  const missing = new Set<string>();
  const originals = new Map<string, number>();
  const dates = new Set<string>();
  for (const p of parsed) {
    const c = convertParsed(p, display, table);
    if (!c) continue;
    count++;
    const label = c.code ?? p.currency ?? '?';
    originals.set(label, (originals.get(label) ?? 0) + c.amount);
    if (c.converted == null) { missing.add(label); continue; }
    total += c.converted;
    convertedCount++;
    if (c.code && c.code !== display) {
      for (const d of [table?.dates[c.code], table?.dates[display]]) if (d) dates.add(d);
    }
  }
  return {
    total: roundMoney(total, display),
    complete: missing.size === 0,
    convertedCount,
    count,
    missing: [...missing].sort(),
    originals: [...originals].map(([code, t]) => ({ code, total: roundMoney(t, code.length === 3 ? code : 'USD') }))
      .sort((a, b) => b.total - a.total),
    rateDates: [...dates].sort(),
  };
}
