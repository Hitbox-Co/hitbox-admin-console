"use client";

import * as React from "react";
import { Banknote, Coins, Info, Wallet } from "lucide-react";
import { usePayouts, useRoyaltyEntries } from "@/lib/api/hooks";
import { formatCurrency, formatDate, formatNumber, humanize, shortId } from "@/lib/format";
import {
  ARTIST_EARNINGS_COPY,
  ARTIST_STATUS_FILTER,
  artistEntryStatus,
  noNegative,
} from "@/lib/earnings";
import type { Payout, RoyaltyBalance, RoyaltyEntry } from "@/lib/types";
import { Badge, Mono, Panel, PanelHeader, Tooltip, toneForStatus } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { FilterPicker, FilterRow, useListState } from "@/components/ui/filters";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { Meter } from "@/components/charts/charts";
import { RoyaltyEntryDrawer } from "./royalty-entry-drawer";
import { STATUS } from "@/components/charts/palette";

/**
 * What an artist login sees for money: what they earned, what is in a
 * payout, what was paid, and how many sales came back. Never a claim, a
 * deduction, money taken back or a negative figure — the server leaves those
 * out of an artist's response, and nothing here works them out.
 */

/** The sentence that explains when an artist is paid. */
export function ArtistEarningsNote() {
  return (
    <p className="flex items-start gap-2 text-[12px] leading-relaxed text-[var(--text-2)]">
      <Info className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" aria-hidden />
      {ARTIST_EARNINGS_COPY}
    </p>
  );
}

/** One group of cards per currency: amounts are never added across currencies. */
export function ArtistBalanceCards({ balances }: { balances: RoyaltyBalance[] }) {
  return (
    <div className="space-y-3">
      {balances.map((b) => (
        <Panel key={b.currency} className="overflow-hidden">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--hairline)] sm:grid-cols-4 sm:divide-y-0">
            <Card label="Earned" value={formatCurrency(noNegative(b.accrued), b.currency)} hint="Not yet in a payout" />
            <Card label="In payout" value={formatCurrency(noNegative(b.pendingPayout), b.currency)} hint="Scheduled to be paid" />
            <Card label="Paid" value={formatCurrency(noNegative(b.paid), b.currency)} hint="Sent to you" />
            <Card
              label="Returns"
              value={b.returns !== undefined ? formatNumber(b.returns) : "—"}
              hint={b.returns === 1 ? "Item returned by a buyer" : "Items returned by buyers"}
            />
          </div>
          {b.threshold ? (
            <div className="border-t border-[var(--hairline)] px-4 py-3">
              <Meter
                label={
                  b.thresholdMet
                    ? "Payout threshold reached"
                    : `Paid once your earnings reach ${formatCurrency(b.threshold, b.currency)}`
                }
                value={Math.round(Number.parseFloat(noNegative(b.outstanding)) || 0)}
                max={Math.round(Number.parseFloat(b.threshold) || 1)}
                color={b.thresholdMet ? STATUS.good : STATUS.neutral}
              />
            </div>
          ) : null}
        </Panel>
      ))}
    </div>
  );
}

function Card({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="px-4 py-3">
      <p className="text-[10.5px] uppercase tracking-wide text-[var(--text-3)]">{label}</p>
      <p className="tnum mt-1 text-[18px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">{value}</p>
      <p className="mt-0.5 text-[11px] text-[var(--text-3)]">{hint}</p>
    </div>
  );
}

