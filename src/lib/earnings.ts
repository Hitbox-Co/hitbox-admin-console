/**
 * Royalties after the December 2026 change (hitbox-backend
 * docs/finance/royalty-lifecycle.md): an artist earns at the SALE, claimed or
 * not; a sale becomes payable 30 days after purchase (`payableFrom`); payouts
 * run per calendar quarter (UTC).
 *
 * An artist login gets a narrower response: no `reversed` on a balance, no
 * `skuId` / `claimId` on an entry, a returned sale as RETURNED, a `returns`
 * count. Which view to draw is decided from those fields being ABSENT — never
 * from a role name. Pure: no React, so `scripts/verify-earnings.ts` runs it.
 */

import type { Payout, RoyaltyBalance, RoyaltyEntry } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Which response is this?                                             */
/* ------------------------------------------------------------------ */

/** An artist's balance row has no `reversed` key (staff always get one). */
export const isArtistBalance = (b: RoyaltyBalance) => !("reversed" in b);

/** An artist's entry has no `skuId` key (staff always get one, maybe null). */
export const isArtistEntry = (e: RoyaltyEntry) => !("skuId" in e);

/**
 * The artist view for a list: decided by the rows when there are any, and
 * only when there are none by the caller's finance scope (`own`), which is
 * all a filter row or an empty table has to go on.
 */
export function artistView<T>(rows: T[] | undefined, isArtistRow: (r: T) => boolean, scopeIsOwn: boolean): boolean {
  if (rows && rows.length) return rows.every(isArtistRow);
  return scopeIsOwn;
}

/* ------------------------------------------------------------------ */
/* Labels                                                              */
/* ------------------------------------------------------------------ */

/** The one sentence every artist earnings screen carries. */
export const ARTIST_EARNINGS_COPY =
  "You earn your share when an item sells. Earnings are paid every quarter, once the 30-day return window on each sale has closed.";

export interface StatusLabel {
  label: string;
  tone: "neutral" | "positive" | "warning" | "info";
}

/**
 * An artist's entry status. ACCRUED reads "Earned", or "Payable from <date>"
 * while the return window is still open.
 */
export function artistEntryStatus(
  e: Pick<RoyaltyEntry, "status" | "payableFrom">,
  formatDate: (iso: string) => string,
  now = Date.now()
): StatusLabel {
  switch (e.status) {
    case "ACCRUED":
      return e.payableFrom && new Date(e.payableFrom).getTime() > now
        ? { label: `Payable from ${formatDate(e.payableFrom)}`, tone: "info" }
        : { label: "Earned", tone: "neutral" };
    case "PENDING_PAYOUT":
      return { label: "In payout", tone: "warning" };
    case "PAID":
      return { label: "Paid", tone: "positive" };
    // RETURNED is what an artist gets; REVERSED is defensive.
    case "RETURNED":
    case "REVERSED":
      return { label: "Returned", tone: "neutral" };
    default:
      return { label: String(e.status), tone: "neutral" };
  }
}

/** The statuses an artist can filter by, with what the server's filter takes. */
export const ARTIST_STATUS_FILTER: { label: string; value: string }[] = [
  { label: "Earned", value: "ACCRUED" },
  { label: "In payout", value: "PENDING_PAYOUT" },
  { label: "Paid", value: "PAID" },
  // The list filter accepts REVERSED only; the rows come back as RETURNED.
  { label: "Returned", value: "REVERSED" },
];

/** A negative ADJUSTMENT row (staff only) is a deduction taken from a later payout. */
export const isDeduction = (e: Pick<RoyaltyEntry, "entryType" | "amount">) =>
  e.entryType === "ADJUSTMENT" && e.amount.trim().startsWith("-");

export const DEDUCTION_LABEL = "Late-return deduction";

/**
 * Never a minus sign on an artist screen. The server already guarantees it;
 * this is the belt to its braces, so a stray "-0.00" never renders.
 */
export function noNegative(amount: string): string {
  return amount.trim().startsWith("-") ? "0.00" : amount;
}

/* ------------------------------------------------------------------ */
/* Quarters (calendar, UTC)                                            */
/* ------------------------------------------------------------------ */

export const QUARTER_RE = /^\d{4}-Q[1-4]$/;

/** The quarter a moment falls in: 2026-12-11 → "2026-Q4". */
export function quarterOf(at: Date | number): string {
  const d = new Date(at);
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

/** First instant of a quarter, UTC. */
export function quarterStart(label: string): Date {
  const [y, q] = label.split("-Q").map(Number);
  return new Date(Date.UTC(y, (q - 1) * 3, 1));
}

/** The quarter before a label: "2026-Q1" → "2025-Q4". */
export function previousQuarter(label: string): string {
  const [y, q] = label.split("-Q").map(Number);
  return q === 1 ? `${y - 1}-Q4` : `${y}-Q${q - 1}`;
}

/**
 * Quarters that have ENDED, newest first — the only ones the server will
 * schedule (a running quarter is 400 FINANCE_INVALID_PERIOD).
 */
export function pastQuarters(now: Date | number, count = 8): string[] {
  const out: string[] = [];
  let q = previousQuarter(quarterOf(now));
  for (let i = 0; i < count; i++) {
    out.push(q);
    q = previousQuarter(q);
  }
  return out;
}

/** Batches from before quarterly payouts carry no period. */
export const NO_PERIOD = "Before quarterly payouts";

export const periodOf = (p: Pick<Payout, "periodLabel">) => p.periodLabel ?? NO_PERIOD;

/** Distinct periods on a page of payouts, newest quarter first, the period-less group last. */
export function periodsIn(payouts: Pick<Payout, "periodLabel">[]): string[] {
  const set = new Set(payouts.map(periodOf));
  const quarters = [...set].filter((p) => p !== NO_PERIOD).sort().reverse();
  return set.has(NO_PERIOD) ? [...quarters, NO_PERIOD] : quarters;
}

/** SCHEDULED batches (waiting for a person to approve), counted per period. */
export function waitingByPeriod(payouts: Pick<Payout, "periodLabel" | "status">[]): [string, number][] {
  const m = new Map<string, number>();
  for (const p of payouts) if (p.status === "SCHEDULED") m.set(periodOf(p), (m.get(periodOf(p)) ?? 0) + 1);
  return periodsIn(payouts.filter((p) => p.status === "SCHEDULED")).map((k) => [k, m.get(k)!]);
}
