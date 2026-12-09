/**
 * Verifies the discount and coupon logic this console owns
 * (hitbox-backend docs/orders/discounts-design.md §8):
 *
 *   npm run verify:discounts
 *
 * - money round-trips in integer minor units through strings, never a float;
 * - percent ⇄ basis points;
 * - the discount form: client rules mirror the backend's schema and
 *   `ruleProblem`, create bodies, and edit bodies that send only what
 *   changed (targets / markets whole, and only when changed);
 * - coupon codes: one, a pasted list, a generated batch, limits, and edits
 *   where an emptied field clears it (null);
 * - errors mapped by `code`: 422 field paths, DISCOUNT_INVALID_RULE,
 *   DISCOUNT_CAMPAIGN_KEY_TAKEN, COUPON_CODE_TAKEN with its clashing codes;
 * - the CSV built for created codes.
 *
 * Request bodies are parsed with zod schemas copied from the backend DTO
 * (packages/discounts/src/dto/discounts.dto.ts), so a body the console
 * builds is one the server accepts.
 */
import { z } from "zod";
import { ApiError } from "../src/lib/api/client";
import {
  EMPTY_COUPON_FORM,
  EMPTY_DISCOUNT_FORM,
  bpsToPercent,
  buildCouponCreate,
  buildCouponUpdate,
  buildDiscountBody,
  buildDiscountUpdate,
  codesCsv,
  couponEditForm,
  couponVisibility,
  discountFailure,
  discountValueLabel,
  formFromDiscount,
  formatMinor,
  isoToLocalInput,
  localInputToIso,
  minorToAmount,
  parseCodeList,
  percentToBps,
  toMinor,
  windowState,
  type DiscountForm,
  type MarketInfo,
} from "../src/lib/discounts";
import type { Discount } from "../src/lib/types";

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

/* ---- Backend schemas (copied from discounts.dto.ts) ----------------- */

const uuid = z.string().uuid();
const minor = z.number().int().min(0).max(2_000_000_000);
const targetSchema = z.object({
  kind: z.enum(["PRODUCT", "COLLECTION", "ARTIST", "CATEGORY"]),
  mode: z.enum(["INCLUDE", "EXCLUDE"]).default("INCLUDE"),
  targetRef: z.string().trim().min(1).max(200),
});
const marketSchema = z.object({
  marketId: uuid,
  fixedMinor: minor.nullable().optional(),
  currency: z.enum(["INR", "USD"]).nullable().optional(),
});
const baseFields = {
  campaignKey: z.string().trim().min(2).max(64).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  type: z.enum(["PERCENTAGE", "FIXED_AMOUNT", "FREE_SHIPPING"]),
  scope: z.enum(["ORDER", "PRODUCT"]).default("ORDER"),
  percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
  maxDiscountMinor: minor.nullable().optional(),
  minOrderMinor: minor.nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]).default("DRAFT"),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  firstOrderOnly: z.boolean().default(false),
  newUserOnly: z.boolean().default(false),
  newUserWindowDays: z.number().int().min(1).max(3650).default(30),
  combinable: z.boolean().default(false),
  isAutomatic: z.boolean().default(false),
  priority: z.number().int().min(-1000).max(1000).default(0),
  maxRedemptions: z.number().int().min(1).nullable().optional(),
  maxPerUser: z.number().int().min(1).nullable().optional(),
  targets: z.array(targetSchema).max(200).default([]),
  markets: z.array(marketSchema).max(50).default([]),
};
const createDiscountSchema = z.object(baseFields);
const updateDiscountSchema = z.object({
  name: baseFields.name.optional(),
  description: baseFields.description,
  type: baseFields.type.optional(),
  scope: z.enum(["ORDER", "PRODUCT"]).optional(),
  percentBps: baseFields.percentBps,
  maxDiscountMinor: baseFields.maxDiscountMinor,
  minOrderMinor: baseFields.minOrderMinor,
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
  startsAt: baseFields.startsAt,
  endsAt: baseFields.endsAt,
  firstOrderOnly: z.boolean().optional(),
  newUserOnly: z.boolean().optional(),
  newUserWindowDays: z.number().int().min(1).max(3650).optional(),
  combinable: z.boolean().optional(),
  isAutomatic: z.boolean().optional(),
  priority: baseFields.priority.optional(),
  maxRedemptions: baseFields.maxRedemptions,
  maxPerUser: baseFields.maxPerUser,
  targets: z.array(targetSchema).max(200).optional(),
  markets: z.array(marketSchema).max(50).optional(),
});
/** The backend's cross-field rules (dto `ruleProblem`). */
function ruleProblem(d: {
  type: string;
  percentBps?: number | null;
  markets?: { fixedMinor?: number | null; currency?: string | null }[];
  startsAt?: Date | null;
  endsAt?: Date | null;
  scope?: string;
  targets?: unknown[];
}): string | null {
  if (d.type === "PERCENTAGE" && !d.percentBps) return "A percentage discount needs percentBps.";
  if (d.type === "FIXED_AMOUNT") {
    if (!d.markets || d.markets.length === 0) return "A fixed discount needs at least one market with an amount.";
    if (d.markets.some((m) => m.fixedMinor == null || !m.currency)) return "Every market of a fixed discount needs fixedMinor and currency.";
  }
  if (d.startsAt && d.endsAt && d.endsAt <= d.startsAt) return "endsAt must be after startsAt.";
  if (d.scope === "PRODUCT" && (!d.targets || d.targets.length === 0)) return "A product-scoped discount needs at least one target.";
  return null;
}
const codeText = z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/);
const couponLimits = {
  maxRedemptions: z.number().int().min(1).nullable().optional(),
  maxPerUser: z.number().int().min(1).nullable().optional(),
  assignedUserId: uuid.nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  isPublic: z.boolean().optional(),
};
const createCouponsSchema = z
  .object({
    code: codeText.optional(),
    codes: z.array(codeText).min(1).max(1000).optional(),
    generate: z
      .object({
        count: z.number().int().min(1).max(1000),
        prefix: z.string().trim().max(16).regex(/^[A-Za-z0-9_-]*$/).default(""),
        length: z.number().int().min(6).max(24).default(10),
      })
      .optional(),
    ...couponLimits,
  })
  .refine((d) => [d.code, d.codes, d.generate].filter(Boolean).length === 1);
