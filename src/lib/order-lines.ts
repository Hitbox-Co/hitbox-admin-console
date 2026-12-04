/**
 * Multi-item orders (multi-item-orders.md): one order, several lines, each
 * line several physical units. Pure helpers shared by the order, packing and
 * refund screens — no React, so scripts/verify-orders.ts can test them.
 *
 * Every helper also accepts the older single-item shapes (no `lines`, no
 * `unitsTotal`), so the console works against a backend from before lines and
 * whether or not MULTI_ITEM_CHECKOUT_ENABLED is on.
 */

import type {
  AdminOrderDetail,
  AssignOrderUnitInput,
  LineMoneySummary,
  OrderLine,
  OrderMoneySummary,
  OrderPackingState,
  OrderRefund,
  PackingLine,
  PackingLineUnit,
  RequestRefundInput,
  UnitScan,
} from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Packing                                                             */
/* ------------------------------------------------------------------ */

/**
 * The order's lines and units to pack. A backend from before multi-item
 * orders sends only the top-level unit: that becomes one line of one unit
 * (its unitId is empty, so a scan is never aimed at it).
 */
export function packingLines(state: OrderPackingState): PackingLine[] {
  if (state.lines && state.lines.length) {
    return [...state.lines].sort((a, b) => a.position - b.position);
  }
  if (state.unitState === "NONE" || !state.unit) return [];
  return [
    {
      lineId: "",
      position: 1,
      productId: state.productId,
      productCode: state.productCode,
      productName: state.productName,
      variantId: state.variantId,
      variantLabel: state.variantLabel,
      variantCode: state.variantCode,
      quantity: 1,
      units: [
        {
          unitId: "",
          state: state.unitState === "ASSIGNED" ? "ASSIGNED" : "PROVISIONAL",
          unit: { ...state.unit, variantId: state.unit.variantId ?? null },
          assignedAt: state.unitAssignedAt,
          assignedById: state.unitAssignedById,
        },
      ],
    },
  ];
}

export interface PackingProgress {
  total: number;
  assigned: number;
  /** Every unit scanned. */
  complete: boolean;
}

/** "2 of 3 scanned". Trusts the server's counts; derives them on older backends. */
export function packingProgress(state: OrderPackingState): PackingProgress {
  if (typeof state.unitsTotal === "number" && typeof state.unitsAssigned === "number") {
    return {
      total: state.unitsTotal,
      assigned: state.unitsAssigned,
      complete: state.unitsTotal > 0 && state.unitsAssigned >= state.unitsTotal,
    };
  }
  const units = packingLines(state).flatMap((l) => l.units);
  const assigned = units.filter((u) => u.state === "ASSIGNED").length;
  return { total: units.length, assigned, complete: units.length > 0 && assigned === units.length };
}

export function progressLabel(p: PackingProgress) {
  return `${p.assigned} of ${p.total} scanned`;
}

export interface UnitRef {
  line: PackingLine;
  unit: PackingLineUnit;
  /** 1-based, across the whole order: "unit 2 of 3". */
  index: number;
}

/** Every unit, in order, with its line. */
export function allUnits(state: OrderPackingState): UnitRef[] {
  let i = 0;
  return packingLines(state).flatMap((line) => line.units.map((unit) => ({ line, unit, index: ++i })));
}

/** The unit a scan without `unitId` goes to: the first still waiting. */
export function nextWaitingUnit(state: OrderPackingState): UnitRef | null {
  return allUnits(state).find((u) => u.unit.state === "PROVISIONAL") ?? null;
}

export function findUnit(state: OrderPackingState, unitId: string | null | undefined): UnitRef | null {
  if (!unitId) return null;
  return allUnits(state).find((u) => u.unit.unitId === unitId) ?? null;
}

/**
 * The POST /admin/orders/:id/units body: exactly one way of identifying the
 * item, plus the unit it is for and `replace` only when they apply. An empty
 * unitId (a legacy single unit) is never sent.
 */
export function buildScanBody(
  scan: UnitScan,
  opts: { unitId?: string | null; replace?: boolean } = {}
): AssignOrderUnitInput {
  const one: UnitScan =
    "tagId" in scan && scan.tagId
      ? { tagId: scan.tagId.trim() }
      : "skuCode" in scan && scan.skuCode
        ? { skuCode: scan.skuCode.trim() }
        : { serialNumber: (scan as { serialNumber: number }).serialNumber };
  return {
    ...one,
    ...(opts.unitId ? { unitId: opts.unitId } : {}),
    ...(opts.replace ? { replace: true } : {}),
  } as AssignOrderUnitInput;
}

/** What a line asks the packer to pick. */
export function pickLabel(line: Pick<PackingLine, "variantLabel" | "productName">) {
  return line.variantLabel ?? line.productName;
}

/** Queue cell: the first line, and how many other lines the order has. */
export function orderSummary(state: OrderPackingState) {
  const lines = packingLines(state);
  const first = lines[0];
  return {
    name: first?.productName ?? state.productName,
    code: first?.productCode ?? state.productCode,
    pick: first ? pickLabel(first) : state.variantLabel ?? state.productName,
    hasVariant: Boolean(first ? first.variantLabel : state.variantLabel),
    moreLines: Math.max(0, lines.length - 1),
  };
}

/* ------------------------------------------------------------------ */
/* Order lines and money                                               */
/* ------------------------------------------------------------------ */

