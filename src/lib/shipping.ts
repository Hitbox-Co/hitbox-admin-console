/**
 * Shipping setup (hitbox-backend docs/orders/shipping-rates.md): pure helpers
 * for the warehouses and shipping-rates screens. No React, so
 * scripts/verify-shipping.ts can test them.
 *
 * Money is never turned into a float here: amounts stay 2-decimal strings
 * from the form to the request body and from the response to the screen.
 */

import { ApiError } from "@/lib/api/client";
import { countryLabel } from "@/lib/countries";
import type {
  AdminMarket,
  CreateShippingRateInput,
  CreateWarehouseInput,
  ShippingRate,
  UpdateShippingRateInput,
  UpdateWarehouseInput,
  Warehouse,
} from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Money as strings                                                    */
/* ------------------------------------------------------------------ */

/** What the server accepts: up to 10 digits, at most 2 decimals. */
const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/;

/**
 * "60" → "60.00", "060.5" → "60.50". Null when the server would refuse it.
 * String work only — no parseFloat, so no rounding.
 */
export function normalizeAmount(raw: string): string | null {
  const v = raw.trim();
  if (!AMOUNT_RE.test(v)) return null;
  const [int, dec = ""] = v.split(".");
  return `${int.replace(/^0+(?=\d)/, "")}.${dec.padEnd(2, "0")}`;
}

/** "0", "0.00", "000.0" — free shipping for that target. */
export function isFreeAmount(amount: string): boolean {
  return /^0+(\.0+)?$/.test(amount.trim());
}

/**
 * "1250.5", "INR" → "INR 1,250.50". Grouping is done on the digits, so a
 * large amount never loses its paise/cents the way a float format can.
 */
