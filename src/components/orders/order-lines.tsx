"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/cn";
import {
  blockedCopy,
  lineMoney,
  lineTotals,
  packingLines,
  refundsForLine,
  taxRateLabel,
} from "@/lib/order-lines";
import { usePermissions } from "@/components/layout/authz-provider";
import { Badge, Mono, Tooltip } from "@/components/ui/primitives";
import type { AdminOrderDetail, OrderLine, OrderPackingState } from "@/lib/types";

/**
 * The order's lines (multi-item-orders.md), priced as frozen at checkout.
 *
 * Money columns come only with payment-royalty:read. Without it the API sends
 * no `lines`, so `UnpricedLines` lists what was bought from the packing state
 * instead — product, variant and quantity, never a blank money column.
 */
export function PricedLinesTable({ order, lines }: { order: AdminOrderDetail; lines: OrderLine[] }) {
  const perms = usePermissions();
  const canOpenDrop = perms.canOpen("/products/detail");
  const canOpenRefunds = perms.canOpen("/payments/refunds");
  const currency = order.money?.currency ?? order.currency ?? "";
  const fmt = (v: string) => formatCurrency(v, currency);
  const totals = lineTotals(lines);
  const showDiscount = Number(totals.discount) > 0;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-[12.5px]">
        <thead>
          <tr className="border-b border-[var(--hairline)] text-left text-[10.5px] uppercase tracking-wide text-[var(--text-3)]">
            <th className="px-4 py-2 font-medium">Item</th>
            <th className="px-2 py-2 text-right font-medium">Qty</th>
            <th className="px-2 py-2 text-right font-medium">Unit price</th>
            <th className="px-2 py-2 text-right font-medium">
              <Tooltip content="Prices include tax; this is the tax inside them.">
                <span className="cursor-help underline decoration-dotted underline-offset-2">Tax</span>
              </Tooltip>
            </th>
            <th className="px-2 py-2 text-right font-medium">Shipping</th>
            <th className="px-2 py-2 text-right font-medium">Line total</th>
            <th className="px-4 py-2 text-right font-medium">Refunded</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--hairline)]">
          {lines.map((l) => {
            const m = lineMoney(order.money, l.id);
            const refunds = refundsForLine(order.refunds, l.id);
            const refunded = Number(l.refundedAmount);
            const rate = taxRateLabel(l.taxRate);
            return (
              <tr key={l.id} className="align-top">
                <td className="px-4 py-2.5">
                  <p className="font-medium text-[var(--text-1)]">
                    {canOpenDrop ? (
                      <Link href={`/products/${l.product.id}`} className="hover:underline">
                        {l.product.name}
                      </Link>
                    ) : (
                      l.product.name
                    )}
                  </p>
                  <p className="flex flex-wrap items-center gap-1.5">
                    <Mono className="text-[10px]">{l.product.code}</Mono>
                    {lines.length > 1 ? <span className="text-[10.5px] text-[var(--text-3)]">Line {l.position}</span> : null}
                  </p>
                  <LineRefundState
                    m={m}
                    openCount={refunds.filter((r) => ["REQUESTED", "AWAITING_RETURN", "APPROVED"].includes(r.status)).length}
                    canOpenRefunds={canOpenRefunds}
                    fmt={fmt}
                  />
                </td>
                <td className="tnum px-2 py-2.5 text-right text-[var(--text-1)]">{l.quantity}</td>
                <td className="tnum px-2 py-2.5 text-right text-[var(--text-2)]">{fmt(l.unitPrice)}</td>
                <td className="tnum px-2 py-2.5 text-right text-[var(--text-2)]">
                  {fmt(l.taxAmount)}
                  {rate ? <span className="block text-[10.5px] text-[var(--text-3)]">{rate}</span> : null}
                </td>
                <td className="tnum px-2 py-2.5 text-right text-[var(--text-2)]">
                  {Number(l.shippingAmount) > 0 ? fmt(l.shippingAmount) : <span className="text-[var(--text-3)]">Free</span>}
                </td>
                <td className="tnum px-2 py-2.5 text-right font-medium text-[var(--text-1)]">{fmt(l.lineTotal)}</td>
                <td
                  className={cn(
                    "tnum px-4 py-2.5 text-right",
                    refunded > 0 ? "text-[var(--info)]" : "text-[var(--text-3)]"
                  )}
                >
                  {refunded > 0 ? `−${fmt(l.refundedAmount)}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t border-[var(--hairline-strong)] text-[12px]">
          <TotalRow label="Subtotal" hint={`incl. ${fmt(totals.tax)} tax`} value={fmt(totals.subtotal)} />
          <TotalRow label="Shipping" value={Number(totals.shipping) > 0 ? fmt(totals.shipping) : "Free"} />
          {showDiscount ? <TotalRow label="Discount" value={`−${fmt(totals.discount)}`} /> : null}
          <TotalRow label="Total" value={fmt(order.money?.charged ?? totals.total)} strong />
          {Number(totals.refunded) > 0 ? (
            <TotalRow label="Refunded" value={`−${fmt(totals.refunded)}`} tone="info" />
          ) : null}
        </tfoot>
      </table>
    </div>
  );
}

function TotalRow({
  label,
  value,
  hint,
  strong,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
  tone?: "info";
}) {
  return (
    <tr>
      <td colSpan={5} className="px-2 py-1 text-right text-[var(--text-3)]">
        {label}
        {hint ? <span className="ml-1.5 text-[10.5px]">({hint})</span> : null}
      </td>
      <td
        colSpan={2}
        className={cn(
          "tnum px-4 py-1 text-right",
          strong ? "text-[14px] font-semibold text-[var(--text-1)]" : "text-[var(--text-2)]",
          tone === "info" && "text-[var(--info)]"
        )}
      >
        {value}
      </td>
    </tr>
  );
}

/** Per line: an open refund (link), fully refunded, or what is still refundable. */
function LineRefundState({
  m,
  openCount,
  canOpenRefunds,
  fmt,
}: {
  m: ReturnType<typeof lineMoney>;
  openCount: number;
  canOpenRefunds: boolean;
  fmt: (v: string) => string;
}) {
  if (!m) return null;
  if (m.openRefundId || openCount > 0) {
    const chip = (
      <Badge tone="warning" dot className="px-1.5 py-0 text-[10px]">
        Refund open{Number(m.refundInProgress) > 0 ? ` · ${fmt(m.refundInProgress)}` : ""}
      </Badge>
    );
    return (
      <p className="mt-1">
        {m.openRefundId && canOpenRefunds ? (
          <Link href={`/payments/refunds/${m.openRefundId}`} className="inline-flex items-center gap-1 hover:opacity-80">
            {chip}
            <ArrowRight className="h-3 w-3 text-[var(--text-3)]" />
          </Link>
        ) : (
          chip
        )}
      </p>
    );
  }
  if (m.refundBlockedReason === "FULLY_REFUNDED") {
    return (
      <p className="mt-1">
        <Badge tone="info" className="px-1.5 py-0 text-[10px]">Fully refunded</Badge>
      </p>
    );
  }
  if (Number(m.refunded) > 0) {
    return <p className="mt-1 text-[10.5px] text-[var(--text-3)]">{fmt(m.refundable)} still refundable</p>;
  }
  if (!m.canRequestRefund && m.refundBlockedReason && m.refundBlockedReason !== "NO_PERMISSION" && m.refundBlockedReason !== "ORDER_NOT_REFUNDABLE") {
    return <p className="mt-1 text-[10.5px] text-[var(--text-3)]">{blockedCopy(m.refundBlockedReason)}</p>;
  }
  return null;
}

/** What was bought, without prices — for callers the API sends no money to. */
export function UnpricedLines({ state }: { state: OrderPackingState }) {
  const lines = packingLines(state);
  if (!lines.length) return null;
  return (
    <ul className="divide-y divide-[var(--hairline)]">
      {lines.map((l) => (
        <li key={l.lineId || l.position} className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-[var(--text-1)]">{l.productName}</p>
            <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-3)]">
              <Mono className="text-[10px]">{l.variantCode ?? l.productCode}</Mono>
              {l.variantLabel ? <span>{l.variantLabel}</span> : null}
            </p>
          </div>
          <span className="tnum text-[12.5px] text-[var(--text-2)]">× {l.quantity}</span>
        </li>
      ))}
    </ul>
  );
}
