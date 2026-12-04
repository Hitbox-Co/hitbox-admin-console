"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePageChrome } from "@/components/layout/app-shell";
import { PageGuard } from "@/components/layout/page-guard";
import { Segmented } from "@/components/ui/primitives";
import { TableSkeleton } from "@/components/ui/states";
import { RatesPanel, WarehousesPanel } from "@/components/shipping/shipping-ui";

/**
 * Shipping setup (shipping-rates.md): warehouses and per-market shipping
 * rates. Platform-wide staff only — the routes are globalOnly server-side
 * (order:read to view, order:manage to change); writes are gated in-panel.
 *
 * `?tab=rates|warehouses`, and for rates `?marketId=&warehouseId=&productId=
 * &includeInactive=true` set the starting filters (the warehouse archive
 * refusal links here filtered to that warehouse).
 */
export default function ShippingPage() {
  return (
    <PageGuard can={(p) => p.canOpen("/shipping")} what="Shipping setup" requires="order:read (platform-wide)">
      <React.Suspense fallback={<TableSkeleton rows={6} cols={7} />}>
        <ShippingView />
      </React.Suspense>
    </PageGuard>
  );
}

type Tab = "rates" | "warehouses";

function ShippingView() {
  const router = useRouter();
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "warehouses" ? "warehouses" : "rates";
  usePageChrome({
    title: "Shipping",
    description: "What shipping costs per market, and where orders ship from.",
  });
  const initial = {
    marketId: params.get("marketId") ?? undefined,
    warehouseId: params.get("warehouseId") ?? undefined,
    productId: params.get("productId") ?? undefined,
    includeInactive: params.get("includeInactive") === "true",
  };
  return (
    <div className="space-y-4">
      <Segmented
        value={tab}
        onChange={(t) => router.replace(`/shipping?tab=${t}`, { scroll: false })}
        options={[
          { value: "rates" as Tab, label: "Rates" },
          { value: "warehouses" as Tab, label: "Warehouses" },
        ]}
      />
      {tab === "rates" ? (
        // Re-keyed so arriving by link resets the filters to the link's.
        <RatesPanel key={params.toString()} initial={initial} />
      ) : (
        <WarehousesPanel />
      )}
    </div>
  );
}