const updateCouponSchema = z.object({ isActive: z.boolean().optional(), ...couponLimits });

const accepted = (schema: z.ZodType, body: unknown) => schema.safeParse(body).success;

/* ---- Fixtures ------------------------------------------------------- */

const IN = "7c1d9e2f-6a3b-4c5d-8e9f-0a1b2c3d4e5f";
const US = "0e5f7a1c-3b2d-4e8f-9a0b-1c2d3e4f5a6b";
const GB = "b2e4f6a8-1c3d-4e5f-9a7b-8c9d0e1f2a3b";
const DROP = "5d0b9e1c-2a4f-4b8e-9c1d-7e6f5a4b3c2d";
const USER = "2f6d7c8b-4a1e-4b9c-8d3f-5e6a7b8c9d0e";
const MARKETS: MarketInfo[] = [
  { id: IN, currency: "INR", label: "India" },
  { id: US, currency: "USD", label: "United States" },
  { id: GB, currency: "GBP", label: "United Kingdom" },
];
const form = (over: Partial<DiscountForm>): DiscountForm => ({
  ...EMPTY_DISCOUNT_FORM,
  campaignKey: "diwali-2026",
  name: "Diwali",
  percent: "10",
  ...over,
});
function built(f: DiscountForm) {
  const r = buildDiscountBody(f, MARKETS);
  return r.ok ? r.body : null;
}
function errs(f: DiscountForm) {
  const r = buildDiscountBody(f, MARKETS);
  return r.ok ? {} : r.errors;
}

/* ---- Money and percent ---------------------------------------------- */

