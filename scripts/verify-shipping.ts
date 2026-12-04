/**
 * Verifies the shipping-setup logic this console owns
 * (hitbox-backend docs/orders/shipping-rates.md):
 *
 *   npm run verify:shipping
 *
 * - money: amounts stay 2-decimal strings (no float rounding);
 * - request bodies: create and edit for rates and warehouses, the delete
 *   paths (archive vs ?permanent=true);
 * - errors: every shipping code mapped by `code`, including the 409s
 *   ORDERS_WAREHOUSE_HAS_RATES (with the rate count) and
 *   ORDERS_SHIPPING_RATE_IN_USE;
 * - the country rule: a warehouse ships only for markets covering its
 *   country: the market-then-warehouse dropdown, ORDERS_WAREHOUSE_COUNTRY_MISMATCH
 *   (400 on a rate, 409 on moving a warehouse), and flagging older rates
 *   that checkout ignores;
 * - the permanent-delete confirm flow, with its fall-back to archive;
 * - the order rates are matched in.
 *
 * Request bodies are parsed with zod schemas copied from the backend DTO
 * (packages/orders/src/dto/shipping-config.dto.ts), so a body the console
 * builds is one the server accepts.
 */
import { z } from "zod";
import { ApiError } from "../src/lib/api/client";
import {
  DELETE_IDLE,
  IGNORED_RATE_MESSAGE,
  RATE_IN_USE_MESSAGE,
  buildRateCreate,
  buildRateUpdate,
  buildWarehouseCreate,
  buildWarehouseUpdate,
  compareRates,
  deleteFlow,
  formatAmount,
  isFreeAmount,
  normalizeAmount,
  rateDeletePath,
  rateIgnoredAtCheckout,
  rateTarget,
  ratesForWarehouseHref,
  reconcileWarehouse,
  shippingFailure,
  warehouseChoice,
  warehouseServesMarket,
  type DeleteEvent,
  type DeleteFlow,
  type RateForm,
} from "../src/lib/shipping";
import { COUNTRY_CODES, countryFlag, countryLabel } from "../src/lib/countries";
import type { ShippingRate, Warehouse } from "../src/lib/types";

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

/* ---- Backend schemas (copied from shipping-config.dto.ts) ----------- */

const uuid = z.string().uuid();
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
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
const updateRateSchema = z
  .object({
    providerName: z.string().trim().min(1).max(80),
    amount: money,
    perUnit: z.boolean(),
    priority: z.number().int().min(-1000).max(1000),
    isActive: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);
const createWarehouseSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
    countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
    organizationId: uuid.optional(),
    isDefault: z.boolean().default(false),
  })
  .strict();
const updateWarehouseSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
    isDefault: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0)
  .refine((v) => !(v.isDefault === true && v.isActive === false));

const ok = (schema: z.ZodTypeAny, body: unknown) => schema.safeParse(body).success;

/* ---- Fixtures ------------------------------------------------------- */

const MARKET = "1f000000-0000-4000-8000-000000000001";
const DROP = "2f000000-0000-4000-8000-000000000002";
const WH = "3f000000-0000-4000-8000-000000000003";
const ORG = "4f000000-0000-4000-8000-000000000004";
const RATE = "5f000000-0000-4000-8000-000000000005";

