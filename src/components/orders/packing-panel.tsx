"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2, ScanLine } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useOrderUnit } from "@/lib/api/hooks";
import { formatDateTime } from "@/lib/format";
import { packingLines, packingProgress, pickLabel } from "@/lib/order-lines";
import { usePermissions } from "@/components/layout/authz-provider";
import { Button, Panel, PanelHeader, Skeleton } from "@/components/ui/primitives";
import { PackingSlipButton, ProgressMeter, UnitStateChip } from "@/components/packing/packing-ui";
import type { AdminOrderDetail } from "@/lib/types";

/**
 * The order page's view of packing (order-unit-assignment-api.md): what to
 * pick for each line, how many units are scanned, and a way into the packing
 * screen where the scanning happens. Shipping unlocks only when every unit is
 * scanned. Hidden when the order holds no stock (unpaid / cancelled).
 */
export function PackingPanel({ order }: { order: AdminOrderDetail }) {
  const perms = usePermissions();
  const canScan = perms.can("order", "manage");
  const query = useOrderUnit(order.id);
  const state = query.data;

  if (query.isLoading) {
    return (
      <Panel className="p-4">
        <Skeleton className="h-14 w-full rounded-[8px]" />
      </Panel>
    );
  }
  if (query.isError || !state) {
    return (
      <Panel className="px-4 py-3 text-[12px] text-[var(--text-3)]">
        Packing state unavailable. {query.error instanceof ApiError ? query.error.friendly : ""}
      </Panel>
    );
  }
  if (state.unitState === "NONE") return null;

  const progress = packingProgress(state);
  const lines = packingLines(state);
  const shipped = state.status === "SHIPPED" || state.status === "DELIVERED";

  return (
    <Panel className={progress.complete ? "overflow-hidden" : "overflow-hidden border-[var(--accent)]"}>
      <PanelHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            Packing <UnitStateChip state={progress.complete ? "ASSIGNED" : "PROVISIONAL"} />
            {progress.total > 1 ? <ProgressMeter progress={progress} /> : null}
          </span>
        }
        action={
          perms.canOpen("/packing") && !shipped ? (
            <Button asChild variant={progress.complete ? "secondary" : "primary"} size="sm">
              <Link href={`/packing/${order.id}`}>
                <ScanLine className="h-3.5 w-3.5" />
                {progress.complete ? "Open packing" : canScan ? "Pack this order" : "View packing"}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          ) : null
        }
      />
      <ul className="divide-y divide-[var(--hairline)]">
        {lines.map((line) => {
          const done = line.units.filter((u) => u.state === "ASSIGNED");
          return (
            <li key={line.lineId || line.position} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-3)]">
                  Pick{line.units.length > 1 ? ` × ${line.units.length}` : ""}
                </p>
                <p className="text-[18px] font-bold text-[var(--text-1)]">{pickLabel(line)}</p>
                {line.variantLabel ? <p className="text-[11.5px] text-[var(--text-3)]">{line.productName}</p> : null}
                {done.length ? (
                  <ul className="mt-1 space-y-0.5">
                    {done.map((u) => (
                      <li key={u.unitId || u.unit.skuId} className="flex items-center gap-1.5 text-[12px] text-[var(--text-2)]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--positive)]" aria-hidden />
                        <span className="font-mono">{u.unit.skuCode}</span> (#{u.unit.serialNumber}) · scanned{" "}
                        {formatDateTime(u.assignedAt)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <span className="tnum text-[12px] text-[var(--text-3)]">
                {done.length} of {line.units.length} scanned
              </span>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hairline)] px-4 py-2.5">
        <p className="text-[12px] text-[var(--text-3)]">
          {progress.complete
            ? "Every unit is scanned."
            : "Any matching item can go in. Shipping unlocks once every unit is scanned."}
        </p>
        <PackingSlipButton state={state} order={order} />
      </div>
    </Panel>
  );
}