console.log("\nMoney in minor units, percent in basis points\n");
check("12.34 → 1234", toMinor("12.34"), 1234);
check("12.3 → 1230", toMinor("12.3"), 1230);
check("12 → 1200", toMinor("12"), 1200);
check("0 → 0", toMinor("0"), 0);
check("1,250.50 → 125050", toMinor("1,250.50"), 125050);
check("0.29 stays 29 (a float would give 28.999…)", toMinor("0.29"), 29);
check("1.005 refused (three decimals)", toMinor("1.005"), null);
check("-5 refused", toMinor("-5"), null);
check("abc refused", toMinor("abc"), null);
check("above the backend ceiling refused", toMinor("20000000.01"), null);
check("the ceiling itself accepted", toMinor("20000000"), 2_000_000_000);
check("1234 → 12.34", minorToAmount(1234), "12.34");
check("5 → 0.05", minorToAmount(5), "0.05");
check("0 → 0.00", minorToAmount(0), "0.00");
check("formatMinor groups digits", formatMinor(12345678, "INR"), "INR 123,456.78");
check("formatMinor without a currency", formatMinor(50000), "500.00");
for (const s of ["0.01", "9.99", "1234.56", "19999999.99"]) {
  check(`round trip ${s}`, minorToAmount(toMinor(s)!), s);
}
check("12.5 % → 1250 bps", percentToBps("12.5"), 1250);
check("10 % → 1000 bps", percentToBps("10"), 1000);
check("0.01 % → 1 bps", percentToBps("0.01"), 1);
check("100 % → 10000 bps", percentToBps("100"), 10000);
check("'15 %' accepted", percentToBps("15 %"), 1500);
check("0 % refused", percentToBps("0"), null);
check("100.01 % refused", percentToBps("100.01"), null);
check("12.345 % refused", percentToBps("12.345"), null);
check("1250 bps → 12.50", bpsToPercent(1250), "12.50");
check("1 bps → 0.01", bpsToPercent(1), "0.01");

console.log("\nDates\n");
const local = "2026-12-07T09:30";
check("local input → ISO → local input", isoToLocalInput(localInputToIso(local)!), local);
check("empty → null", localInputToIso(""), null);
check("garbage → undefined", localInputToIso("nope"), undefined);

/* ---- Create bodies -------------------------------------------------- */

console.log("\nCreate bodies (parsed with the backend schema)\n");
const pct = built(form({ maxDiscount: "500", minOrder: "1000.50" }));
check("percentage body accepted", accepted(createDiscountSchema, pct), true);
check("percentage → percentBps", pct?.percentBps, 1000);
check("cap → minor units", pct?.maxDiscountMinor, 50000);
check("minimum → minor units", pct?.minOrderMinor, 100050);
check("no markets → every market", pct?.markets, []);
check("empty description → null", pct?.description, null);
check("passes the backend's ruleProblem", ruleProblem({ ...pct!, startsAt: null, endsAt: null }), null);

const fixed = built(
  form({ type: "FIXED_AMOUNT", percent: "", markets: [{ marketId: IN, fixed: "200" }, { marketId: US, fixed: "3.50" }] })
);
check("fixed body accepted", accepted(createDiscountSchema, fixed), true);
check(
  "fixed → amount and currency per market",
  fixed?.markets,
  [
    { marketId: IN, fixedMinor: 20000, currency: "INR" },
    { marketId: US, fixedMinor: 350, currency: "USD" },
  ]
);
check("fixed → no percentBps", fixed?.percentBps, null);
check("fixed → passes ruleProblem", ruleProblem({ ...fixed!, startsAt: null, endsAt: null }), null);
check("fixed with no market refused", errs(form({ type: "FIXED_AMOUNT" })).markets, "A fixed discount needs at least one market with an amount.");
check(
  "fixed in a GBP market refused (backend takes INR / USD)",
  errs(form({ type: "FIXED_AMOUNT", markets: [{ marketId: GB, fixed: "2" }] }))[`market.${GB}`],
  "A fixed amount can only be set in INR or USD (this market is GBP)."
);
check(
  "fixed amount of zero refused",
  !!errs(form({ type: "FIXED_AMOUNT", markets: [{ marketId: IN, fixed: "0" }] }))[`market.${IN}`],
  true
);

