"use client";

import * as React from "react";
import { Info, Receipt } from "lucide-react";
import { useDashboardFinance, useRevenueSummary } from "@/lib/api/hooks";
import { formatCurrency, formatNumber } from "@/lib/format";
import { COST_OF_GOODS_TIP, STRIPE_FEES_TIP, marginPercent } from "@/lib/books";
import { ProfitBreakdown } from "@/components/finance/profit-breakdown";
import { usePageChrome } from "@/components/layout/app-shell";
import { Panel, PanelHeader, Segmented, Tooltip } from "@/components/ui/primitives";
import { MoneyValue, currenciesIn } from "@/components/ui/money";
import { CardSkeleton, EmptyState, ErrorState } from "@/components/ui/states";
import { Meter } from "@/components/charts/charts";
import { SERIES, STATUS } from "@/components/charts/palette";
import type { FinanceSection, Period, RevenueSummaryRow } from "@/lib/types";

/**
 * Two different answers to "how did we do", side by side, on purpose.
 *
 * `GET /admin/finance/revenue-summary` reads the PLATFORM LEDGER: every line
 * that was actually posted — sale revenue, cost of goods, gateway fees,
 * refunds, chargebacks, royalty expense — and returns one row per currency.
 * That is the book of record.
 *
 * `GET /admin/dashboard/finance` is the reporting re-slice over orders and
 * payments for a chosen window. It moves faster (an order counts the moment
 * it is placed) and it is the one to read for a trend.
 *
 * They will not always agree, and the honest thing is to show both and say
 * which is which rather than pick one and call it revenue.
 */
