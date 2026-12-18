"use client";

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Coins, MoreHorizontal, RefreshCw } from "lucide-react";
import { useRoyaltyEntries, usePrefetchRoyaltyEntry } from "@/lib/api/hooks";
import { formatCurrency, formatDateTime, humanize, shortId } from "@/lib/format";
import { usePageChrome } from "@/components/layout/app-shell";
import { Badge, Mono, Panel, toneForStatus } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { FilterRow, FilterSelect, useListState } from "@/components/ui/filters";
import { ArtistPicker, OrderPicker } from "@/components/finance/entity-pickers";
import { usePermissions } from "@/components/layout/authz-provider";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { RoyaltyEntryDrawer } from "@/components/finance/royalty-entry-drawer";
import { FINANCE_CURRENCIES, type RoyaltyEntry } from "@/lib/types";
import { ArtistEarningsNote, ArtistEntriesPanel } from "@/components/finance/artist-earnings";
import { DEDUCTION_LABEL, artistView, isArtistEntry, isDeduction } from "@/lib/earnings";
import { formatDate } from "@/lib/format";
import { Button, Tooltip } from "@/components/ui/primitives";
import { canRepriceEntry } from "@/lib/reprice";
import { RepriceDialog } from "@/components/finance/reprice-dialog";

const STATUSES = ["ACCRUED", "PENDING_PAYOUT", "PAID", "REVERSED"];
const ENTRY_TYPES = ["ORIGINAL", "ADJUSTMENT"];

/**
 * Every accrual, with the arithmetic that produced it one click away.
 *
 * An `artistId` filter belonging to someone outside the caller's scope
 * returns an empty page rather than a 403: the filter is applied ON TOP OF
 * the scope clause, never in place of it. So this screen offers the filter
 * freely — it cannot be used to widen anything.
 */
export default function RoyaltyEntriesPage() {
  const scopeIsOwn = usePermissions().financeScope() === "own";
  // The same first page the list asks for (same cache entry). An artist's rows
  // carry no `skuId` key: that, not a role name, picks the artist view.
  const probe = useRoyaltyEntries({ page: 1, limit: 20 });
  if (probe.isLoading) return <Panel><TableSkeleton rows={10} cols={6} /></Panel>;
  if (!probe.isError && artistView(probe.data?.items, isArtistEntry, scopeIsOwn)) return <ArtistRoyalties />;
  return <StaffRoyalties />;
}

function ArtistRoyalties() {
  usePageChrome({ title: "Sales", description: "Each sale of yours and your share of it." });
  return (
    <div className="space-y-4">
      <Panel className="px-4 py-3">
        <ArtistEarningsNote />
      </Panel>
      <ArtistEntriesPanel />
    </div>
  );
}