const ship = built(form({ type: "FREE_SHIPPING", percent: "", maxDiscount: "999", markets: [{ marketId: GB, fixed: "" }] }));
check("free shipping body accepted", accepted(createDiscountSchema, ship), true);
check("free shipping drops the cap", ship?.maxDiscountMinor, null);
check("free shipping keeps a market limit, no amount", ship?.markets, [{ marketId: GB, fixedMinor: null, currency: null }]);

const scoped = built(
  form({
    scope: "PRODUCT",
    targets: [
      { kind: "PRODUCT", mode: "INCLUDE", targetRef: DROP },
      { kind: "CATEGORY", mode: "EXCLUDE", targetRef: " POSTER " },
    ],
  })
);
check("product-scoped body accepted", accepted(createDiscountSchema, scoped), true);
check("targets trimmed", scoped?.targets[1], { kind: "CATEGORY", mode: "EXCLUDE", targetRef: "POSTER" });
check("product scope with no target refused", errs(form({ scope: "PRODUCT" })).targets, "A product-scoped discount needs at least one target.");
check("a drop target that isn't an id refused", !!errs(form({ targets: [{ kind: "PRODUCT", mode: "INCLUDE", targetRef: "poster" }] }))["target.0"], true);
check("an empty target refused", !!errs(form({ targets: [{ kind: "ARTIST", mode: "INCLUDE", targetRef: "" }] }))["target.0"], true);

console.log("\nClient rules mirror the backend\n");
check("no percent refused", !!errs(form({ percent: "" })).percent, true);
check("campaign key with a space refused", !!errs(form({ campaignKey: "diwali 2026" })).campaignKey, true);
check("campaign key of one character refused", !!errs(form({ campaignKey: "d" })).campaignKey, true);
check("empty name refused", !!errs(form({ name: "  " })).name, true);
check("end before start refused", errs(form({ startsAt: "2026-12-10T00:00", endsAt: "2026-12-09T00:00" })).endsAt, "Must be after the start.");
check("end equal to start refused", !!errs(form({ startsAt: "2026-12-10T00:00", endsAt: "2026-12-10T00:00" })).endsAt, true);
check("priority 1001 refused", !!errs(form({ priority: "1001" })).priority, true);
check("priority -1000 accepted", built(form({ priority: "-1000" }))?.priority, -1000);
check("uses 0 refused", !!errs(form({ maxRedemptions: "0" })).maxRedemptions, true);
check("uses empty → null", built(form({ maxRedemptions: "" }))?.maxRedemptions, null);
check("new-user window 0 refused", !!errs(form({ newUserWindowDays: "0" })).newUserWindowDays, true);
const windowed = built(form({ startsAt: "2026-12-01T00:00", endsAt: "2026-12-31T23:59" }));
check("window body accepted", accepted(createDiscountSchema, windowed), true);
check("window passes ruleProblem", ruleProblem({ ...windowed!, startsAt: new Date(windowed!.startsAt!), endsAt: new Date(windowed!.endsAt!) }), null);

/* ---- Edit bodies ---------------------------------------------------- */

