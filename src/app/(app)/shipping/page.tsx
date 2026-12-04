"use client";

import * as React from "react";
import { usePageChrome } from "@/components/layout/app-shell";
import { PageGuard } from "@/components/layout/page-guard";
import { Segmented } from "@/components/ui/primitives";
import { RatesPanel, WarehousesPanel } from "@/components/shipping/shipping-ui";

/**
 * Shipping setup (shipping-rates.md): warehouses and per-market shipping
 * rates. Platform-wide staff only — the routes are globalOnly server-side
 * (order:read to view, order:manage to change); writes are gated in-panel.
 */
export default function ShippingPage() {
  return (
    <PageGuard can={(p) => p.canOpen("/shipping")} what="Shipping setup" requires="order:read (platform-wide)">
      <ShippingView />
    </PageGuard>
  );
}

type Tab = "rates" | "warehouses";

function ShippingView() {
  const [tab, setTab] = React.useState<Tab>("rates");
  usePageChrome({
    title: "Shipping",
    description: "What shipping costs per market, and where orders ship from.",
  });
  return (
    <div className="space-y-4">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "rates" as Tab, label: "Rates" },
          { value: "warehouses" as Tab, label: "Warehouses" },
        ]}
      />
      {tab === "rates" ? <RatesPanel /> : <WarehousesPanel />}
    </div>
  );
}