const dec = (v: string | null | undefined) => (v == null || v === "" ? 0 : Number(v));
const fix = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/**
 * The order's priced lines. Absent without money access (the money columns
 * are hidden, not zero). An order from before lines has none: it is shown
 * from its single-item columns instead.
 */
export function pricedLines(order: Pick<AdminOrderDetail, "lines">): OrderLine[] | null {
  if (!order.lines || order.lines.length === 0) return null;
  return [...order.lines].sort((a, b) => a.position - b.position);
}

export interface OrderTotals {
  subtotal: string;
  tax: string;
  shipping: string;
  discount: string;
  total: string;
  refunded: string;
}

/** Order totals = Σ of the frozen lines. Tax is inside the subtotal. */
export function lineTotals(lines: OrderLine[]): OrderTotals {
  const sum = (k: keyof OrderLine) => fix(lines.reduce((s, l) => s + dec(l[k] as string), 0));
  return {
    subtotal: sum("subtotal"),
    tax: sum("taxAmount"),
    shipping: sum("shippingAmount"),
    discount: sum("discountAmount"),
    total: sum("lineTotal"),
    refunded: sum("refundedAmount"),
  };
}

/** "18%" from "0.180"; null for no tax. */
export function taxRateLabel(rate: string | null | undefined) {
  const n = dec(rate);
  if (!n) return null;
  const pct = Math.round(n * 1000) / 10;
  return `${pct}%`;
}

export function lineMoney(money: OrderMoneySummary | undefined, lineId: string): LineMoneySummary | null {
  return money?.lines?.find((l) => l.lineId === lineId) ?? null;
}

/** The most a new refund on this line may ask for: its balance, capped by the order's. */
export function refundCap(money: OrderMoneySummary | undefined, lineId: string | null): number | null {
  if (!money) return null;
  const order = dec(money.refundable);
  const line = lineId ? lineMoney(money, lineId) : null;
  return line ? Math.min(dec(line.refundable), order) : order;
}

/** Refunds against one line, newest first as the API sends them. */
export function refundsForLine(refunds: OrderRefund[] | undefined, lineId: string) {
  return (refunds ?? []).filter((r) => r.orderLineId === lineId);
}

export const BLOCKED_REASON_COPY: Record<string, string> = {
  NO_PERMISSION: "You can't raise refunds.",
  ORDER_NOT_REFUNDABLE: "This order can't be refunded.",
  REFUND_IN_PROGRESS: "A refund is already open on this line.",
  RETURN_WINDOW_CLOSED: "The return window has closed.",
  FULLY_REFUNDED: "Fully refunded.",
};

export function blockedCopy(reason: string | null | undefined) {
  return reason ? BLOCKED_REASON_COPY[reason] ?? reason : null;
}

/* ------------------------------------------------------------------ */
/* Refund request                                                      */
/* ------------------------------------------------------------------ */

export interface RefundDraft {
  orderId: string;
  /** Null on a single-line order (the API takes the only line). */
  orderLineId: string | null;
  /** True when the order has several lines — then a line is required. */
  multiLine: boolean;
  reasonCode: RequestRefundInput["reasonCode"];
  reason: string;
  /** Empty = the whole remaining balance. */
  amount: string;
  /** Empty = let the server decide which units come back. */
  quantity: string;
  /** The line's unit count, to bound `quantity`. */
  lineQuantity: number | null;
  physicalReturnRequired: boolean;
  /** refundCap() for the chosen line; null when amounts are hidden. */
  cap: number | null;
}

export type RefundDraftResult =
  | { ok: true; body: RequestRefundInput }
  | { ok: false; errors: Partial<Record<"line" | "reason" | "amount" | "quantity", string>> };

/**
 * Validates the form against the balance the screen shows — the UI never
 * submits more than it — and builds the POST /refunds body.
 */
export function buildRefundRequest(d: RefundDraft): RefundDraftResult {
  const errors: Partial<Record<"line" | "reason" | "amount" | "quantity", string>> = {};
  if (d.multiLine && !d.orderLineId) errors.line = "Choose the line to refund.";
  if (!d.reason.trim()) errors.reason = "Say why — it's on the record.";
  else if (d.reason.trim().length > 1000) errors.reason = "At most 1000 characters.";

  let amount: string | undefined;
  if (d.amount.trim()) {
    const raw = d.amount.trim();
    const n = Number(raw);
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || n <= 0) errors.amount = "An amount like 500 or 499.50.";
    else if (d.cap !== null && n > d.cap + 1e-9) errors.amount = `At most ${d.cap.toFixed(2)} can be refunded on this line.`;
    else amount = n.toFixed(2);
  } else if (d.cap !== null && d.cap <= 0) {
    errors.amount = "Nothing is left to refund on this line.";
  }

  let quantity: number | undefined;
  if (d.quantity.trim()) {
    const q = Number(d.quantity);
    const max = Math.min(5, d.lineQuantity ?? 5);
    if (!Number.isInteger(q) || q < 1 || q > max) errors.quantity = `Between 1 and ${max}.`;
    else quantity = q;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      orderId: d.orderId,
      ...(d.orderLineId ? { orderLineId: d.orderLineId } : {}),
      ...(quantity ? { quantity } : {}),
      reasonCode: d.reasonCode,
      reason: d.reason.trim(),
      ...(amount ? { amount } : {}),
      physicalReturnRequired: d.physicalReturnRequired,
    },
  };
}