console.log("\nEdit bodies: only what changed\n");
const existing: Discount = {
  id: "d1",
  campaignKey: "diwali-2026",
  name: "Diwali",
  description: null,
  type: "PERCENTAGE",
  scope: "ORDER",
  percentBps: 1000,
  maxDiscountMinor: 50000,
  minOrderMinor: null,
  status: "DRAFT",
  startsAt: "2026-12-01T00:00:00.000Z",
  endsAt: null,
  firstOrderOnly: false,
  newUserOnly: false,
  newUserWindowDays: 30,
  combinable: false,
  isAutomatic: false,
  priority: 0,
  maxRedemptions: null,
  maxPerUser: 1,
  targets: [{ kind: "PRODUCT", mode: "INCLUDE", targetRef: DROP }],
  markets: [{ marketId: IN, fixedMinor: null, currency: null }],
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};
const upd = (over: Partial<DiscountForm>) => {
  const r = buildDiscountUpdate({ ...formFromDiscount(existing), ...over }, existing, MARKETS);
  return r.ok ? r.body : { errors: r.errors };
};
check("untouched form → nothing to send", upd({}), null);
check("percent 12.5 → only percentBps", upd({ percent: "12.5" }), { percentBps: 1250 });
check("status → only status", upd({ status: "ACTIVE" }), { status: "ACTIVE" });
check("cap cleared → null (removes it)", upd({ maxDiscount: "" }), { maxDiscountMinor: null });
check("campaign key is never sent", upd({ campaignKey: "other" }), null);
check("start cleared → null", upd({ startsAt: "" }), { startsAt: null });
check(
  "a target added → the whole list",
  upd({ targets: [...existing.targets, { kind: "CATEGORY", mode: "EXCLUDE", targetRef: "POSTER" }] }),
  { targets: [...existing.targets, { kind: "CATEGORY", mode: "EXCLUDE", targetRef: "POSTER" }] }
);
check("a market added → the whole list", upd({ markets: [{ marketId: IN, fixed: "" }, { marketId: US, fixed: "" }] }), {
  markets: [
    { marketId: IN, fixedMinor: null, currency: null },
    { marketId: US, fixedMinor: null, currency: null },
  ],
});
check("every market (none selected) → empty list", upd({ markets: [] }), { markets: [] });
const toFixed = upd({ type: "FIXED_AMOUNT", markets: [{ marketId: IN, fixed: "150" }] });
check("to fixed: type, no percent, no cap, markets with amount", toFixed, {
  type: "FIXED_AMOUNT",
  percentBps: null,
  maxDiscountMinor: null,
  markets: [{ marketId: IN, fixedMinor: 15000, currency: "INR" }],
});
check("edit bodies accepted by the backend", [upd({ percent: "12.5" }), toFixed, upd({ startsAt: "" })].every((b) => accepted(updateDiscountSchema, b)), true);
check("edit with a bad field → errors, nothing sent", "errors" in (upd({ percent: "0" }) ?? {}), true);
check("form from discount: percent shown with two decimals", formFromDiscount(existing).percent, "10.00");
check("form from discount: cap shown in major units", formFromDiscount(existing).maxDiscount, "500.00");

/* ---- Labels --------------------------------------------------------- */

console.log("\nLabels\n");
check("percent label", discountValueLabel(existing), "10.00 % off, up to 500.00");
check(
  "fixed label",
  discountValueLabel({ type: "FIXED_AMOUNT", percentBps: null, maxDiscountMinor: null, markets: fixed!.markets }),
  "INR 200.00 · USD 3.50 off"
);
check("free shipping label", discountValueLabel({ ...existing, type: "FREE_SHIPPING" }), "Free shipping");
const now = Date.parse("2026-12-07T00:00:00Z");
check("window upcoming", windowState({ startsAt: "2026-12-08T00:00:00Z", endsAt: null }, now), "upcoming");
check("window ended", windowState({ startsAt: null, endsAt: "2026-12-06T00:00:00Z" }, now), "ended");
check("window open", windowState({ startsAt: null, endsAt: null }, now), "open");

/* ---- Coupon codes --------------------------------------------------- */