const form = (o: Partial<RateForm> = {}): RateForm => ({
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
const rateRow = (o: Partial<ShippingRate> = {}): ShippingRate => ({
  id: RATE,
  marketId: MARKET,
  warehouseId: null,
  providerName: "Delhivery",
  productId: null,
  category: null,
  amount: "60.00",
  perUnit: false,
  priority: 0,
  isActive: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...o,
});
const warehouseRow = (o: Partial<Warehouse> = {}): Warehouse => ({
  id: WH,
  name: "Bengaluru",
  code: "BLR-01",
  countryCode: "IN",
  organizationId: ORG,
  isDefault: true,
  isActive: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...o,
});
const apiErr = (status: number, code: string, details: unknown = null, message = "") =>
  new ApiError(status, code, message, details);

/* ---- Money ---------------------------------------------------------- */

console.log("\nMoney as strings\n");
check("whole amount gets 2 decimals", normalizeAmount("60"), "60.00");
check("one decimal is padded", normalizeAmount("60.5"), "60.50");
check("leading zeros dropped", normalizeAmount("007.10"), "7.10");
check("zero stays zero", normalizeAmount("0"), "0.00");
check("3 decimals refused (server would too)", normalizeAmount("1.005"), null);
check("negative refused", normalizeAmount("-1"), null);
check("float-unsafe amount kept exact", normalizeAmount("9999999999.99"), "9999999999.99");
check("display groups digits, keeps decimals", formatAmount("1250.5", "INR"), "INR 1,250.50");
check("display of a large amount", formatAmount("9999999999.99", "USD"), "USD 9,999,999,999.99");
check("display of a server value as-is", formatAmount("60.00", "INR"), "INR 60.00");
check("free: 0.00", isFreeAmount("0.00"), true);
check("free: 0", isFreeAmount("0"), true);
check("not free: 0.01", isFreeAmount("0.01"), false);

/* ---- Rate bodies ---------------------------------------------------- */

console.log("\nRates: request bodies\n");
const r1 = buildRateCreate(form());
check("market-wide rate", r1.ok && r1.body, { marketId: MARKET, providerName: "Delhivery", amount: "60.00", perUnit: false, priority: 0 });
check("market-wide rate passes the server schema", r1.ok && ok(createRateSchema, r1.body), true);
const r2 = buildRateCreate(form({ target: "drop", productId: DROP, category: "POSTER", warehouseId: WH, perUnit: true, priority: "5" }));
check(
  "drop rate sends the drop only, never a category too",
  r2.ok && [r2.body.productId, "category" in r2.body, r2.body.warehouseId, r2.body.perUnit, r2.body.priority],
  [DROP, false, WH, true, 5]
);
check("drop rate passes the server schema", r2.ok && ok(createRateSchema, r2.body), true);
const r3 = buildRateCreate(form({ target: "category", category: " POSTER ", productId: DROP, amount: "0" }));
check("free category rate, never a drop too", r3.ok && [r3.body.category, "productId" in r3.body, r3.body.amount], ["POSTER", false, "0.00"]);
check("category rate passes the server schema", r3.ok && ok(createRateSchema, r3.body), true);
check("amount stays a string", r1.ok && typeof r1.body.amount, "string");
check("drop target needs a drop", buildRateCreate(form({ target: "drop" })).ok, false);
check("category target needs a category", buildRateCreate(form({ target: "category" })).ok, false);
check("market is required", buildRateCreate(form({ marketId: "" })).ok, false);
check("priority -1000 accepted", buildRateCreate(form({ priority: "-1000" })).ok, true);
check("priority 1001 refused", buildRateCreate(form({ priority: "1001" })).ok, false);
check("priority 1.5 refused", buildRateCreate(form({ priority: "1.5" })).ok, false);
const bad = buildRateCreate(form({ amount: "1.005", providerName: "" }));
check("bad fields are reported per field", !bad.ok && Object.keys(bad.errors).sort(), ["amount", "providerName"]);
check("rate target: market", rateTarget({ productId: null, category: null }).kind, "market");
check("rate target: drop wins over a stray category", rateTarget({ productId: DROP, category: "X" }).kind, "drop");

console.log("\nRates: edit bodies (no retargeting)\n");
const editOf = (o: Partial<{ providerName: string; amount: string; perUnit: boolean; priority: string; isActive: boolean }> = {}) =>
  buildRateUpdate(rateRow(), { providerName: "Delhivery", amount: "60.00", perUnit: false, priority: "0", isActive: true, ...o });
const e0 = editOf();
check("unchanged edit sends nothing", e0.ok && e0.body, null);
const e1 = editOf({ amount: "60" });
check("60 vs 60.00 is no change", e1.ok && e1.body, null);
const e2 = editOf({ amount: "75.5", priority: "10" });
check("changed fields only", e2.ok && e2.body, { amount: "75.50", priority: 10 });
check("edit body passes the server schema", e2.ok && ok(updateRateSchema, e2.body), true);
const e3 = buildRateUpdate(rateRow(), {
  ...form({ marketId: "other", warehouseId: WH, target: "drop", productId: DROP }),
  providerName: "Delhivery",
  amount: "60.00",
  priority: "0",
  isActive: false,
});
check("edit never sends market, warehouse, drop or category", e3.ok && e3.body, { isActive: false });
check("edit body (deactivate) passes the server schema", e3.ok && ok(updateRateSchema, e3.body), true);

/* ---- Warehouse bodies ----------------------------------------------- */

console.log("\nWarehouses: request bodies\n");
const w1 = buildWarehouseCreate({ name: "Bengaluru", code: "blr-01", countryCode: "in", organizationId: "", isDefault: true });
check("upper-cases code and country, platform warehouse", w1.ok && w1.body, { name: "Bengaluru", code: "BLR-01", countryCode: "IN", isDefault: true });
check("create passes the server schema", w1.ok && ok(createWarehouseSchema, w1.body), true);
const w2 = buildWarehouseCreate({ name: "Pune", code: "PNQ_1", countryCode: "IN", organizationId: ORG, isDefault: false });
check("organization warehouse", w2.ok && w2.body.organizationId, ORG);
check("bad code is refused", buildWarehouseCreate({ name: "X", code: "-x", countryCode: "IN", organizationId: "", isDefault: false }).ok, false);
check("bad country is refused", buildWarehouseCreate({ name: "X", code: "AB", countryCode: "IND", organizationId: "", isDefault: false }).ok, false);

const wEdit = (o: Partial<{ name: string; countryCode: string; isDefault: boolean; isActive: boolean }>, row = warehouseRow()) =>
  buildWarehouseUpdate(row, { name: row.name, countryCode: row.countryCode, isDefault: row.isDefault, isActive: row.isActive, ...o });
const we0 = wEdit({});
check("unchanged warehouse edit sends nothing", we0.ok && we0.body, null);
const we1 = wEdit({ isActive: false, isDefault: true });
check("deactivating the default never sends isDefault:true", we1.ok && we1.body, { isActive: false });
check("deactivate body passes the server schema", we1.ok && ok(updateWarehouseSchema, we1.body), true);
const we2 = wEdit({ isDefault: true }, warehouseRow({ isDefault: false }));
check("make default", we2.ok && we2.body, { isDefault: true });
const we3 = wEdit({ name: " Bengaluru 2 ", countryCode: "us" });
check("rename and country, trimmed and upper-cased", we3.ok && we3.body, { name: "Bengaluru 2", countryCode: "US" });
check("edit never sends code or organization", we3.ok && we3.body && ("code" in we3.body || "organizationId" in we3.body), false);

/* ---- Paths ---------------------------------------------------------- */

console.log("\nDelete paths and links\n");
check("archive path", rateDeletePath(RATE, false), `admin/orders/shipping/rates/${RATE}`);
check("permanent delete path", rateDeletePath(RATE, true), `admin/orders/shipping/rates/${RATE}?permanent=true`);
check("rates-for-warehouse link", ratesForWarehouseHref(WH), `/shipping?tab=rates&warehouseId=${WH}&includeInactive=true`);
check(
  "rates-for-warehouse link, one market",
  ratesForWarehouseHref(WH, MARKET),
  `/shipping?tab=rates&warehouseId=${WH}&marketId=${MARKET}&includeInactive=true`
);

/* ---- Errors --------------------------------------------------------- */

console.log("\nErrors, mapped by code\n");
const has2 = shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_HAS_RATES", { activeRates: 2 }, "2 active shipping rates are tied…"));
check("409 has rates → count from details", has2.kind === "hasRates" && [has2.activeRates, has2.message], [2, "Archive or retarget those 2 rates first."]);
const has1 = shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_HAS_RATES", { activeRates: 1 }));
check("409 has rates → singular", has1.message, "Archive or retarget that 1 rate first.");
const hasN = shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_HAS_RATES"));
check("409 has rates without details still explains", hasN.kind === "hasRates" && hasN.activeRates, null);
const inUse = shippingFailure(apiErr(409, "ORDERS_SHIPPING_RATE_IN_USE", null, "This rate has priced an order…"));
check("409 rate in use", [inUse.kind, inUse.message], ["inUse", RATE_IN_USE_MESSAGE]);
check("409 code taken", shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_CODE_TAKEN")).kind, "codeTaken");
check("404 warehouse → refresh", shippingFailure(apiErr(404, "ORDERS_WAREHOUSE_NOT_FOUND")).kind, "gone");
check("404 rate → refresh", shippingFailure(apiErr(404, "ORDERS_SHIPPING_RATE_NOT_FOUND")).kind, "gone");
const ref = shippingFailure(apiErr(404, "ORDERS_SHIPPING_REFERENCE_NOT_FOUND", null, "Market x not found."));
check("404 reference shows the server's message", [ref.kind, ref.message], ["reference", "Market x not found."]);
const v422 = shippingFailure(
  apiErr(422, "VALIDATION_ERROR", [{ path: ["category"], message: "Aim a rate at a drop or a category, not both." }])
);
check("422 → field errors", v422.kind === "fields" && v422.errors, { category: "Aim a rate at a drop or a category, not both." });
const v400 = shippingFailure(apiErr(400, "VALIDATION_ERROR", [{ path: "isDefault", message: "A warehouse cannot be both the default and inactive." }]));
check("400 → field errors", v400.kind === "fields" && Object.keys(v400.errors), ["isDefault"]);
check("not mapped by message text", shippingFailure(apiErr(409, "SOMETHING_ELSE", null, "This rate has priced an order")).kind, "other");
check("friendly copy: has rates", apiErr(409, "ORDERS_WAREHOUSE_HAS_RATES").friendly.includes("Archive or retarget"), true);
check("friendly copy: in use", apiErr(409, "ORDERS_SHIPPING_RATE_IN_USE").friendly, RATE_IN_USE_MESSAGE);

/* ---- Country rule --------------------------------------------------- */

console.log("\nA warehouse ships only for markets that cover its country\n");
check(
  "country list is ISO alpha-2, upper-case, unique",
  COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c)) && new Set(COUNTRY_CODES).size === COUNTRY_CODES.length,
  true
);
check("country list has IN and US", ["IN", "US"].every((c) => COUNTRY_CODES.includes(c)), true);
check("flag from letters", countryFlag("in"), "\u{1F1EE}\u{1F1F3}");
check("label has code and name", countryLabel("IN").endsWith("IN · India"), true);

const INDIA = { countryCodes: ["IN"] };
const US = { countryCodes: ["US", "PR"] };
const kolkata = warehouseRow({ id: "kol", code: "CCU-01", countryCode: "IN" });
const newark = warehouseRow({ id: "ewr", code: "EWR-01", countryCode: "US", organizationId: null, isDefault: false });
check("Kolkata serves India", warehouseServesMarket(kolkata, INDIA), true);
check("Kolkata never serves the US", warehouseServesMarket(kolkata, US), false);
check("case-insensitive country match", warehouseServesMarket({ countryCode: "us" }, US), true);
check("unknown market → can't tell", warehouseServesMarket(kolkata, undefined), null);
check("unknown warehouse → can't tell", warehouseServesMarket(undefined, INDIA), null);

check("legacy rate: US market tied to Kolkata is ignored", rateIgnoredAtCheckout(rateRow({ warehouseId: "kol" }), kolkata, US), true);
check("rate in its own market's country is fine", rateIgnoredAtCheckout(rateRow({ warehouseId: "kol" }), kolkata, INDIA), false);
check("rate for any warehouse is never flagged", rateIgnoredAtCheckout(rateRow(), undefined, US), false);
check("can't tell (market not loaded) → not flagged", rateIgnoredAtCheckout(rateRow({ warehouseId: "kol" }), kolkata, undefined), false);
check("can't tell (warehouse not loaded) → not flagged", rateIgnoredAtCheckout(rateRow({ warehouseId: "kol" }), undefined, US), false);
check("legacy warning copy", IGNORED_RATE_MESSAGE, "Warehouse is outside this market and is ignored. Archive or recreate it.");

console.log("\nRate form: market first, then its warehouses\n");
check("no market → pick one first", warehouseChoice("", [kolkata]), { state: "pickMarket" });
check("market chosen, list loading", warehouseChoice(MARKET, undefined), { state: "loading" });
check("market with no warehouse in its countries → only Any", warehouseChoice(MARKET, []), { state: "none" });
const mixed = warehouseChoice(MARKET, [kolkata, warehouseRow({ id: "off", isActive: false })]);
check("inactive warehouses are not offered", mixed.state === "some" && mixed.options.map((w) => w.id), ["kol"]);
check("only inactive ones → only Any", warehouseChoice(MARKET, [warehouseRow({ isActive: false })]).state, "none");
check("Any warehouse stays Any", reconcileWarehouse("", warehouseChoice(MARKET, [kolkata])), "");
check("kept while the new list loads", reconcileWarehouse("kol", warehouseChoice(MARKET, undefined)), "kol");
check("kept when the new market still has it", reconcileWarehouse("kol", warehouseChoice(MARKET, [kolkata])), "kol");
check("cleared when India → US (Kolkata not in the US list)", reconcileWarehouse("kol", warehouseChoice(MARKET, [newark])), "");
check("cleared when the market has none", reconcileWarehouse("kol", warehouseChoice(MARKET, [])), "");
check("cleared when the market is unset", reconcileWarehouse("kol", warehouseChoice("", undefined)), "");
const cleared = buildRateCreate(form({ warehouseId: reconcileWarehouse(WH, warehouseChoice(MARKET, [])) }));
check("a cleared warehouse is left out of the body", cleared.ok && "warehouseId" in cleared.body, false);

console.log("\nORDERS_WAREHOUSE_COUNTRY_MISMATCH\n");
const onRate = shippingFailure(
  apiErr(400, "ORDERS_WAREHOUSE_COUNTRY_MISMATCH", { warehouseId: "kol", warehouseCountry: "IN", marketCountries: ["US", "PR"] })
);
check(
  "400 on a rate create",
  onRate.kind === "countryMismatch" && [onRate.on, onRate.warehouseCountry, onRate.marketCountries],
  ["rate", "IN", ["US", "PR"]]
);
check("400 message names both sides", onRate.message.includes("IN · India") && onRate.message.includes("US, PR"), true);
check("400 is not treated as plain validation", onRate.kind, "countryMismatch");
const onMove = shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_COUNTRY_MISMATCH", { marketId: MARKET, countryCode: "US" }));
check(
  "409 on moving a warehouse",
  onMove.kind === "countryMismatch" && [onMove.on, onMove.marketId, onMove.countryCode],
  ["warehouse", MARKET, "US"]
);
check("409 message", onMove.message, `Archive or retarget those rates before moving this warehouse to ${countryLabel("US")}.`);
const bare = shippingFailure(apiErr(409, "ORDERS_WAREHOUSE_COUNTRY_MISMATCH"));
check("409 without details still explains", bare.message, "Archive or retarget those rates before moving this warehouse to that country.");
check(
  "friendly copy shows the server's message",
  apiErr(400, "ORDERS_WAREHOUSE_COUNTRY_MISMATCH", null, "Warehouse CCU-01 is in IN…").friendly,
  "Warehouse CCU-01 is in IN…"
);
const move = buildWarehouseUpdate(kolkata, { name: kolkata.name, countryCode: "us", isDefault: true, isActive: true });
check("country change body", move.ok && move.body, { countryCode: "US" });
check("country change passes the server schema", move.ok && ok(updateWarehouseSchema, move.body), true);

/* ---- Permanent-delete flow ------------------------------------------ */

console.log("\nPermanent delete: confirm, then archive on 409\n");
const run = (events: DeleteEvent[], from: DeleteFlow = DELETE_IDLE) => events.reduce(deleteFlow, from);
check("open asks to confirm", run([{ type: "open", rateId: RATE }]), { step: "confirm", rateId: RATE });
check("cancel at confirm does nothing", run([{ type: "open", rateId: RATE }, { type: "cancel" }]), DELETE_IDLE);
check(
  "confirm → deleting → done",
  run([{ type: "open", rateId: RATE }, { type: "confirm" }, { type: "deleted" }]),
  DELETE_IDLE
);
check(
  "no request until confirmed (deleted ignored at confirm)",
  run([{ type: "open", rateId: RATE }, { type: "deleted" }]),
  { step: "confirm", rateId: RATE }
);
const afterInUse = run([{ type: "open", rateId: RATE }, { type: "confirm" }, { type: "failed", failure: inUse }]);
check("409 in use → offer archive", afterInUse, { step: "inUse", rateId: RATE });
check(
  "archive instead → archiving → done",
  run([{ type: "archive" }, { type: "archived" }], afterInUse),
  DELETE_IDLE
);
check("cancel the archive offer", run([{ type: "cancel" }], afterInUse), DELETE_IDLE);
check(
  "other failure closes (toast shown)",
  run([{ type: "open", rateId: RATE }, { type: "confirm" }, { type: "failed", failure: shippingFailure(apiErr(404, "ORDERS_SHIPPING_RATE_NOT_FOUND")) }]),
  DELETE_IDLE
);
check(
  "cancel ignored while deleting",
  run([{ type: "open", rateId: RATE }, { type: "confirm" }, { type: "cancel" }]),
  { step: "deleting", rateId: RATE }
);
check(
  "archive failure closes",
  run([{ type: "archive" }, { type: "failed", failure: shippingFailure(apiErr(500, "INTERNAL")) }], afterInUse),
  DELETE_IDLE
);
check("a second open while busy is ignored", run([{ type: "open", rateId: "other" }], afterInUse), afterInUse);

/* ---- Matching order ------------------------------------------------- */

console.log("\nRates listed in the order they are matched\n");
const rows = [
  rateRow({ id: "a-market", priority: 50 }),
  rateRow({ id: "b-cat", category: "POSTER" }),
  rateRow({ id: "c-drop-any", productId: DROP }),
  rateRow({ id: "d-drop-wh", productId: DROP, warehouseId: WH }),
  rateRow({ id: "e-drop-any-hi", productId: DROP, priority: 9 }),
];
check(
  "drop (warehouse-tied, then priority) → category → market",
  [...rows].sort(compareRates).map((r) => r.id),
  ["d-drop-wh", "e-drop-any-hi", "c-drop-any", "b-cat", "a-market"]
);

console.log(failures ? `\n${failures} check(s) FAILED.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
