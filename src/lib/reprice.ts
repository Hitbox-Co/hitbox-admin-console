/**
 * Re-pricing a sale's royalty — docs/finance/api-reference.md "Re-pricing a
 * sale". Pure helpers so `scripts/verify-reprice.ts` can check them.
 */
import type { RepriceLine } from "./types";

/**
 * Only a live sale entry can be re-priced: ORIGINAL (not an adjustment) and
 * not REVERSED. ACCRUED, PENDING_PAYOUT and PAID all qualify. The caller must
 * also hold payment-royalty:override:global (the same check as Reverse).
 */
export function canRepriceEntry(
  entry: { entryType: string; status: string },
  canOverride: boolean
): boolean {
  return canOverride && entry.entryType === "ORIGINAL" && entry.status !== "REVERSED";
}

/** Exact decimal sum of money strings ("135.00"), never through floats. */
export function sumDecimal(values: string[]): string {
  let scale = 0;
  for (const v of values) {
    const frac = v.trim().split(".")[1];
    if (frac) scale = Math.max(scale, frac.length);
  }
  let total = BigInt(0);
  for (const v of values) total += toMinor(v, scale);
  return fromMinor(total, scale);
}

function toMinor(v: string, scale: number): bigint {
  const s = v.trim();
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace(/^[-+]/, "").split(".");
  const digits = (int || "0") + frac.padEnd(scale, "0").slice(0, scale);
  const n = BigInt(digits || "0");
  return neg ? -n : n;
}

function fromMinor(n: bigint, scale: number): string {
  const neg = n < BigInt(0);
  const abs = (neg ? -n : n).toString().padStart(scale + 1, "0");
  const out = scale ? `${abs.slice(0, -scale)}.${abs.slice(-scale)}` : abs;
  return neg ? `-${out}` : out;
}

export interface CurrencyChange {
  currency: string;
  from: string;
  to: string;
  /** to − from, signed. */
  diff: string;
}

/** Sums `from` and `to` per currency (split rules have several rows each). */
export function changesByCurrency(from: RepriceLine[], to: RepriceLine[]): CurrencyChange[] {
  const currencies = [...new Set([...from, ...to].map((l) => l.currency))];
  return currencies.map((currency) => {
    const f = sumDecimal(from.filter((l) => l.currency === currency).map((l) => l.amount));
    const t = sumDecimal(to.filter((l) => l.currency === currency).map((l) => l.amount));
    return { currency, from: f, to: t, diff: sumDecimal([t, negate(f)]) };
  });
}

function negate(v: string): string {
  const s = v.trim();
  return s.startsWith("-") ? s.slice(1) : `-${s}`;
}

/**
 * "Artist share changes from $135.00 to $70.00 (−$65.00)." One sentence per
 * currency. The payee word comes from the rows when they all share one type.
 */
export function changeSentences(
  from: RepriceLine[],
  to: RepriceLine[],
  fmt: (amount: string, currency: string) => string
): string[] {
  const types = new Set([...from, ...to].map((l) => l.payeeType));
  const who = types.size === 1 ? `${titleCase([...types][0])} share` : "Royalty";
  return changesByCurrency(from, to).map((c) => {
    const d = Number(c.diff);
    const delta = d === 0 ? "no change" : `${d > 0 ? "+" : "−"}${fmt(c.diff.replace(/^-/, ""), c.currency)}`;
    return `${who} changes from ${fmt(c.from, c.currency)} to ${fmt(c.to, c.currency)} (${delta}).`;
  });
}

function titleCase(s: string): string {
  const w = s.toLowerCase().replace(/_/g, " ");
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Money already paid or batched: it is not undone but deducted next payout. */
export function touchesPayout(from: { status: string }[]): boolean {
  return from.some((l) => l.status === "PAID" || l.status === "PENDING_PAYOUT");
}

/** "45% of Gross revenue". */
export function termsLabel(l: { percentage: string | null; basis: string }): string {
  const pct = l.percentage === null ? "—" : `${Number(l.percentage)}%`;
  return `${pct} of ${titleCase(l.basis)}`;
}

/** The dialog's message per refusal (spec table). `stale` = the code means Re-price stays off. */
export const REPRICE_ERRORS: Record<string, { message: string; rules?: boolean; locks?: boolean }> = {
  FINANCE_REPRICE_UNCHANGED: {
    message: "This sale is already priced by the correct rule. Nothing to change.",
    locks: true,
  },
  FINANCE_ALREADY_REVERSED: {
    message: "This entry was already reversed, or the sale changed while re-pricing. Refresh and try again.",
  },
  FINANCE_INVALID_TRANSITION: { message: "Only a sale royalty can be re-priced, not an adjustment." },
  FINANCE_NOT_ACCRUABLE: { message: "This sale was refunded or is no longer settled, so it can't be re-priced." },
  FINANCE_NO_RULE: { message: "No royalty rule applies to this sale. Add or fix a rule first.", rules: true },
  FINANCE_FORBIDDEN: { message: "You don't have permission to re-price royalties." },
};

/** A re-price leaves a RULE_CORRECTION adjustment on the entry it replaced. */
export function repricedBy<A extends { reasonCode: string }>(adjustments: A[] | undefined): A | undefined {
  return (adjustments ?? []).find((a) => a.reasonCode === "RULE_CORRECTION");
}