export default function FinanceOverviewPage() {
  const [period, setPeriod] = React.useState<Period>("month");
  const summary = useRevenueSummary();
  const dashboard = useDashboardFinance(period);

  usePageChrome({
    title: "Finance",
    description: "Revenue, costs and margin — held apart by currency.",
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-[var(--text-3)]">
          Posted to the platform ledger, all time.
        </p>
        <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-3)]">
          <Info className="h-3 w-3" aria-hidden />
          There is no FX rate in this system, so currencies are never combined.
        </p>
      </div>

      {summary.isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : !summary.data?.length ? (
        <Panel>
          <EmptyState
            icon={Receipt}
            title="Nothing posted to the ledger yet"
            description="Revenue appears here once an order settles and the sale is booked."
          />
        </Panel>
      ) : (
        <Panel className="animate-fade-rise">
          <PanelHeader
            title="Revenue summary"
            description="From the platform ledger. Cost of goods and Stripe fees are counted only from their own ledger lines."
          />
          <RevenueSummaryTable rows={summary.data} />
        </Panel>
      )}

      <Panel>
        <PanelHeader
          title="Reporting view"
          description="Orders and payments over a window, from the dashboard service. Faster-moving than the ledger and not expected to match it line for line."
          action={
            <Segmented
              value={period}
              onChange={setPeriod}
              size="sm"
              options={[
                { value: "week" as Period, label: "7d" },
                { value: "month" as Period, label: "30d" },
                { value: "year" as Period, label: "12m" },
              ]}
            />
          }
        />
        {dashboard.isLoading ? (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : dashboard.isError ? (
          <ErrorState error={dashboard.error} onRetry={() => dashboard.refetch()} />
        ) : dashboard.data ? (
          <DashboardFinance finance={dashboard.data} />
        ) : (
          <p className="px-4 py-6 text-[13px] text-[var(--text-3)]">
            No finance data was returned for this period.
          </p>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The ledger's own numbers                                            */
/* ------------------------------------------------------------------ */

/**
 * One column per currency, and no grand total anywhere on the screen.
 *
 * `netMargin` is computed server-side as gross less cost of goods, Stripe
 * fees, refunds, chargebacks and royalties. It is shown as sent, never
 * recomputed here from the parts.
 */
function RevenueSummaryTable({ rows }: { rows: RevenueSummaryRow[] }) {
  const lines: { label: string; pick: (r: RevenueSummaryRow) => string; minus?: boolean; tip?: string }[] = [
    { label: "Gross revenue", pick: (r) => r.grossRevenue },
    { label: "Cost of goods", pick: (r) => r.costOfGoods, minus: true, tip: COST_OF_GOODS_TIP },
    { label: "Stripe fees", pick: (r) => r.gatewayFees, minus: true, tip: STRIPE_FEES_TIP },
    { label: "Refunds", pick: (r) => r.refunds, minus: true },
    { label: "Chargebacks", pick: (r) => r.chargebacks, minus: true },
    { label: "Royalties", pick: (r) => r.royaltyExpense, minus: true },
  ];
  const head = "px-4 py-2 text-[10.5px] font-medium uppercase tracking-[0.04em] text-[var(--text-3)]";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="border-b border-[var(--hairline)]">
            <th className={`${head} text-left`}>Line</th>
            {rows.map((r) => (
              <th key={r.currency} className={`${head} text-right`}>
                {r.currency}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--hairline)]">
          <tr>
            <td className="px-4 py-2 text-[var(--text-3)]">Orders booked</td>
            {rows.map((r) => (
              <td key={r.currency} className="tnum px-4 py-2 text-right text-[var(--text-2)]">
                {formatNumber(r.orderCount)}
              </td>
            ))}
          </tr>
          {lines.map((l) => (
            <tr key={l.label}>
              <td className="px-4 py-2 text-[var(--text-2)]">
                {l.minus ? <span className="mr-1 inline-block w-3 text-[var(--text-3)]">−</span> : null}
                {l.tip ? (
                  <Tooltip content={l.tip}>
                    <span className="cursor-help underline decoration-dotted underline-offset-2">{l.label}</span>
                  </Tooltip>
                ) : (
                  l.label
                )}
              </td>
              {rows.map((r) => {
                const v = l.pick(r);
                return (
                  <td key={r.currency} className="tnum px-4 py-2 text-right text-[var(--text-2)]">
                    {l.minus && Number(v) !== 0 ? "−" : ""}
                    {formatCurrency(v.replace(/^-/, ""), r.currency)}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="bg-[var(--surface-2)]">
            <td className="px-4 py-2.5 font-semibold text-[var(--text-1)]">
              <span className="mr-1 inline-block w-3 text-[var(--text-3)]">=</span>Net margin
            </td>
            {rows.map((r) => {
              const negative = r.netMargin.trim().startsWith("-");
              return (
                <td
                  key={r.currency}
                  className={`tnum px-4 py-2.5 text-right text-[13.5px] font-semibold ${negative ? "text-[var(--danger)]" : "text-[var(--text-1)]"}`}
                >
                  {negative ? "−" : ""}
                  {formatCurrency(r.netMargin.replace(/^-/, ""), r.currency)}
                </td>
              );
            })}
          </tr>
          <tr>
            <td className="px-4 py-2 text-[11.5px] text-[var(--text-3)]">Margin of gross</td>
            {rows.map((r) => (
              <td key={r.currency} className="tnum px-4 py-2 text-right text-[11.5px] text-[var(--text-3)]">
                {marginPercent(r.netMargin, r.grossRevenue) ?? "—"}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The dashboard re-slice                                              */
/* ------------------------------------------------------------------ */

function DashboardFinance({ finance }: { finance: FinanceSection }) {
  const currencies = React.useMemo(
    () => currenciesIn(finance.grossRevenue, finance.netRevenue, finance.profit),
    [finance]
  );

  if (!currencies.length) {
    return (
      <p className="px-4 py-6 text-[13px] text-[var(--text-3)]">
        No orders in this window.
      </p>
    );
  }

  return (
    <div className="space-y-4 p-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {currencies.map((code) => (
          <CurrencyColumn key={code} finance={finance} currency={code} />
        ))}
      </div>

      <div className="overflow-hidden rounded-[8px] border border-[var(--hairline)]">
        <ProfitBreakdown
          figures={finance}
          before={[
            { label: "Gross revenue", money: finance.grossRevenue, note: "Order amount" },
            { label: "Collected", money: finance.collectedRevenue, note: "Succeeded payments" },
            { label: "Refunded", money: finance.refundedAmount, note: "Processed refunds only" },
          ]}
        />
      </div>
    </div>
  );
}

function CurrencyColumn({
  finance,
  currency,
}: {
  finance: FinanceSection;
  currency: string;
}) {
  const num = (m: Record<string, string>) => Number.parseFloat(m[currency] ?? "0") || 0;

  const gross = num(finance.grossRevenue);
  const collected = num(finance.collectedRevenue);
  const net = num(finance.netRevenue);
  const profit = num(finance.profit);
  const one = (m: Record<string, string>) =>
    m[currency] !== undefined ? { [currency]: m[currency] } : undefined;

  const margin = net > 0 ? (profit / net) * 100 : null;

  return (
    <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--surface-2)] px-3.5 py-3.5">
      <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-3)]">
        {currency}
      </p>
      <div className="mt-2.5">
        <p className="text-[11px] text-[var(--text-3)]">Profit</p>
        <MoneyValue money={one(finance.profit)} size="lg" />
        {margin !== null ? (
          <Tooltip content="Profit as a share of net revenue, within this currency only.">
            <p className="mt-1 cursor-help text-[12px] text-[var(--text-3)]">
              {margin.toFixed(1)}% of net revenue
            </p>
          </Tooltip>
        ) : null}
      </div>

      <div className="mt-3.5 space-y-3 border-t border-[var(--hairline)] pt-3.5">
        <Meter
          label="Collected of gross"
          value={Math.round(collected)}
          max={Math.round(gross) || 1}
          color={SERIES[0]}
        />
        <Meter
          label="Profit of net"
          value={Math.round(Math.max(profit, 0))}
          max={Math.round(net) || 1}
          color={STATUS.good}
        />
      </div>
    </div>
  );
}