console.log("\nCoupon codes\n");
const cc = (over: Partial<typeof EMPTY_COUPON_FORM>) => buildCouponCreate({ ...EMPTY_COUPON_FORM, ...over });
const one = cc({ code: " diwali10 " });
check("one code → upper-case, trimmed, private", one.ok && one.body, { code: "DIWALI10", isPublic: false });
check("one code accepted", one.ok && accepted(createCouponsSchema, one.body), true);
check("one code too short refused", cc({ code: "ab" }).ok, false);
check("one code with a space refused", cc({ code: "DI WALI" }).ok, false);
check("parse: lines, commas, repeats, case", parseCodeList("aaa1\nBBB2, aaa1;ccc3  ddd4"), { codes: ["AAA1", "BBB2", "CCC3", "DDD4"], invalid: [] });
check("parse: invalid ones reported", parseCodeList("ok123 x b@d").invalid, ["X", "B@D"]);
const list = cc({ mode: "list", list: "save10\nsave20\nsave10" });
check("list → codes, deduped", list.ok && list.body, { codes: ["SAVE10", "SAVE20"], isPublic: false });
check("list accepted", list.ok && accepted(createCouponsSchema, list.body), true);
check("list with a bad code refused", cc({ mode: "list", list: "good1\nno" }).ok, false);
check("empty list refused", cc({ mode: "list", list: " \n " }).ok, false);
check(
  "list over 1000 refused",
  cc({ mode: "list", list: Array.from({ length: 1001 }, (_, i) => `CODE${i}`).join("\n") }).ok,
  false
);
const gen = cc({ mode: "generate", count: "250", prefix: "diwali", length: "8" });
check("generate → count, prefix upper-case, length", gen.ok && gen.body, { generate: { count: 250, prefix: "DIWALI", length: 8 }, isPublic: false });
check("generate accepted", gen.ok && accepted(createCouponsSchema, gen.body), true);
check("generate 1001 refused", cc({ mode: "generate", count: "1001" }).ok, false);
check("generate length 5 refused", cc({ mode: "generate", length: "5" }).ok, false);
check("generate prefix with a space refused", cc({ mode: "generate", prefix: "A B" }).ok, false);
const limited = cc({ code: "VIP1", maxRedemptions: "100", maxPerUser: "1", assignedUserId: USER, expiresAt: "2026-12-31T23:59" });
check("limits sent when filled in", limited.ok && Object.keys(limited.body).sort(), ["assignedUserId", "code", "expiresAt", "isPublic", "maxPerUser", "maxRedemptions"]);
check("limits accepted", limited.ok && accepted(createCouponsSchema, limited.body), true);
check("a user that isn't an id refused", cc({ code: "VIP1", assignedUserId: "bob" }).ok, false);

console.log("\nShow in the app (isPublic)\n");
check("off by default", EMPTY_COUPON_FORM.isPublic, false);
const pubOn = (over: Partial<typeof EMPTY_COUPON_FORM>) => {
  const r = cc(over);
  return r.ok ? r.body.isPublic : "invalid";
};
check("default sends isPublic false", pubOn({ code: "OPEN1" }), false);
check("switched on sends true", pubOn({ code: "OPEN1", isPublic: true }), true);
check("switched on, list mode → true", pubOn({ mode: "list", list: "aaa1 bbb2", isPublic: true }), true);
check("switched on, generate mode → true", pubOn({ mode: "generate", isPublic: true }), true);
check("assigned user forces it off", pubOn({ code: "VIP1", isPublic: true, assignedUserId: USER }), false);
check("a public body is accepted", accepted(createCouponsSchema, { code: "OPEN1", isPublic: true }), true);
check("visibility: public", couponVisibility({ isPublic: true, assignedUserId: null }), "public");
check("visibility: assigned wins over public", couponVisibility({ isPublic: true, assignedUserId: USER }), "assigned");
check("visibility: assigned", couponVisibility({ isPublic: false, assignedUserId: USER }), "assigned");
check("visibility: private", couponVisibility({ isPublic: false, assignedUserId: null }), "private");