export function formatAmount(amount: string, currency: string): string {
  const n = normalizeAmount(amount);
  if (!n) return currency ? `${currency} ${amount}` : amount;
  const [int, dec] = n.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency ? `${currency} ` : ""}${grouped}.${dec}`;
}

/* ------------------------------------------------------------------ */
/* Rate targets                                                        */
/* ------------------------------------------------------------------ */

export type RateTarget =
  | { kind: "drop"; productId: string }
  | { kind: "category"; category: string }
  | { kind: "market" };

export function rateTarget(r: Pick<ShippingRate, "productId" | "category">): RateTarget {
  if (r.productId) return { kind: "drop", productId: r.productId };
  if (r.category) return { kind: "category", category: r.category };
  return { kind: "market" };
}

/** Most specific first, as the server picks: drop, category, market-wide. */
export const TARGET_RANK = { drop: 1, category: 2, market: 3 } as const;

/**
 * The server's order within one market: most specific target, then a rate
 * tied to a warehouse before one for any warehouse, then higher priority.
 */
export function compareRates(a: ShippingRate, b: ShippingRate): number {
  return (
    TARGET_RANK[rateTarget(a).kind] - TARGET_RANK[rateTarget(b).kind] ||
    Number(b.warehouseId !== null) - Number(a.warehouseId !== null) ||
    b.priority - a.priority ||
    a.id.localeCompare(b.id)
  );
}

/* ------------------------------------------------------------------ */
/* Request bodies                                                      */
/* ------------------------------------------------------------------ */

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export interface RateForm {
  marketId: string;
  warehouseId: string;
  providerName: string;
  target: "market" | "drop" | "category";
  productId: string;
  category: string;
  amount: string;
  perUnit: boolean;
  priority: string;
}

type Built<B, K extends string> = { ok: true; body: B } | { ok: false; errors: FieldErrors<K> };

/** The editable fields, checked as the server checks them. */
function rateFields(f: Pick<RateForm, "providerName" | "amount" | "priority">) {
  const errors: FieldErrors<keyof RateForm> = {};
  const provider = f.providerName.trim();
  if (!provider) errors.providerName = "Name the carrier or service.";
  else if (provider.length > 80) errors.providerName = "At most 80 characters.";
  const amount = normalizeAmount(f.amount);
  if (!amount) errors.amount = "An amount like 60 or 60.00, at most 2 decimals (0 = free).";
  const p = f.priority.trim();
  const priority = p === "" ? 0 : /^-?\d+$/.test(p) ? Number(p) : NaN;
  if (!Number.isInteger(priority) || priority < -1000 || priority > 1000) {
    errors.priority = "A whole number from -1000 to 1000.";
  }
  return { errors, provider, amount: amount ?? "", priority };
}

export function buildRateCreate(f: RateForm): Built<CreateShippingRateInput, keyof RateForm> {
  const { errors, provider, amount, priority } = rateFields(f);
  if (!f.marketId) errors.marketId = "Choose a market.";
  if (f.target === "drop" && !f.productId) errors.productId = "Choose a drop.";
  const category = f.category.trim();
  if (f.target === "category") {
    if (!category) errors.category = "Enter a category.";
    else if (category.length > 60) errors.category = "At most 60 characters.";
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      marketId: f.marketId,
      ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
      providerName: provider,
      // One target only: never a drop and a category together.
      ...(f.target === "drop" ? { productId: f.productId } : {}),
      ...(f.target === "category" ? { category } : {}),
      amount,
      perUnit: f.perUnit,
      priority,
    },
  };
}

/**
 * PATCH body for an edit: only what changed, and only the fields a rate may
 * change. Market, warehouse, drop and category are never sent (a rate can't
 * be retargeted). `body: null` = nothing to save.
 */
export function buildRateUpdate(
  rate: ShippingRate,
  f: Pick<RateForm, "providerName" | "amount" | "perUnit" | "priority"> & { isActive: boolean }
): Built<UpdateShippingRateInput | null, keyof RateForm> {
  const { errors, provider, amount, priority } = rateFields(f);
  if (Object.keys(errors).length) return { ok: false, errors };
  const body: UpdateShippingRateInput = {};
  if (provider !== rate.providerName) body.providerName = provider;
  if (amount !== normalizeAmount(rate.amount)) body.amount = amount;
  if (f.perUnit !== rate.perUnit) body.perUnit = f.perUnit;
  if (priority !== rate.priority) body.priority = priority;
  if (f.isActive !== rate.isActive) body.isActive = f.isActive;
  return { ok: true, body: Object.keys(body).length ? body : null };
}

export interface WarehouseForm {
  name: string;
  code: string;
  countryCode: string;
  organizationId: string;
  isDefault: boolean;
}

function warehouseFields(f: Pick<WarehouseForm, "name" | "countryCode">) {
  const errors: FieldErrors<keyof WarehouseForm> = {};
  const name = f.name.trim();
  if (!name) errors.name = "Give it a name.";
  else if (name.length > 120) errors.name = "At most 120 characters.";
  const cc = f.countryCode.trim();
  if (!/^[A-Za-z]{2}$/.test(cc)) errors.countryCode = "Two letters, e.g. IN.";
  return { errors, name, countryCode: cc.toUpperCase() };
}

export function buildWarehouseCreate(f: WarehouseForm): Built<CreateWarehouseInput, keyof WarehouseForm> {
  const { errors, name, countryCode } = warehouseFields(f);
  const code = f.code.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,23}$/.test(code)) errors.code = "2–24 letters, digits, - or _.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      code: code.toUpperCase(),
      countryCode,
      ...(f.organizationId ? { organizationId: f.organizationId } : {}),
      isDefault: f.isDefault,
    },
  };
}

/**
 * PATCH body for a warehouse edit. Code and organization never change.
 * Deactivating never sends `isDefault: true` alongside (the server refuses
 * that pair and clears the default itself). `body: null` = nothing to save.
 */
export function buildWarehouseUpdate(
  w: Warehouse,
  f: Pick<WarehouseForm, "name" | "countryCode" | "isDefault"> & { isActive: boolean }
): Built<UpdateWarehouseInput | null, keyof WarehouseForm> {
  const { errors, name, countryCode } = warehouseFields(f);
  if (Object.keys(errors).length) return { ok: false, errors };
  const body: UpdateWarehouseInput = {};
  if (name !== w.name) body.name = name;
  if (countryCode !== w.countryCode) body.countryCode = countryCode;
  if (f.isActive !== w.isActive) body.isActive = f.isActive;
  // Inactive: isDefault is left out, and the server clears the flag itself.
  if (f.isActive && f.isDefault !== w.isDefault) body.isDefault = f.isDefault;
  return { ok: true, body: Object.keys(body).length ? body : null };
}

/** DELETE path: archive by default, `?permanent=true` to delete for good. */
export function rateDeletePath(id: string, permanent: boolean): string {
  return `admin/orders/shipping/rates/${id}${permanent ? "?permanent=true" : ""}`;
}

/** The rates tab, filtered to one warehouse (inactive ones too), optionally one market. */
export function ratesForWarehouseHref(warehouseId: string, marketId?: string | null): string {
  const market = marketId ? `&marketId=${encodeURIComponent(marketId)}` : "";
  return `/shipping?tab=rates&warehouseId=${encodeURIComponent(warehouseId)}${market}&includeInactive=true`;
}

/* ------------------------------------------------------------------ */
/* Errors — mapped by code, never by message                           */
/* ------------------------------------------------------------------ */

export type ShippingFailure =
  /** 400/422: show next to the fields. */
  | { kind: "fields"; errors: Record<string, string>; message: string }
  /** 409: another warehouse has (or had) that code. */
  | { kind: "codeTaken"; message: string }
  /** 404: the row was archived meanwhile — re-read the list. */
  | { kind: "gone"; message: string }
  /** 404: a market, drop, warehouse or organization in the form doesn't exist. */
  | { kind: "reference"; message: string }
  /** 409: active rates still tied to the warehouse being archived. */
  | { kind: "hasRates"; activeRates: number | null; message: string }
  /**
   * ORDERS_WAREHOUSE_COUNTRY_MISMATCH. On a rate create (400) the chosen
   * warehouse is outside the market's countries; on a warehouse country
   * change (409) live rates in a market without the new country are tied to it.
   */
  | {
      kind: "countryMismatch";
      on: "rate" | "warehouse";
      message: string;
      /** 409: the market whose rates block the move. */
      marketId: string | null;
      /** 409: the country the warehouse was being moved to. */
      countryCode: string | null;
      /** 400: the warehouse's country and the market's countries. */
      warehouseCountry: string | null;
      marketCountries: string[];
    }
  /** 409: a permanent delete of a rate that priced an order. */
  | { kind: "inUse"; message: string }
  | { kind: "other"; message: string };

export function hasRatesMessage(n: number | null): string {
  if (n === null) return "Archive or retarget the active rates tied to this warehouse first.";
  return `Archive or retarget ${n === 1 ? "that 1 rate" : `those ${n} rates`} first.`;
}

export const RATE_IN_USE_MESSAGE = "This rate has been used on an order, so it can only be archived.";

export function shippingFailure(err: unknown): ShippingFailure {
  if (!(err instanceof ApiError)) return { kind: "other", message: "Could not save. Try again." };
  switch (err.code) {
    case "ORDERS_WAREHOUSE_CODE_TAKEN":
      return { kind: "codeTaken", message: err.friendly };
    case "ORDERS_WAREHOUSE_NOT_FOUND":
    case "ORDERS_SHIPPING_RATE_NOT_FOUND":
      return { kind: "gone", message: `${err.friendly} The list has been refreshed.` };
    case "ORDERS_SHIPPING_REFERENCE_NOT_FOUND":
      return { kind: "reference", message: err.friendly };
    case "ORDERS_WAREHOUSE_HAS_RATES": {
      const d = err.details as { activeRates?: unknown } | null;
      const n = typeof d?.activeRates === "number" ? d.activeRates : null;
      return { kind: "hasRates", activeRates: n, message: hasRatesMessage(n) };
    }
    case "ORDERS_SHIPPING_RATE_IN_USE":
      return { kind: "inUse", message: RATE_IN_USE_MESSAGE };
    case "ORDERS_WAREHOUSE_COUNTRY_MISMATCH":
      return countryMismatch(err);
  }
  if (err.status === 422 || err.status === 400) {
    return {
      kind: "fields",
      errors: err.fieldErrors,
      message: err.validationSummary ?? err.friendly,
    };
  }
  return { kind: "other", message: err.friendly };
}

/* ------------------------------------------------------------------ */
/* Permanent delete — confirm, then fall back to archive               */
/* ------------------------------------------------------------------ */

/**
 * idle → confirm → deleting → idle (done)
 *                           ↘ inUse (409 RATE_IN_USE: offer Archive)
 *                                   → archiving → idle
 * Any other failure goes back to idle (the screen shows a toast).
 */
export type DeleteFlow =
  | { step: "idle" }
  | { step: "confirm"; rateId: string }
  | { step: "deleting"; rateId: string }
  | { step: "inUse"; rateId: string }
  | { step: "archiving"; rateId: string };

export type DeleteEvent =
  | { type: "open"; rateId: string }
  | { type: "confirm" }
  | { type: "deleted" }
  | { type: "failed"; failure: ShippingFailure }
  | { type: "archive" }
  | { type: "archived" }
  | { type: "cancel" };

export const DELETE_IDLE: DeleteFlow = { step: "idle" };

export function deleteFlow(state: DeleteFlow, ev: DeleteEvent): DeleteFlow {
  switch (ev.type) {
    case "open":
      return state.step === "idle" ? { step: "confirm", rateId: ev.rateId } : state;
    case "confirm":
      return state.step === "confirm" ? { step: "deleting", rateId: state.rateId } : state;
    case "deleted":
      return state.step === "deleting" ? DELETE_IDLE : state;
    case "failed":
      if (state.step === "deleting" && ev.failure.kind === "inUse") return { step: "inUse", rateId: state.rateId };
      return state.step === "deleting" || state.step === "archiving" ? DELETE_IDLE : state;
    case "archive":
      return state.step === "inUse" ? { step: "archiving", rateId: state.rateId } : state;
    case "archived":
      return state.step === "archiving" ? DELETE_IDLE : state;
    case "cancel":
      // Not while a request is in flight.
      return state.step === "deleting" || state.step === "archiving" ? state : DELETE_IDLE;
  }
}

function countryMismatch(err: ApiError): ShippingFailure {
  const d = (err.details && typeof err.details === "object" ? err.details : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const marketCountries = Array.isArray(d.marketCountries)
    ? d.marketCountries.filter((c): c is string => typeof c === "string")
    : [];
  const warehouseCountry = str(d.warehouseCountry);
  const countryCode = str(d.countryCode);
  // 409 = moving a warehouse; 400 = a rate aimed at a warehouse outside its market.
  const on = err.status === 409 ? "warehouse" : "rate";
  const message =
    on === "warehouse"
      ? `Archive or retarget those rates before moving this warehouse to ${countryCode ? countryLabel(countryCode) : "that country"}.`
      : `That warehouse is in ${warehouseCountry ? countryLabel(warehouseCountry) : "another country"}, outside this market (${
          marketCountries.length ? marketCountries.join(", ") : "no countries"
        }). Pick a warehouse in the market's countries, or Any warehouse.`;
  return { kind: "countryMismatch", on, message, marketId: str(d.marketId), countryCode, warehouseCountry, marketCountries };
}