function StaffRoyalties() {
  const list = useListState<{
    status?: string;
    entryType?: string;
    currency?: string;
    orderId?: string;
    artistId?: string;
  }>({
    status: undefined,
    entryType: undefined,
    currency: undefined,
    orderId: undefined,
    artistId: undefined,
  });
  // Pickers read the order list and the artist directory, which need
  // platform-wide reach — hidden rather than offered to answer 403.
  const perms = usePermissions();

  const [openId, setOpenId] = React.useState<string | null>(null);
  const [repriceEntry, setRepriceEntry] = React.useState<RoyaltyEntry | null>(null);
  // Re-price: the same grant as Reverse (payment-royalty:override:global).
  const canOverride = perms.canOverrideRoyalties();
  const prefetch = usePrefetchRoyaltyEntry();
  const query = useRoyaltyEntries(list.params);

  usePageChrome({
    title: "Royalties",
    description: "Every accrual, and the calculation that produced it.",
  });

  const columns = React.useMemo<Column<RoyaltyEntry>[]>(
    () => [
      {
        key: "payee",
        header: "Payee",
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-[var(--text-1)]">
              {r.payee.name ?? humanize(r.payee.type)}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-3)]">
              {humanize(r.payee.type)}
            </p>
          </div>
        ),
      },
      {
        key: "amount",
        header: "Amount",
        numeric: true,
        cell: (r) => (
          <span
            className={
              r.status === "REVERSED"
                ? "text-[var(--text-3)] line-through"
                : isDeduction(r)
                  ? "font-medium text-[var(--danger)]"
                  : "font-medium text-[var(--text-1)]"
            }
          >
            {formatCurrency(r.amount, r.currency)}
          </span>
        ),
      },
      {
        key: "basis",
        header: "Terms",
        cell: (r) => (
          <span className="text-[12px] text-[var(--text-2)]">
            {r.calculation.percentage ? `${r.calculation.percentage}%` : "—"}
            <span className="ml-1.5 text-[var(--text-3)]">
              of {humanize(r.calculation.basis).toLowerCase()}
            </span>
          </span>
        ),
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
        key: "type",
        header: "Type",
        cell: (r) =>
          isDeduction(r) ? (
            <Tooltip content="A return processed after the sale was paid (or a lost dispute). It comes off the payee's next quarterly payout.">
              <span>
                <Badge tone="danger" className="px-1 py-0 text-[10px]">
                  {DEDUCTION_LABEL}
                </Badge>
              </span>
            </Tooltip>
          ) : r.entryType === "ADJUSTMENT" ? (
            <Badge tone="info" className="px-1 py-0 text-[10px]">
              Adjustment
            </Badge>
          ) : (
            <span className="text-[11px] text-[var(--text-3)]">Original</span>
          ),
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
        key: "sale",
        header: "Sale",
        cell: (r) => (
          <span className="tnum text-[12px]">{formatDateTime(r.saleAt ?? r.accruedAt)}</span>
        ),
      },
      {
        key: "payable",
        header: "Payable from",
        cell: (r) => (
          <span className="tnum text-[12px] text-[var(--text-2)]">
            {r.payableFrom ? formatDate(r.payableFrom) : "—"}
          </span>
        ),
      },
      {
        key: "paid",
        header: "Paid",
        cell: (r) => (
          <span className="tnum text-[12px] text-[var(--text-3)]">
            {formatDateTime(r.paidAt)}
          </span>
        ),
      },
      ...(canOverride
        ? ([
            {
              key: "actions",
              header: "",
              cell: (r) =>
                canRepriceEntry(r, canOverride) ? (
                  <RowActions onReprice={() => setRepriceEntry(r)} />
                ) : null,
            },
          ] as Column<RoyaltyEntry>[])
        : []),
    ],
    [canOverride]
  );

  return (
    <>
      <Panel className="overflow-hidden">
        <FilterRow onReset={list.reset} active={list.active}>
          <FilterSelect
            label="Status"
            value={list.filters.status}
            onChange={(v) => list.setFilter("status", v)}
            options={STATUSES}
            allLabel="All statuses"
          />
          <FilterSelect
            label="Type"
            value={list.filters.entryType}
            onChange={(v) => list.setFilter("entryType", v)}
            options={ENTRY_TYPES}
            allLabel="All types"
          />
          <FilterSelect
            label="Currency"
            value={list.filters.currency}
            onChange={(v) => list.setFilter("currency", v)}
            options={[...FINANCE_CURRENCIES]}
            allLabel="Any"
          />
          {perms.reaches("order") ? (
          <OrderPicker
            size="sm"
            aria-label="All orders"
            className="w-[220px]"
            placeholder="All orders"
            value={list.filters.orderId}
            onChange={(v) => list.setFilter("orderId", v)}
          />
          ) : null}
          {perms.reaches("drop") ? (
          <ArtistPicker
            size="sm"
            aria-label="All artists"
            className="w-[220px]"
            placeholder="All artists"
            value={list.filters.artistId}
            onChange={(v) => list.setFilter("artistId", v)}
          />
          ) : null}
        </FilterRow>

        {query.isLoading ? (
          <TableSkeleton rows={10} cols={8} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <>
            <DataTable
              columns={columns}
              rows={query.data?.items ?? []}
              getRowKey={(r) => r.id}
              onRowClick={(r) => setOpenId(r.id)}
              onRowIntent={(r) => prefetch(r.id)}
              dimmed={query.isFetching}
              emptyState={
                <EmptyState
                  icon={Coins}
                  title="No royalty entries match these filters"
                  description={
                    list.active
                      ? "Try clearing the filters. An id outside your scope returns nothing rather than an error."
                      : "A royalty is earned when an order is paid, and becomes payable 30 days later."
                  }
                />
              }
            />
            <Pagination
              page={query.data?.page ?? 1}
              limit={query.data?.limit ?? 20}
              total={query.data?.total ?? 0}
              onPageChange={list.setPage}
              onLimitChange={list.setLimit}
            />
          </>
        )}
      </Panel>

      {openId ? (
        <RoyaltyEntryDrawer entryId={openId} onClose={() => setOpenId(null)} onOpenEntry={setOpenId} />
      ) : null}
      {repriceEntry ? (
        <RepriceDialog
          entryId={repriceEntry.id}
          knownPayee={{
            id: repriceEntry.payee.artistId ?? repriceEntry.payee.organizationId,
            name: repriceEntry.payee.name,
          }}
          onClose={() => setRepriceEntry(null)}
          onOpenEntry={setOpenId}
        />
      ) : null}
    </>
  );
}

/**
 * A row's actions. Clicks stop here: the row itself opens the drawer, and
 * React events from the portaled menu still bubble to it.
 */
function RowActions({ onReprice }: { onReprice: () => void }) {
  return (
    <div onClick={(e) => e.stopPropagation()} className="flex justify-end">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Entry actions">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            onClick={(e) => e.stopPropagation()}
            className="z-[70] min-w-[160px] rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--surface-1)] p-1 shadow-[var(--shadow-3)]"
          >
            <DropdownMenu.Item
              onSelect={onReprice}
              className="flex cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-[var(--text-1)] outline-none data-[highlighted]:bg-[var(--surface-2)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-price…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
