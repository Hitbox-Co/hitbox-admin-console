"use client";

import { usePageChrome } from "@/components/layout/app-shell";
import { PageGuard } from "@/components/layout/page-guard";
import { DiscountList } from "@/components/discounts/discount-list";

/**
 * Discounts and coupons (hitbox-backend docs/orders/discounts-design.md §8).
 * Platform-wide staff only: the routes are globalOnly server-side
 * (order:read to view, order:manage to change); writes are hidden without it.
 */
export default function DiscountsPage() {
  return (
    <PageGuard can={(p) => p.canOpen("/discounts")} what="Discounts" requires="order:read (platform-wide)">
      <DiscountsView />
    </PageGuard>
  );
}

function DiscountsView() {
  usePageChrome({
    title: "Discounts",
    description: "Offers, their coupon codes, and the orders that used them.",
  });
  return <DiscountList />;
}
