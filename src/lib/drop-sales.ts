/**
 * What a drop response says about sales (hitbox-backend
 * docs/authorization/drop-sales-visibility.md).
 *
 * Without a sales or money grant the backend leaves the keys OUT, so every
 * question here is "is the key present?", never "is it truthy?": a real 0
 * still shows for a role that receives it.
 */
import type { BoxCounts, InventoryRow, ProductPerformance } from "./types";

/** Which sales parts of the drop page this response carries. */
export function dropSalesParts(p: ProductPerformance) {
  return {
    orders: p.orders !== undefined,
    revenue: p.revenue !== undefined,
    ordersByStatus: p.ordersByStatus !== undefined,
    reserved: p.reservedHeld !== undefined && p.reservedCommitted !== undefined,
    resale: p.resaleActive !== undefined,
    /**
     * The Commerce box. "Unclaimed" alone never earns it: that number is
     * already in the claim status chart.
     */
    commerce: [p.reservedHeld, p.reservedCommitted, p.resaleActive, p.wishlists].some(
      (v) => v !== undefined
    ),
  };
}

/** Sales columns of the dashboard's inventory preview. Never derived from supply − available. */
export function inventoryColumns(rows: readonly InventoryRow[] | undefined) {
  const list = rows ?? [];
  return {
    sold: list.some((r) => r.sold !== undefined),
    reserved: list.some((r) => r.reserved !== undefined),
  };
}

/** The box count tiles the response carries, in display order. */
export function boxCountTiles(b: BoxCounts | undefined): [string, number, string?][] {
  const all: [string, number | undefined, string?][] = [
    ["Sold", b?.sold],
    ["On hold", b?.held, "Unpaid orders still holding a box."],
    ["Left", b?.remaining],
  ];
  return all.filter((t): t is [string, number, string?] => t[1] !== undefined);
}
