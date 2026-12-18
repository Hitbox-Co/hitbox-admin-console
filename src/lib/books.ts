/**
 * The platform's own books: ledger categories, signed amounts, an order's
 * margin and the profit breakdown (finance-revenue-ledger.md "What one
 * settled sale books"). Pure, so `scripts/verify-books.ts` can check them.
 */
import { sumDecimal } from "./decimal";

/** `category` → the words an operator reads. */
export const CATEGORY_LABEL: Record<string, string> = {
  SALE_REVENUE: "Sale",
  COST_OF_GOODS: "Cost of goods",
  GATEWAY_FEE: "Stripe fee",
  ROYALTY_EXPENSE: "Royalty",
  REFUND: "Refund",
  CHARGEBACK: "Chargeback",
  ROYALTY_PAYOUT: "Royalty payout",
  ADJUSTMENT: "Adjustment",
};

/** In the order a sale books them, then the rest. */
export const CATEGORY_ORDER = [
  "SALE_REVENUE",
  "COST_OF_GOODS",
  "GATEWAY_FEE",
  "ROYALTY_EXPENSE",
  "REFUND",
  "CHARGEBACK",
  "ROYALTY_PAYOUT",
  "ADJUSTMENT",
];

export function categoryLabel(category: string): string {
  return CATEGORY_LABEL[category] ?? category.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** A ledger amount with its sign: CREDIT is +, DEBIT is −. */
export function signedAmount(direction: string, amount: string): string {
  const a = amount.trim().replace(/^[-+]/, "");
  return direction === "DEBIT" ? `-${a}` : a;
}

export interface LedgerLine {
  id: string;
  category: string;
  direction: string;
  amount: string;
  currency: string;
  description: string | null;
  createdAt: string;
}

export interface BookRow {
  category: string;
  label: string;
  /** Signed total of the category's lines. */
  total: string;
  lines: LedgerLine[];
}

export interface OrderBooks {
  rows: BookRow[];
  /** Credits − debits, in the order's currency. */
  margin: string;
  hasCostOfGoods: boolean;
  hasStripeFee: boolean;
  /** Lines in another currency: listed, never added to the margin. */
  otherCurrency: LedgerLine[];
}

/**
 * An order's books in its own currency: one row per category (a re-price's
 * three royalty lines net into one Royalty row), and the margin.
 */
export function orderBooks(lines: LedgerLine[], currency: string): OrderBooks {
  const mine = lines.filter((l) => l.currency === currency);
  const otherCurrency = lines.filter((l) => l.currency !== currency);
  const categories = [...new Set(mine.map((l) => l.category))].sort((a, b) => rank(a) - rank(b));
  const rows = categories.map((category) => {
    const these = mine.filter((l) => l.category === category);
    return {
      category,
      label: categoryLabel(category),
      total: sumDecimal(these.map((l) => signedAmount(l.direction, l.amount))),
      lines: these,
    };
  });
  return {
    rows,
    margin: sumDecimal(rows.map((r) => r.total).concat("0")),
    hasCostOfGoods: categories.includes("COST_OF_GOODS"),
    hasStripeFee: categories.includes("GATEWAY_FEE"),
    otherCurrency,
  };
}

function rank(category: string): number {
  const i = CATEGORY_ORDER.indexOf(category);
  return i === -1 ? CATEGORY_ORDER.length : i;
}

/** A paid order: settled at some point (refunds don't undo that it was paid). */
export function orderWasPaid(order: { paidAt?: string | null; status: string }): boolean {
  if (order.paidAt) return true;
  return ["PAID", "PROCESSING", "SHIPPED", "DELIVERED", "REFUNDED"].includes(order.status);
}

/** Profit ÷ net revenue, to 1 decimal place. Null when net revenue is 0 (or not a number). */
export function marginPercent(profit: string | undefined, net: string | undefined): string | null {
  const n = Number(net);
  const p = Number(profit);
  if (!Number.isFinite(n) || !Number.isFinite(p) || n === 0) return null;
  return `${((p / n) * 100).toFixed(1)}%`;
}

export const COST_OF_GOODS_TIP = "What the items sold cost to make, from each drop's cost per market.";
export const STRIPE_FEES_TIP = "What Stripe kept for processing payments.";
export const NO_COST_HINT = "Cost not booked: this drop has no cost of goods for this market.";
export const NO_FEE_HINT = "Stripe fee not reported yet.";
export const NO_COST_PRICE_WARNING =
  "No cost of goods: sales in this market will show full profit and pay royalties on gross.";