export function artistEntryColumns(): Column<RoyaltyEntry>[] {
  return [
    {
      key: "sale",
      header: "Sale date",
      cell: (r) => <span className="tnum text-[12px]">{formatDate(r.saleAt ?? r.accruedAt)}</span>,
    },
    {
      key: "payable",
      header: "Payable from",
      cell: (r) => <span className="tnum text-[12px] text-[var(--text-2)]">{r.payableFrom ? formatDate(r.payableFrom) : "—"}</span>,
    },
    {
      key: "order",
      header: "Order",
      cell: (r) => (
        <Mono className="text-[10px]" title={r.orderId}>
          {shortId(r.orderId)}
        </Mono>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (r) => (
        <span className={r.status === "RETURNED" || r.status === "REVERSED" ? "text-[var(--text-3)]" : "font-medium text-[var(--text-1)]"}>
          {formatCurrency(noNegative(r.amount), r.currency)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => {
        const s = artistEntryStatus(r, formatDate);
        return (
          <Badge tone={s.tone} dot>
            {s.label}
          </Badge>
        );
      },
    },
  ];
}

export function artistPayoutColumns(): Column<Payout>[] {
  return [
    {
      key: "quarter",
      header: "Quarter",
      cell: (r) => <span className="font-mono text-[12px] text-[var(--text-1)]">{r.periodLabel ?? "—"}</span>,
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (r) => <span className="font-medium text-[var(--text-1)]">{formatCurrency(noNegative(r.amount), r.currency)}</span>,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <Badge tone={toneForStatus(r.status)} dot>
          {humanize(r.status)}
        </Badge>
      ),
    },
    {
      key: "paid",
      header: "Paid on",
      cell: (r) => <span className="tnum text-[12px] text-[var(--text-2)]">{r.paidAt ? formatDate(r.paidAt) : "—"}</span>,
    },
  ];
}

/** The whole earnings screen for an artist login: cards, sales, payouts. */
export function ArtistEarnings({ balances }: { balances: RoyaltyBalance[] }) {
  return (
    <div className="space-y-4">
      <Panel className="px-4 py-3">
        <ArtistEarningsNote />
      </Panel>
      {balances.length ? (
        <ArtistBalanceCards balances={balances} />
      ) : (
        <Panel>
          <EmptyState icon={Wallet} title="Nothing earned yet" description="Your share is added when an item of yours sells." />
        </Panel>
      )}
      <ArtistEntriesPanel />
      <ArtistPayoutsPanel />
    </div>
  );
}

export function ArtistEntriesPanel({ title = "Sales" }: { title?: string }) {
  const list = useListState<{ status?: string }>({ status: undefined });
  const q = useRoyaltyEntries(list.params);
  const columns = React.useMemo(() => artistEntryColumns(), []);
  const [openId, setOpenId] = React.useState<string | null>(null);
  return (
    <Panel className="overflow-hidden">
      <PanelHeader title={title} description="Each sale of yours and your share of it." />
      <FilterRow onReset={list.reset} active={list.active}>
        <FilterPicker
          label="Status"
          value={list.filters.status}
          onChange={(v) => list.setFilter("status", v)}
          options={ARTIST_STATUS_FILTER}
          allLabel="All"
        />
      </FilterRow>
      {q.isLoading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={q.data?.items ?? []}
            getRowKey={(r) => r.id}
            onRowClick={(r) => setOpenId(r.id)}
            dimmed={q.isFetching}
            emptyState={<EmptyState icon={Coins} title={list.active ? "No sale matches." : "No sales yet."} />}
          />
          <Pagination
            page={q.data?.page ?? 1}
            limit={q.data?.limit ?? 20}
            total={q.data?.total ?? 0}
            onPageChange={list.setPage}
            onLimitChange={list.setLimit}
          />
        </>
      )}
      {openId ? <RoyaltyEntryDrawer entryId={openId} onClose={() => setOpenId(null)} /> : null}
    </Panel>
  );
}

export function ArtistPayoutsPanel() {
  const list = useListState<Record<string, string | undefined>>({});
  const q = usePayouts(list.params);
  const columns = React.useMemo(() => artistPayoutColumns(), []);
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Payouts"
        description={
          <Tooltip content="Sales still inside their 30-day return window at quarter end are paid the quarter after.">
            <span className="cursor-help">One payout per quarter, once there is something to pay.</span>
          </Tooltip>
        }
      />
      {q.isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={q.data?.items ?? []}
            getRowKey={(r) => r.id}
            dimmed={q.isFetching}
            emptyState={<EmptyState icon={Banknote} title="No payouts yet" description="Payouts are made at the start of each quarter." />}
          />
          <Pagination
            page={q.data?.page ?? 1}
            limit={q.data?.limit ?? 20}
            total={q.data?.total ?? 0}
            onPageChange={list.setPage}
            onLimitChange={list.setLimit}
          />
        </>
      )}
    </Panel>
  );
}
