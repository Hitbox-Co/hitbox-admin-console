/**
 * Verifies the multi-item order logic this console owns (multi-item-orders.md,
 * order-unit-assignment-api.md, order-payments-and-refunds-api.md,
 * shipping-rates.md):
 *
 *   npm run verify:orders
 *
 * - packing: lines/units from the packing state (and the legacy single-unit
 *   shape), progress, the next waiting unit, the scan request body;
 * - refunds: the per-line cap, the request body, and that the form never
 *   submits more than the balance it shows;
 * - money: line totals and tax labels for the lines table;
 * - error mapping: every packing error code the screen handles;
 * - shipping setup: the rate and warehouse request bodies.
 *
 * Request bodies are also parsed with zod schemas copied from the backend
 * DTOs (packages/orders/src/dto, packages/payments/src/dto), so a body the
 * console builds is one the server accepts.
 */
import { z } from "zod";
import {
  allUnits,
  buildRateCreate,
  buildRefundRequest,
  buildScanBody,
  buildWarehouseCreate,
  findUnit,
  lineTotals,
  nextWaitingUnit,
  orderSummary,
  packingLines,
  packingProgress,
  progressLabel,
  rateTarget,
  refundCap,
  taxRateLabel,
  type RateForm,
  type RefundDraft,
} from "../src/lib/order-lines";
import { ApiError } from "../src/lib/api/client";
import { packerError } from "../src/lib/packing";
import type { OrderLine, OrderMoneySummary, OrderPackingState } from "../src/lib/types";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`);
  }
}

/* ---- Backend schemas (copied from the DTOs) ------------------------ */

const uuid = z.string().uuid();
const assignUnitSchema = z
  .object({
    tagId: z.string().trim().min(1).max(128).optional(),
    skuCode: z.string().trim().min(1).max(64).optional(),
    serialNumber: z.coerce.number().int().positive().optional(),
    unitId: uuid.optional(),
    replace: z.boolean().default(false),
  })
  .strict()
  .refine((v) => [v.tagId, v.skuCode, v.serialNumber].filter((x) => x !== undefined).length === 1);
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const requestRefundSchema = z
  .object({
    orderId: uuid,
    reasonCode: z.enum([
      "DEFECTIVE_ITEM",
      "DEFECTIVE_TAG",
      "NOT_AS_DESCRIBED",
      "NOT_DELIVERED",
      "DUPLICATE_CHARGE",
      "BUYER_CHANGED_MIND",
      "FRAUDULENT_CHARGE",
      "OTHER",
    ]),
    reason: z.string().trim().min(1).max(1000),
    orderLineId: uuid.optional(),
    quantity: z.coerce.number().int().min(1).max(5).optional(),
    amount: money.optional(),
    physicalReturnRequired: z.boolean().default(true),
    evidenceAssetIds: z.array(uuid).max(8).optional(),
  })
  .strict();
const createRateSchema = z
  .object({
    marketId: uuid,
    warehouseId: uuid.optional(),
    providerName: z.string().trim().min(1).max(80),
    productId: uuid.optional(),
    category: z.string().trim().min(1).max(60).optional(),
    amount: money,
    perUnit: z.boolean().default(false),
    priority: z.number().int().min(-1000).max(1000).default(0),
  })
  .strict()
  .refine((v) => !(v.productId !== undefined && v.category !== undefined));
const createWarehouseSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
    countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
    organizationId: uuid.optional(),
    isDefault: z.boolean().default(false),
  })
  .strict();

const ok = (schema: z.ZodTypeAny, body: unknown) => schema.safeParse(body).success;

/* ---- Fixtures ------------------------------------------------------- */

const ORDER = "8c1e0000-0000-4000-8000-000000000001";
const LINE_A = "5b2e0000-0000-4000-8000-00000000000a";
const LINE_B = "5b2e0000-0000-4000-8000-00000000000b";
const U1 = "e3d40000-0000-4000-8000-000000000001";
const U2 = "e3d40000-0000-4000-8000-000000000002";
const U3 = "e3d40000-0000-4000-8000-000000000003";
const item = (n: number, variantId: string | null = "v-red-s") => ({
  skuId: `sku-${n}`,
  skuCode: `123456780000-00000${n}`,
  serialNumber: n,
  tagId: `04A1B2C3D4E5F${n}`,
  variantId,
});

/** Three shirts (Red/S) and a poster; one shirt scanned. */
const multi: OrderPackingState = {
  orderId: ORDER,
  publicCode: "odr0h2k9m4p7x3f8q2n",
  status: "PAID",
  productId: "p-tee",
  productCode: "123456780000",
  productName: "Lumen Tour Tee",
  variantId: "v-red-s",
  variantLabel: "S / Red",
  variantCode: "123456780000-S-RED",
  unitState: "PROVISIONAL",
  unit: item(1),
  unitAssignedAt: null,
  unitAssignedById: null,
  readyToShip: false,
  unitsTotal: 3,
  unitsAssigned: 1,
  placedAt: "2026-10-14T09:00:00.000Z",
  lines: [
    {
      lineId: LINE_B,
      position: 2,
      productId: "p-poster",
      productCode: "999900000000",
      productName: "Tour Poster",
      variantId: null,
      variantLabel: null,
      variantCode: null,
      quantity: 1,
      units: [{ unitId: U3, state: "PROVISIONAL", unit: item(7, null), assignedAt: null, assignedById: null }],
    },
    {
      lineId: LINE_A,
      position: 1,
      productId: "p-tee",
      productCode: "123456780000",
      productName: "Lumen Tour Tee",
      variantId: "v-red-s",
      variantLabel: "S / Red",
      variantCode: "123456780000-S-RED",
      quantity: 2,
      units: [
        { unitId: U1, state: "ASSIGNED", unit: item(4), assignedAt: "2026-10-15T10:00:00.000Z", assignedById: "staff" },
        { unitId: U2, state: "PROVISIONAL", unit: item(2), assignedAt: null, assignedById: null },
      ],
    },
  ],
};

/** A backend from before lines: top-level unit only. */
const legacy: OrderPackingState = {
  ...multi,
  lines: undefined,
  unitsTotal: undefined,
  unitsAssigned: undefined,
  unitState: "ASSIGNED",
  unitAssignedAt: "2026-10-15T10:00:00.000Z",
  readyToShip: true,
  status: "PROCESSING",
};

/* ---- Packing -------------------------------------------------------- */

console.log("\nPacking: lines, units, progress\n");
check("lines are sorted by position", packingLines(multi).map((l) => l.position), [1, 2]);
check("progress uses the server's counts", packingProgress(multi), { total: 3, assigned: 1, complete: false });
check("progress label", progressLabel(packingProgress(multi)), "1 of 3 scanned");
check("units are numbered across the order", allUnits(multi).map((u) => [u.index, u.unit.unitId]), [
  [1, U1],
  [2, U2],
  [3, U3],
]);
check("next waiting unit is the first PROVISIONAL one", nextWaitingUnit(multi)?.unit.unitId, U2);
check("findUnit resolves a unit and its line", findUnit(multi, U3)?.line.productName, "Tour Poster");
check("findUnit(null) is null", findUnit(multi, null), null);
check("queue summary: first line + how many more", orderSummary(multi), {
  name: "Lumen Tour Tee",
  code: "123456780000",
  pick: "S / Red",
  hasVariant: true,
  moreLines: 1,
});
const done: OrderPackingState = { ...multi, unitsAssigned: 3 };
check("complete when every unit is scanned", packingProgress(done).complete, true);
check("nothing to pack: no lines", packingLines({ ...legacy, unitState: "NONE", unit: null }), []);

console.log("\nPacking: legacy single-unit backend\n");
check("legacy state becomes one line of one unit", packingLines(legacy).map((l) => l.units.length), [1]);
check("legacy unit has no id (never sent as unitId)", allUnits(legacy)[0].unit.unitId, "");
check("legacy progress is derived", packingProgress(legacy), { total: 1, assigned: 1, complete: true });

console.log("\nPacking: scan request body (POST /admin/orders/:id/units)\n");
const b1 = buildScanBody({ tagId: " 04A1 " });
check("tag only, trimmed", b1, { tagId: "04A1" });
check("tag-only body passes the server schema", ok(assignUnitSchema, b1), true);
const b2 = buildScanBody({ skuCode: "123456780000-000002" }, { unitId: U2 });
check("aimed at a unit", b2, { skuCode: "123456780000-000002", unitId: U2 });
check("aimed body passes the server schema", ok(assignUnitSchema, b2), true);
const b3 = buildScanBody({ serialNumber: 2 }, { unitId: U1, replace: true });
check("replace on a unit", b3, { serialNumber: 2, unitId: U1, replace: true });
check("replace body passes the server schema", ok(assignUnitSchema, b3), true);
check("an empty (legacy) unitId is never sent", buildScanBody({ tagId: "X" }, { unitId: "" }), { tagId: "X" });
check("replace:false is omitted", buildScanBody({ tagId: "X" }, { replace: false }), { tagId: "X" });

/* ---- Packing errors ------------------------------------------------- */

console.log("\nPacking: every error code gets a clear message\n");
const err = (code: string, message = "", details: unknown = null, status = 400) =>
  packerError(new ApiError(status, code, message, details));
check("wrong item", err("ORDERS_WRONG_ITEM").title, "Wrong item");
const unavailable = err(
  "ORDERS_UNIT_UNAVAILABLE",
  "410000030001-000007 is already sold: it is the unit of order odr067 (SHIPPED).",
  { skuCode: "410000030001-000007", reason: "SOLD", orderId: "o-2", orderPublicCode: "odr067", orderStatus: "SHIPPED" },
  409
);
check("unavailable: server message verbatim", unavailable.title, "410000030001-000007 is already sold: it is the unit of order odr067 (SHIPPED).");
check("unavailable: links to the holding order", unavailable.link, { href: "/orders/o-2", label: "Open order odr067" });
check("already assigned", err("ORDERS_UNIT_ALREADY_ASSIGNED", "", null, 409).title, "Every unit this item fits is already packed.");
check("unit not found", err("ORDERS_UNIT_NOT_FOUND", "", null, 404).title, "Unknown tag or code — scan again.");
check("not assignable", err("ORDERS_NOT_ASSIGNABLE").title, "This order isn't waiting to be packed.");
check("no waiting order", err("ORDERS_NO_WAITING_ORDER", "", null, 404).title, "No order needs this item — put it back on the shelf.");
check("assign conflict", err("ORDERS_ASSIGN_CONFLICT", "", null, 409).title, "Someone else just scanned this — scan again.");
check("ship before every unit", err("ORDERS_UNIT_NOT_ASSIGNED").title, "Scan every item before shipping.");
check(
  "friendly copy: line required",
  new ApiError(400, "PAYMENTS_ORDER_LINE_REQUIRED", "", null).friendly,
  "This order has several lines — choose the line to refund."
);
check(
  "friendly copy: warehouse code taken",
  new ApiError(409, "ORDERS_WAREHOUSE_CODE_TAKEN", "", null).friendly.startsWith("Another warehouse"),
  true
);

/* ---- Money ---------------------------------------------------------- */

console.log("\nOrder lines: totals and tax\n");
const line = (id: string, position: number, o: Partial<OrderLine>): OrderLine => ({
  id,
  position,
  product: { id: `p-${position}`, name: `Drop ${position}`, code: `00000000000${position}` },
  quantity: 1,
  unitPrice: "0.00",
  subtotal: "0.00",
  taxRate: "0.000",
  taxAmount: "0.00",
  shippingAmount: "0.00",
  discountAmount: "0.00",
  lineTotal: "0.00",
  refundedAmount: "0.00",
  ...o,
});
const lines = [
  line(LINE_A, 1, { quantity: 2, unitPrice: "29.00", subtotal: "58.00", taxRate: "0.180", taxAmount: "8.85", shippingAmount: "4.50", lineTotal: "62.50", refundedAmount: "31.25" }),
  line(LINE_B, 2, { unitPrice: "12.10", subtotal: "12.10", taxRate: "0.180", taxAmount: "1.85", shippingAmount: "0.00", lineTotal: "12.10" }),
];
check("totals are sums of the lines (tax inside subtotal)", lineTotals(lines), {
  subtotal: "70.10",
  tax: "10.70",
  shipping: "4.50",
  discount: "0.00",
  total: "74.60",
  refunded: "31.25",
});
check("tax rate label", taxRateLabel("0.180"), "18%");
check("tax rate label (fraction)", taxRateLabel("0.075"), "7.5%");
check("no tax → no label", taxRateLabel("0.000"), null);

/* ---- Refunds -------------------------------------------------------- */

console.log("\nRefunds: per-line cap and request body\n");
const m: OrderMoneySummary = {
  currency: "GBP",
  charged: "74.60",
  paid: "74.60",
  refunded: "31.25",
  refundInProgress: "0.00",
  refundFailed: "0.00",
  refundable: "43.35",
  canRequestRefund: true,
  refundBlockedReason: null,
  openRefundId: null,
  lines: [
    { lineId: LINE_A, position: 1, charged: "62.50", refunded: "31.25", refundInProgress: "0.00", refundable: "31.25", canRequestRefund: true, refundBlockedReason: null, openRefundId: null },
    { lineId: LINE_B, position: 2, charged: "12.10", refunded: "0.00", refundInProgress: "0.00", refundable: "12.10", canRequestRefund: true, refundBlockedReason: null, openRefundId: null },
  ],
};
check("cap = the line's balance", refundCap(m, LINE_A), 31.25);
check("cap never exceeds what the order has left", refundCap({ ...m, refundable: "20.00" }, LINE_A), 20);
check("no line → the order's balance", refundCap(m, null), 43.35);
check("no money access → no cap", refundCap(undefined, LINE_A), null);

const draft = (o: Partial<RefundDraft> = {}): RefundDraft => ({
  orderId: ORDER,
  orderLineId: LINE_A,
  multiLine: true,
  reasonCode: "DEFECTIVE_ITEM",
  reason: "Print peeled after one wash.",
  amount: "",
  quantity: "",
  lineQuantity: 2,
  physicalReturnRequired: true,
  cap: 31.25,
  ...o,
});
const full = buildRefundRequest(draft());
check("whole-line refund: line named, no amount", full.ok && full.body, {
  orderId: ORDER,
  orderLineId: LINE_A,
  reasonCode: "DEFECTIVE_ITEM",
  reason: "Print peeled after one wash.",
  physicalReturnRequired: true,
});
check("whole-line body passes the server schema", full.ok && ok(requestRefundSchema, full.body), true);
const part = buildRefundRequest(draft({ amount: "10.5", quantity: "1" }));
check("partial with units back", part.ok && part.body, {
  orderId: ORDER,
  orderLineId: LINE_A,
  quantity: 1,
  reasonCode: "DEFECTIVE_ITEM",
  reason: "Print peeled after one wash.",
  amount: "10.50",
  physicalReturnRequired: true,
});
check("partial body passes the server schema", part.ok && ok(requestRefundSchema, part.body), true);
check("over the line's balance is refused in the form", buildRefundRequest(draft({ amount: "31.26" })).ok, false);
check("exactly the balance is allowed", buildRefundRequest(draft({ amount: "31.25" })).ok, true);
check("a multi-line order needs a line", !buildRefundRequest(draft({ orderLineId: null })).ok, true);
check("a single-line order omits the line", (() => {
  const r = buildRefundRequest(draft({ orderLineId: null, multiLine: false }));
  return r.ok && !("orderLineId" in r.body);
})(), true);
check("quantity above the line's units is refused", buildRefundRequest(draft({ quantity: "3" })).ok, false);
check("quantity is never above 5", buildRefundRequest(draft({ quantity: "6", lineQuantity: 9 })).ok, false);
check("nothing left on the line is refused", buildRefundRequest(draft({ cap: 0 })).ok, false);
check("bad amount format is refused", buildRefundRequest(draft({ amount: "1.234" })).ok, false);
check("without money access the amount isn't capped client-side", buildRefundRequest(draft({ cap: null, amount: "999" })).ok, true);

/* ---- Shipping setup ------------------------------------------------- */

console.log("\nShipping setup: request bodies\n");
const MARKET = "1f000000-0000-4000-8000-000000000001";
const DROP = "2f000000-0000-4000-8000-000000000002";
const WH = "3f000000-0000-4000-8000-000000000003";
const rate = (o: Partial<RateForm> = {}): RateForm => ({
  marketId: MARKET,
  warehouseId: "",
  providerName: " Delhivery ",
  target: "market",
  productId: "",
  category: "",
  amount: "60",
  perUnit: false,
  priority: "",
  ...o,
});
const r1 = buildRateCreate(rate());
check("market-wide rate", r1.ok && r1.body, { marketId: MARKET, providerName: "Delhivery", amount: "60.00", perUnit: false, priority: 0 });
check("market-wide rate passes the server schema", r1.ok && ok(createRateSchema, r1.body), true);
const r2 = buildRateCreate(rate({ target: "drop", productId: DROP, category: "POSTER", warehouseId: WH, perUnit: true, priority: "5" }));
check("drop rate sends the drop only, never a category too", r2.ok && [r2.body.productId, r2.body.category, r2.body.warehouseId], [DROP, null, WH].map((x) => x ?? undefined));
check("drop rate passes the server schema", r2.ok && ok(createRateSchema, r2.body), true);
const r3 = buildRateCreate(rate({ target: "category", category: "POSTER", amount: "0" }));
check("free category rate", r3.ok && [r3.body.category, r3.body.amount], ["POSTER", "0.00"]);
check("category rate passes the server schema", r3.ok && ok(createRateSchema, r3.body), true);
check("drop target needs a drop", buildRateCreate(rate({ target: "drop" })).ok, false);
check("priority is bounded", buildRateCreate(rate({ priority: "1001" })).ok, false);
check("amount with 3 decimals is refused", buildRateCreate(rate({ amount: "1.005" })).ok, false);
check("rate target: market", rateTarget({ productId: null, category: null }).kind, "market");

const w = buildWarehouseCreate({ name: "Bengaluru", code: "blr-01", countryCode: "in", organizationId: "", isDefault: true });
check("warehouse body upper-cases code and country", w.ok && w.body, { name: "Bengaluru", code: "BLR-01", countryCode: "IN", isDefault: true });
check("warehouse body passes the server schema", w.ok && ok(createWarehouseSchema, w.body), true);
check("bad code is refused", buildWarehouseCreate({ name: "X", code: "-x", countryCode: "IN", organizationId: "", isDefault: false }).ok, false);

console.log(failures ? `\n${failures} check(s) FAILED.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