console.log("\nEditing a code\n");
const coupon = { maxRedemptions: 10, maxPerUser: null, assignedUserId: USER, isPublic: false, expiresAt: "2026-12-31T18:29:00.000Z" };
const cu = (over: Partial<ReturnType<typeof couponEditForm>>) => {
  const r = buildCouponUpdate({ ...couponEditForm(coupon), ...over }, coupon);
  return r.ok ? r.body : "invalid";
};
check("untouched → nothing to send", cu({}), null);
check("emptied user → null clears the assignment", cu({ assignedUserId: "" }), { assignedUserId: null });
check("emptied expiry → null clears it", cu({ expiresAt: "" }), { expiresAt: null });
check("limit changed → only that", cu({ maxRedemptions: "20" }), { maxRedemptions: 20 });
check("limit emptied → null", cu({ maxRedemptions: "" }), { maxRedemptions: null });
check("edit bodies accepted", [cu({ assignedUserId: "" }), cu({ expiresAt: "" }), cu({ maxRedemptions: "20" })].every((b) => accepted(updateCouponSchema, b)), true);
check("edit form prefilled with isPublic", [couponEditForm(coupon).isPublic, couponEditForm({ ...coupon, isPublic: true }).isPublic], [false, true]);
const openCoupon = { ...coupon, assignedUserId: null, isPublic: false };
const cuOpen = (over: Partial<ReturnType<typeof couponEditForm>>) => {
  const r = buildCouponUpdate({ ...couponEditForm(openCoupon), ...over }, openCoupon);
  return r.ok ? r.body : "invalid";
};
check("untouched unassigned code → nothing to send", cuOpen({}), null);
check("switched on → only isPublic true", cuOpen({ isPublic: true }), { isPublic: true });
check("switched off again → only isPublic false", (() => { const r = buildCouponUpdate({ ...couponEditForm({ ...openCoupon, isPublic: true }), isPublic: false }, { ...openCoupon, isPublic: true }); return r.ok ? r.body : "invalid"; })(), { isPublic: false });
check("assigning a public code sends the user and isPublic false", (() => { const pub = { ...openCoupon, isPublic: true }; const r = buildCouponUpdate({ ...couponEditForm(pub), assignedUserId: USER }, pub); return r.ok ? r.body : "invalid"; })(), { assignedUserId: USER, isPublic: false });
check("assigned: switch on is not sent", cu({ isPublic: true }), null);
check("isPublic edit bodies accepted", [cuOpen({ isPublic: true }), cu({ assignedUserId: "" })].every((b) => accepted(updateCouponSchema, b)), true);
check("enable / disable body accepted", accepted(updateCouponSchema, { isActive: false }), true);

console.log("\nCSV\n");
check("csv: header then one code per line", codesCsv(["AAA1", "BBB2"]), "code\r\nAAA1\r\nBBB2\r\n");

/* ---- Errors --------------------------------------------------------- */

console.log("\nErrors, by code\n");
const rule = discountFailure(new ApiError(400, "DISCOUNT_INVALID_RULE", "A percentage discount needs percentBps.", null));
check("invalid rule: server message kept", rule.message, "A percentage discount needs percentBps.");
check("invalid rule: code kept", rule.code, "DISCOUNT_INVALID_RULE");
check("invalid rule: placed on the percent field", rule.fields, { percent: "A percentage discount needs percentBps." });
check(
  "invalid rule (fixed) → markets",
  Object.keys(discountFailure(new ApiError(400, "DISCOUNT_INVALID_RULE", "Every market of a fixed discount needs fixedMinor and currency.", null)).fields),
  ["markets"]
);
check(
  "invalid rule (dates) → endsAt",
  Object.keys(discountFailure(new ApiError(400, "DISCOUNT_INVALID_RULE", "endsAt must be after startsAt.", null)).fields),
  ["endsAt"]
);
const archivedEdit = discountFailure(new ApiError(400, "DISCOUNT_INVALID_RULE", "An archived discount cannot be edited.", null));
check("invalid rule with no field → banner only", archivedEdit.fields, {});
const keyTaken = discountFailure(new ApiError(409, "DISCOUNT_CAMPAIGN_KEY_TAKEN", "That campaign key is already used.", null));
check("409 campaign key → on the campaign key field", keyTaken.fields, { campaignKey: "That campaign key is already used." });
const taken = discountFailure(new ApiError(409, "COUPON_CODE_TAKEN", "Some codes already exist.", { codes: ["SAVE10", "SAVE20"] }));
check("409 code taken → the clashing codes", taken.takenCodes, ["SAVE10", "SAVE20"]);
check("409 code taken → server message", taken.message, "Some codes already exist.");
const v = discountFailure(
  new ApiError(422, "VALIDATION_ERROR", "Request validation failed", [
    { path: ["percentBps"], message: "Too big" },
    { path: ["targets", 0, "targetRef"], message: "Required" },
    { path: ["minOrderMinor"], message: "Expected number" },
  ])
);
check("422 paths → form fields", v.fields, { percent: "Too big", "target.0": "Required", minOrder: "Expected number" });
check("not an ApiError", discountFailure(new Error("boom")).code, "UNKNOWN");
check("404 keeps its code", discountFailure(new ApiError(404, "DISCOUNT_NOT_FOUND", "Discount not found.", null)).code, "DISCOUNT_NOT_FOUND");

console.log(failures ? `\n${failures} check(s) FAILED.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