/* ------------------------------------------------------------------ */
/* A warehouse ships only for markets that cover its country           */
/* ------------------------------------------------------------------ */

type MarketCountries = Pick<AdminMarket, "countryCodes">;

/** True/false when known; null when the market or warehouse isn't loaded. */
export function warehouseServesMarket(
  w: Pick<Warehouse, "countryCode"> | null | undefined,
  market: MarketCountries | null | undefined
): boolean | null {
  if (!w || !market) return null;
  return market.countryCodes.map((c) => c.toUpperCase()).includes(w.countryCode.toUpperCase());
}

/**
 * A rate made before the country rule that ties a warehouse outside its
 * market: checkout ignores it. True only when the loaded data proves it.
 */
export function rateIgnoredAtCheckout(
  rate: Pick<ShippingRate, "warehouseId">,
  warehouse: Pick<Warehouse, "countryCode"> | null | undefined,
  market: MarketCountries | null | undefined
): boolean {
  if (!rate.warehouseId) return false;
  return warehouseServesMarket(warehouse, market) === false;
}

export const IGNORED_RATE_MESSAGE = "Warehouse is outside this market and is ignored. Archive or recreate it.";

/**
 * The rate form's warehouse dropdown depends on the market: no market yet;
 * loading; none in the market's countries (only "Any warehouse"); or the
 * active warehouses GET /warehouses?marketId= returned.
 */
export type WarehouseChoice =
  | { state: "pickMarket" }
  | { state: "loading" }
  | { state: "none" }
  | { state: "some"; options: Warehouse[] };

export function warehouseChoice(marketId: string, served: Warehouse[] | undefined): WarehouseChoice {
  if (!marketId) return { state: "pickMarket" };
  if (!served) return { state: "loading" };
  const options = served.filter((w) => w.isActive);
  return options.length ? { state: "some", options } : { state: "none" };
}

/**
 * After the market changes: keep the chosen warehouse only if the new
 * market's list still has it ("" = Any warehouse). While loading, keep it.
 */
export function reconcileWarehouse(current: string, choice: WarehouseChoice): string {
  if (!current) return "";
  switch (choice.state) {
    case "loading":
      return current;
    case "some":
      return choice.options.some((w) => w.id === current) ? current : "";
    default:
      return "";
  }
}
