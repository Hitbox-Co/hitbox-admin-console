/**
 * Discounts and coupons: the pure half of the admin screens
 * (hitbox-backend docs/orders/discounts-design.md §8).
 *
 * No React and no fetch here, so `scripts/verify-discounts.ts` can run every
 * rule. Money is integer minor units (paise / cents) on the wire and is only
 * ever converted through strings, never a float: "12.34" ⇄ 1234.
 * Percentages are basis points on the wire: "12.50" % ⇄ 1250.
 */

import { ApiError } from "@/lib/api/client";
import { formatAmount } from "@/lib/shipping";
import type {
  CreateCouponsInput,
  Discount,
  DiscountCurrency,
  DiscountInput,
  DiscountMarket,
  DiscountScope,
  DiscountStatus,
  DiscountTarget,
  DiscountTargetKind,
  DiscountTargetMode,
  DiscountType,
  RedemptionStatus,
  UpdateCouponInput,
} from "@/lib/types";

export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;
type Built<B> = { ok: true; body: B } | { ok: false; errors: FieldErrors };

/* ------------------------------------------------------------------ */
/* Limits — copied from the backend's dto/discounts.dto.ts             */
/* ------------------------------------------------------------------ */

export const MAX_MINOR = 2_000_000_000;
export const MAX_BULK_CODES = 1000;
export const CAMPAIGN_KEY_RE = /^[A-Za-z0-9_-]+$/;
export const CODE_RE = /^[A-Za-z0-9_-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The currencies the backend accepts on a fixed discount's market row. */
export const FIXED_CURRENCIES: DiscountCurrency[] = ["INR", "USD"];

export const isUuid = (v: string) => UUID_RE.test(v.trim());

/* ------------------------------------------------------------------ */
/* Money (minor units) and percent (basis points)                      */
/* ------------------------------------------------------------------ */

const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

/**
 * "12.3" → 1230, "0" → 0, "1,250.50" → 125050. Null when it isn't a plain
 * amount with at most two decimals, or is above the backend's ceiling. Both
 * supported currencies (INR, USD) have two minor digits.
 */
export function toMinor(text: string): number | null {
  const v = text.trim().replace(/,/g, "");
  if (!AMOUNT_RE.test(v)) return null;
  const [int, dec = ""] = v.split(".");
  const minor = Number(int) * 100 + Number(dec.padEnd(2, "0"));
  return minor <= MAX_MINOR ? minor : null;
}

/** 125050 → "1250.50". Built from the digits, so nothing is lost to a float. */
export function minorToAmount(minor: number): string {
  const digits = String(Math.trunc(Math.abs(minor))).padStart(3, "0");
  return `${minor < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** 125050, "INR" → "INR 1,250.50"; no currency → "1,250.50". */
export function formatMinor(minor: number, currency?: string | null): string {
  return formatAmount(minorToAmount(minor), currency ?? "");
}

/** "12.5" → 1250. Null outside 0.01 – 100 % or with more than two decimals. */
export function percentToBps(text: string): number | null {
  const v = text.trim().replace(/\s*%$/, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return null;
  const [int, dec = ""] = v.split(".");
  const bps = Number(int) * 100 + Number(dec.padEnd(2, "0"));
  return bps >= 1 && bps <= 10_000 ? bps : null;
}

/** 1250 → "12.50". */
export function bpsToPercent(bps: number): string {
  return minorToAmount(bps);
}

/* ------------------------------------------------------------------ */
/* Dates: <input type="datetime-local"> ⇄ ISO                          */
/* ------------------------------------------------------------------ */

/** ISO → "2026-12-07T09:30" in the operator's own time zone; "" for none. */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "2026-12-07T09:30" (local) → ISO; "" → null; garbage → undefined. */
export function localInputToIso(value: string): string | null | undefined {
  if (!value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** "" → null; "12" → 12; otherwise undefined (invalid). */
function parseOptionalInt(text: string, min: number, max: number): number | null | undefined {
  const v = text.trim();
  if (!v) return null;
  if (!/^-?\d+$/.test(v)) return undefined;
  const n = Number(v);
  return n >= min && n <= max ? n : undefined;
}

/* ------------------------------------------------------------------ */
/* Labels                                                              */
/* ------------------------------------------------------------------ */

export const STATUS_HELP: Record<DiscountStatus, string> = {
  DRAFT: "Not live: no code works yet.",
  ACTIVE: "Live inside its window.",
  PAUSED: "Switched off for now; codes stop working until it is active again.",
  ARCHIVED: "Retired for good. Read-only; every code has stopped working.",
};

export const REDEMPTION_HELP: Record<RedemptionStatus, string> = {
  RESERVED: "Held while the buyer pays",
  REDEEMED: "Paid: the use is spent",
  RELEASED: "Given back: the order failed, was cancelled or expired",
};

export const TARGET_KIND_LABEL: Record<DiscountTargetKind, string> = {
  PRODUCT: "Drop",
  COLLECTION: "Collection",
  ARTIST: "Artist",
  CATEGORY: "Category",
};

/** "12.50 % off, up to 500.00", "INR 200.00 · USD 3.00 off", "Free shipping". */
export function discountValueLabel(
  d: Pick<Discount, "type" | "percentBps" | "maxDiscountMinor" | "markets">
): string {
  if (d.type === "FREE_SHIPPING") return "Free shipping";
  if (d.type === "PERCENTAGE") {
    const pct = d.percentBps == null ? "?" : bpsToPercent(d.percentBps);
    return `${pct} % off${d.maxDiscountMinor != null ? `, up to ${formatMinor(d.maxDiscountMinor)}` : ""}`;
  }
  const amounts = d.markets
    .filter((m) => m.fixedMinor != null)
    .map((m) => formatMinor(m.fixedMinor!, m.currency));
  return amounts.length ? `${amounts.join(" · ")} off` : "Fixed amount (no market set)";
}

/** Inside its window right now, given its own dates. Status is separate. */
export function windowState(d: Pick<Discount, "startsAt" | "endsAt">, now = Date.now()): "upcoming" | "open" | "ended" {
  if (d.startsAt && new Date(d.startsAt).getTime() > now) return "upcoming";
  if (d.endsAt && new Date(d.endsAt).getTime() <= now) return "ended";
  return "open";
}

/* ------------------------------------------------------------------ */
/* The discount form                                                   */
/* ------------------------------------------------------------------ */

export interface TargetRow {
  kind: DiscountTargetKind;
  mode: DiscountTargetMode;
  targetRef: string;
}

export interface MarketRow {
  marketId: string;
  /** Fixed discounts: the amount off as typed, in major units ("200.00"). */
  fixed: string;
}

export interface DiscountForm {
  campaignKey: string;
  name: string;
  description: string;
  type: DiscountType;
  scope: DiscountScope;
  /** Percent as typed: "12.50". */
  percent: string;
  /** Major units as typed, "" = no cap / no minimum. */
  maxDiscount: string;
  minOrder: string;
  status: Exclude<DiscountStatus, "ARCHIVED">;
  /** datetime-local values, "" = open-ended. */
  startsAt: string;
  endsAt: string;
  firstOrderOnly: boolean;
  newUserOnly: boolean;
  newUserWindowDays: string;
  combinable: boolean;
  isAutomatic: boolean;
  priority: string;
  maxRedemptions: string;
  maxPerUser: string;
  targets: TargetRow[];
  /** None selected: every market. */
  markets: MarketRow[];
}

export const EMPTY_DISCOUNT_FORM: DiscountForm = {
  campaignKey: "",
  name: "",
  description: "",
  type: "PERCENTAGE",
  scope: "ORDER",
  percent: "",
  maxDiscount: "",
  minOrder: "",
  status: "DRAFT",
  startsAt: "",
  endsAt: "",
  firstOrderOnly: false,
  newUserOnly: false,
  newUserWindowDays: "30",
  combinable: false,
  isAutomatic: false,
  priority: "0",
  maxRedemptions: "",
  maxPerUser: "",
  targets: [],
  markets: [],
};

export function formFromDiscount(d: Discount): DiscountForm {
  return {
    campaignKey: d.campaignKey,
    name: d.name,
    description: d.description ?? "",
    type: d.type,
    scope: d.scope,
    percent: d.percentBps == null ? "" : bpsToPercent(d.percentBps),
    maxDiscount: d.maxDiscountMinor == null ? "" : minorToAmount(d.maxDiscountMinor),
    minOrder: d.minOrderMinor == null ? "" : minorToAmount(d.minOrderMinor),
    // An archived discount is never edited; the form shows it read-only.
    status: d.status === "ARCHIVED" ? "PAUSED" : d.status,
    startsAt: isoToLocalInput(d.startsAt),
    endsAt: isoToLocalInput(d.endsAt),
    firstOrderOnly: d.firstOrderOnly,
    newUserOnly: d.newUserOnly,
    newUserWindowDays: String(d.newUserWindowDays),
    combinable: d.combinable,
    isAutomatic: d.isAutomatic,
    priority: String(d.priority),
    maxRedemptions: d.maxRedemptions == null ? "" : String(d.maxRedemptions),
    maxPerUser: d.maxPerUser == null ? "" : String(d.maxPerUser),
    targets: d.targets.map((t) => ({ ...t })),
    markets: d.markets.map((m) => ({
      marketId: m.marketId,
      fixed: m.fixedMinor == null ? "" : minorToAmount(m.fixedMinor),
    })),
  };
}

/** What the form needs to know about a market: its currency decides a fixed amount's. */
export interface MarketInfo {
  id: string;
  currency: string;
  label: string;
}

/**
 * The full body the form describes, or field errors. Mirrors the backend's
 * zod schema and `ruleProblem`, so most mistakes are caught before a request;
 * the server stays the judge and its message is always shown too.
 */
export function buildDiscountBody(form: DiscountForm, markets: MarketInfo[]): Built<Required<Omit<DiscountInput, "campaignKey">> & { campaignKey: string }> {
  const e: FieldErrors = {};

  const campaignKey = form.campaignKey.trim();
  if (campaignKey.length < 2 || campaignKey.length > 64) e.campaignKey = "2 to 64 characters.";
  else if (!CAMPAIGN_KEY_RE.test(campaignKey)) e.campaignKey = "Letters, digits, - and _ only.";

  const name = form.name.trim();
  if (!name) e.name = "Give the discount a name.";
  else if (name.length > 200) e.name = "200 characters at most.";

  const description = form.description.trim();
  if (description.length > 2000) e.description = "2000 characters at most.";

  let percentBps: number | null = null;
  if (form.type === "PERCENTAGE") {
    percentBps = percentToBps(form.percent);
    if (percentBps == null) e.percent = "A percentage from 0.01 to 100, at most two decimals.";
  }

  const money = (key: "maxDiscount" | "minOrder") => {
    if (!form[key].trim()) return null;
    const m = toMinor(form[key]);
    if (m == null) e[key] = "An amount with at most two decimals.";
    return m;
  };
  // A cap only means something for a percentage; a fixed amount is its own cap.
  const maxDiscountMinor = form.type === "PERCENTAGE" ? money("maxDiscount") : null;
  const minOrderMinor = money("minOrder");

  const startsAt = localInputToIso(form.startsAt);
  const endsAt = localInputToIso(form.endsAt);
  if (startsAt === undefined) e.startsAt = "Not a valid date and time.";
  if (endsAt === undefined) e.endsAt = "Not a valid date and time.";
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) e.endsAt = "Must be after the start.";

  const newUserWindowDays = parseOptionalInt(form.newUserWindowDays, 1, 3650);
  if (newUserWindowDays == null) e.newUserWindowDays = "Whole days, 1 to 3650.";
  const priority = parseOptionalInt(form.priority || "0", -1000, 1000);
  if (priority == null) e.priority = "A whole number from -1000 to 1000.";
  const maxRedemptions = parseOptionalInt(form.maxRedemptions, 1, Number.MAX_SAFE_INTEGER);
  if (maxRedemptions === undefined) e.maxRedemptions = "Empty for no limit, or a whole number of 1 or more.";
  const maxPerUser = parseOptionalInt(form.maxPerUser, 1, Number.MAX_SAFE_INTEGER);
  if (maxPerUser === undefined) e.maxPerUser = "Empty for no limit, or a whole number of 1 or more.";

  const targets: DiscountTarget[] = [];
  form.targets.forEach((t, i) => {
    const ref = t.targetRef.trim();
    if (!ref) e[`target.${i}`] = `Pick a ${TARGET_KIND_LABEL[t.kind].toLowerCase()}.`;
    else if (ref.length > 200) e[`target.${i}`] = "200 characters at most.";
    else if (t.kind !== "CATEGORY" && !isUuid(ref)) e[`target.${i}`] = "Not an id. Pick one from the list.";
    targets.push({ kind: t.kind, mode: t.mode, targetRef: ref });
  });
  if (targets.length > 200) e.targets = "200 targets at most.";
  if (form.scope === "PRODUCT" && targets.length === 0) e.targets = "A product-scoped discount needs at least one target.";

  const byId = new Map(markets.map((m) => [m.id, m]));
  const rows: DiscountMarket[] = [];
  for (const row of form.markets) {
    const market = byId.get(row.marketId);
    if (form.type !== "FIXED_AMOUNT") {
      rows.push({ marketId: row.marketId, fixedMinor: null, currency: null });
      continue;
    }
    const currency = market?.currency as DiscountCurrency | undefined;
    if (!currency || !FIXED_CURRENCIES.includes(currency)) {
      e[`market.${row.marketId}`] = `A fixed amount can only be set in ${FIXED_CURRENCIES.join(" or ")}${market ? ` (this market is ${market.currency})` : ""}.`;
      continue;
    }
    const fixedMinor = toMinor(row.fixed);
    if (fixedMinor == null || fixedMinor === 0) {
      e[`market.${row.marketId}`] = `The amount off in ${currency}, above zero, at most two decimals.`;
      continue;
    }
    rows.push({ marketId: row.marketId, fixedMinor, currency });
  }
  if (form.markets.length > 50) e.markets = "50 markets at most.";
  if (form.type === "FIXED_AMOUNT" && form.markets.length === 0) {
    e.markets = "A fixed discount needs at least one market with an amount.";
  }

  if (Object.keys(e).length) return { ok: false, errors: e };
  return {
    ok: true,
    body: {
      campaignKey,
      name,
      description: description || null,
      type: form.type,
      scope: form.scope,
      percentBps,
      maxDiscountMinor,
      minOrderMinor,
      status: form.status,
      startsAt: startsAt ?? null,
      endsAt: endsAt ?? null,
      firstOrderOnly: form.firstOrderOnly,
      newUserOnly: form.newUserOnly,
      newUserWindowDays: newUserWindowDays!,
      combinable: form.combinable,
      isAutomatic: form.isAutomatic,
      priority: priority!,
      maxRedemptions: maxRedemptions ?? null,
      maxPerUser: maxPerUser ?? null,
      targets,
      markets: rows,
    },
  };
}

const sameInstant = (a: string | null, b: string | null) =>
  a === b || (!!a && !!b && new Date(a).getTime() === new Date(b).getTime());

const targetsKey = (ts: DiscountTarget[]) => JSON.stringify(ts.map((t) => [t.kind, t.mode, t.targetRef]));
const marketsKey = (ms: DiscountMarket[]) =>
  JSON.stringify([...ms].map((m) => [m.marketId, m.fixedMinor ?? null, m.currency ?? null]).sort());

/**
 * PATCH body: only what changed. `campaignKey` is never sent (fixed at
 * create). `targets` and `markets` replace the whole list, so they are sent
 * whole, and only when they differ. `body: null` means nothing to save.
 */
export function buildDiscountUpdate(form: DiscountForm, existing: Discount, markets: MarketInfo[]): Built<DiscountInput | null> {
  const built = buildDiscountBody({ ...form, campaignKey: existing.campaignKey }, markets);
  if (!built.ok) return built;
  const b = built.body;
  const out: DiscountInput = {};
  const scalar = [
    "name", "description", "type", "scope", "percentBps", "maxDiscountMinor", "minOrderMinor", "status",
    "firstOrderOnly", "newUserOnly", "newUserWindowDays", "combinable", "isAutomatic", "priority",
    "maxRedemptions", "maxPerUser",
  ] as const;
  for (const k of scalar) {
    if (b[k] !== existing[k]) (out as Record<string, unknown>)[k] = b[k];
  }
  if (!sameInstant(b.startsAt, existing.startsAt)) out.startsAt = b.startsAt;
  if (!sameInstant(b.endsAt, existing.endsAt)) out.endsAt = b.endsAt;
  if (targetsKey(b.targets) !== targetsKey(existing.targets)) out.targets = b.targets;
  if (marketsKey(b.markets) !== marketsKey(existing.markets)) out.markets = b.markets;
  return { ok: true, body: Object.keys(out).length ? out : null };
}

/* ------------------------------------------------------------------ */
/* Coupon codes                                                        */
/* ------------------------------------------------------------------ */

export type CodeMode = "single" | "list" | "generate";

export interface CouponCreateForm {
  mode: CodeMode;
  code: string;
  /** Pasted: one per line, or separated by commas, semicolons or spaces. */
  list: string;
  count: string;
  prefix: string;
  length: string;
  maxRedemptions: string;
  maxPerUser: string;
  assignedUserId: string;
  /** Show the code in the app's coupon list. Always off by default. */
  isPublic: boolean;
  /** datetime-local, "" = never. */
  expiresAt: string;
}

export const EMPTY_COUPON_FORM: CouponCreateForm = {
  mode: "single",
  code: "",
  list: "",
  count: "50",
  prefix: "",
  length: "10",
  maxRedemptions: "",
  maxPerUser: "",
  assignedUserId: "",
  isPublic: false,
  expiresAt: "",
};

const codeProblem = (c: string) =>
  c.length < 3 || c.length > 40 ? "3 to 40 characters" : !CODE_RE.test(c) ? "letters, digits, - and _ only" : null;

/** Splits a pasted list, upper-cases (codes are stored upper-case) and drops repeats, keeping order. */
export function parseCodeList(text: string): { codes: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const codes: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const c = raw.trim().toUpperCase();
    if (!c || seen.has(c)) continue;
    seen.add(c);
    if (codeProblem(c)) invalid.push(c);
    else codes.push(c);
  }
  return { codes, invalid };
}

/**
 * Whether a code is sent as public. An assigned code is only ever shown to its
 * user, so a public flag on it means nothing: it is forced off.
 */
export function effectivePublic(form: { isPublic: boolean; assignedUserId: string }): boolean {
  return form.isPublic && !form.assignedUserId.trim();
}

/** The "Visibility" column: an assigned code wins over the public flag. */
export type CouponVisibility = "public" | "assigned" | "private";
export function couponVisibility(c: { isPublic: boolean; assignedUserId: string | null }): CouponVisibility {
  return c.assignedUserId ? "assigned" : c.isPublic ? "public" : "private";
}

function couponLimits(form: Pick<CouponCreateForm, "maxRedemptions" | "maxPerUser" | "assignedUserId" | "expiresAt">, e: FieldErrors) {
  const maxRedemptions = parseOptionalInt(form.maxRedemptions, 1, Number.MAX_SAFE_INTEGER);
  if (maxRedemptions === undefined) e.maxRedemptions = "Empty for no limit, or 1 or more.";
  const maxPerUser = parseOptionalInt(form.maxPerUser, 1, Number.MAX_SAFE_INTEGER);
  if (maxPerUser === undefined) e.maxPerUser = "Empty for no limit, or 1 or more.";
  const user = form.assignedUserId.trim();
  if (user && !isUuid(user)) e.assignedUserId = "A user id (uuid), or empty for anyone.";
  const expiresAt = localInputToIso(form.expiresAt);
  if (expiresAt === undefined) e.expiresAt = "Not a valid date and time.";
  return { maxRedemptions: maxRedemptions ?? null, maxPerUser: maxPerUser ?? null, assignedUserId: user || null, expiresAt: expiresAt ?? null };
}

/** Exactly one of code / codes / generate, plus the limits that were filled in. */
export function buildCouponCreate(form: CouponCreateForm): Built<CreateCouponsInput> {
  const e: FieldErrors = {};
  const body: CreateCouponsInput = {};
  if (form.mode === "single") {
    const c = form.code.trim().toUpperCase();
    const p = c ? codeProblem(c) : "Type a code";
    if (p) e.code = p.charAt(0).toUpperCase() + p.slice(1) + ".";
    body.code = c;
  } else if (form.mode === "list") {
    const { codes, invalid } = parseCodeList(form.list);
    if (invalid.length) e.list = `Not valid (3 to 40 letters, digits, - or _): ${invalid.slice(0, 5).join(", ")}${invalid.length > 5 ? ` and ${invalid.length - 5} more` : ""}.`;
    else if (!codes.length) e.list = "Paste at least one code.";
    else if (codes.length > MAX_BULK_CODES) e.list = `${codes.length} codes; ${MAX_BULK_CODES} at most per request.`;
    body.codes = codes;
  } else {
    const count = parseOptionalInt(form.count, 1, MAX_BULK_CODES);
    if (count == null) e.count = `1 to ${MAX_BULK_CODES}.`;
    const length = parseOptionalInt(form.length, 6, 24);
    if (length == null) e.length = "6 to 24 characters.";
    const prefix = form.prefix.trim().toUpperCase();
    if (prefix.length > 16 || !/^[A-Za-z0-9_-]*$/.test(prefix)) e.prefix = "Up to 16 letters, digits, - or _.";
    body.generate = { count: count ?? 0, prefix, length: length ?? 0 };
  }
  const limits = couponLimits(form, e);
  if (Object.keys(e).length) return { ok: false, errors: e };
  // Only the limits that were filled in; null would mean the same as absent.
  for (const [k, v] of Object.entries(limits)) if (v !== null) (body as Record<string, unknown>)[k] = v;
  // Always explicit, and never true for an assigned code.
  body.isPublic = effectivePublic(form);
  return { ok: true, body };
}

export interface CouponEditForm {
  maxRedemptions: string;
  maxPerUser: string;
  assignedUserId: string;
  isPublic: boolean;
  expiresAt: string;
}

export function couponEditForm(c: {
  maxRedemptions: number | null;
  maxPerUser: number | null;
  assignedUserId: string | null;
  isPublic: boolean;
  expiresAt: string | null;
}): CouponEditForm {
  return {
    maxRedemptions: c.maxRedemptions == null ? "" : String(c.maxRedemptions),
    maxPerUser: c.maxPerUser == null ? "" : String(c.maxPerUser),
    assignedUserId: c.assignedUserId ?? "",
    isPublic: c.isPublic,
    expiresAt: isoToLocalInput(c.expiresAt),
  };
}

/** PATCH body for a code: changed limits only; an emptied field is sent as null, which clears it. */
export function buildCouponUpdate(
  form: CouponEditForm,
  existing: { maxRedemptions: number | null; maxPerUser: number | null; assignedUserId: string | null; isPublic: boolean; expiresAt: string | null }
): Built<UpdateCouponInput | null> {
  const e: FieldErrors = {};
  const next = couponLimits(form, e);
  if (Object.keys(e).length) return { ok: false, errors: e };
  const out: UpdateCouponInput = {};
  if (next.maxRedemptions !== existing.maxRedemptions) out.maxRedemptions = next.maxRedemptions;
  if (next.maxPerUser !== existing.maxPerUser) out.maxPerUser = next.maxPerUser;
  if (next.assignedUserId !== existing.assignedUserId) out.assignedUserId = next.assignedUserId;
  const isPublic = effectivePublic(form);
  if (isPublic !== existing.isPublic) out.isPublic = isPublic;
  if (!sameInstant(next.expiresAt, existing.expiresAt)) out.expiresAt = next.expiresAt;
  return { ok: true, body: Object.keys(out).length ? out : null };
}

/** One column, header "code". Codes are [A-Z0-9_-] only, so nothing needs quoting. */
export function codesCsv(codes: string[]): string {
  return ["code", ...codes].join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------ */
/* Failures                                                            */
/* ------------------------------------------------------------------ */

export interface DiscountFailure {
  /** The server's own message (shown as is), or the friendly fallback. */
  message: string;
  /** error.code, always shown next to the message. */
  code: string;
  /** Field errors, keyed like the form's (percent, maxDiscount, target.0 …). */
  fields: FieldErrors;
  /** COUPON_CODE_TAKEN: the clashing codes the server named (up to 20). */
  takenCodes: string[];
}

/** Backend body paths → the form's field keys. */
function formKey(path: string): string {
  const [head, i, leaf] = path.split(".");
  if (head === "percentBps") return "percent";
  if (head === "maxDiscountMinor") return "maxDiscount";
  if (head === "minOrderMinor") return "minOrder";
  if (head === "targets") return i !== undefined ? `target.${i}` : "targets";
  if (head === "markets") return "markets";
  if (head === "generate") return leaf ?? i ?? "count";
  return head;
}

/** DISCOUNT_INVALID_RULE names its rule in the message: put it on the field it is about. */
function ruleField(message: string): string | null {
  const m = message.toLowerCase();
  if (m.includes("percentbps") || m.includes("percentage")) return "percent";
  if (m.includes("fixed")) return "markets";
  if (m.includes("endsat") || m.includes("startsat")) return "endsAt";
  if (m.includes("target")) return "targets";
  return null;
}

/** Codes never matched on message text, except to place a rule's message next to its field. */
export function discountFailure(err: unknown): DiscountFailure {
  if (!(err instanceof ApiError)) {
    return { message: err instanceof Error ? err.message : "Something went wrong.", code: "UNKNOWN", fields: {}, takenCodes: [] };
  }
  const message = err.message || err.friendly;
  const fields: FieldErrors = {};
  let takenCodes: string[] = [];
  switch (err.code) {
    case "VALIDATION_ERROR":
      for (const [path, msg] of Object.entries(err.fieldErrors)) fields[formKey(path)] ??= msg;
      break;
    case "DISCOUNT_CAMPAIGN_KEY_TAKEN":
      fields.campaignKey = message;
      break;
    case "DISCOUNT_INVALID_RULE": {
      const f = ruleField(message);
      if (f) fields[f] = message;
      break;
    }
    case "COUPON_CODE_TAKEN": {
      const d = err.details as { codes?: unknown } | null;
      takenCodes = Array.isArray(d?.codes) ? d.codes.filter((c): c is string => typeof c === "string") : [];
      break;
    }
  }
  return { message, code: err.code, fields, takenCodes };
}
