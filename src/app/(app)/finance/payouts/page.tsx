"use client";

import * as React from "react";
import { Banknote, Play } from "lucide-react";
import { usePayouts, usePrefetchPayout } from "@/lib/api/hooks";
import { formatCurrency, formatDateTime, formatNumber, humanize } from "@/lib/format";
import { usePageChrome, PageActions } from "@/components/layout/app-shell";
import { usePermissions } from "@/components/layout/authz-provider";
import { Badge, Button, Panel, toneForStatus } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { FilterRow, FilterSelect, useListState } from "@/components/ui/filters";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { PayoutDrawer } from "@/components/finance/payout-drawer";
import { SchedulePayoutsDialog } from "@/components/finance/schedule-payouts-dialog";
import { FINANCE_CURRENCIES, type Payout } from "@/lib/types";
import { FilterPicker } from "@/components/ui/filters";
import { PanelHeader } from "@/components/ui/primitives";
import { ArtistEarningsNote, ArtistPayoutsPanel } from "@/components/finance/artist-earnings";
import { periodOf, periodsIn, waitingByPeriod } from "@/lib/earnings";

const STATUSES = ["SCHEDULED", "APPROVED", "PAID", "FAILED", "CANCELLED"];

/**
 * Payout batches: scheduled, approved, executed or failed.
 *
 * Four separate endpoints stand behind the four verbs because they are four
 * separate acts with different actors and different failure modes. The one
 * worth understanding is `fail`: it releases the batch's entries back to
 * ACCRUED so the next sweep picks them up, because a failed payout must not
 * strand an artist's earnings in a state no job looks at.
 */
export default function PayoutsPage() {
  const perms = usePermissions();
  // Payout rows look the same to an artist and to staff, so the scope decides
  // here: an own-scope reader sees only their own batches, artist-style.
  if (perms.financeScope() === "own") return <ArtistPayouts />;
  return <StaffPayouts />;
}

function ArtistPayouts() {
  usePageChrome({ title: "Payouts", description: "One payout per quarter." });
  return (
    <div className="space-y-4">
      <Panel className="px-4 py-3">
        <ArtistEarningsNote />
      </Panel>
      <ArtistPayoutsPanel />
    </div>
  );
}

function StaffPayouts() {
  const perms = usePermissions();
  const list = useListState<{ status?: string; currency?: string }>({
    status: undefined,
    currency: undefined,
  });

  const [openId, setOpenId] = React.useState<string | null>(null);
  const [scheduling, setScheduling] = React.useState(false);
  const prefetch = usePrefetchPayout();
  const query = usePayouts(list.params);
  // The quarter filter narrows the loaded page: GET /payouts has no period filter.
  const [period, setPeriod] = React.useState<string | undefined>(undefined);
  // Batches the server created that wait for a person to approve them.
  const waiting = usePayouts({ status: "SCHEDULED", page: 1, limit: 100 });
  const waitingPeriods = React.useMemo(() => waitingByPeriod(waiting.data?.items ?? []), [waiting.data]);
  const items = React.useMemo(() => query.data?.items ?? [], [query.data]);
  const periods = React.useMemo(() => periodsIn(items), [items]);
  const rows = React.useMemo(() => (period ? items.filter((p) => periodOf(p) === period) : items), [items, period]);

  const canManage = perms.canManageFinance();

  usePageChrome({
    title: "Payouts",
    description: "Quarterly batches of royalties, from scheduled to paid.",
  });

  const columns = React.useMemo<Column<Payout>[]>(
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
        key: "quarter",
        header: "Quarter",
        cell: (r) =>
          r.periodLabel ? (
            <span className="font-mono text-[12px] text-[var(--text-1)]">{r.periodLabel}</span>
          ) : (
            <span className="text-[11px] text-[var(--text-3)]">Before quarterly</span>
          ),
      },
      {
        key: "amount",
        header: "Amount",
        numeric: true,
        cell: (r) => (
          <span className="font-medium text-[var(--text-1)]">
            {formatCurrency(r.amount, r.currency)}
          </span>
        ),
      },
      {
        key: "entries",
        header: "Entries",
        numeric: true,
        cell: (r) => formatNumber(r.entryCount),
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
        key: "scheduled",
        header: "Scheduled",
        cell: (r) => (
          <span className="tnum text-[12px]">{formatDateTime(r.scheduledAt)}</span>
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
      {
        key: "ref",
        header: "Provider ref",
        cell: (r) =>
          r.gatewayPayoutRef ? (
            <span className="font-mono text-[11px] text-[var(--text-2)]">
              {r.gatewayPayoutRef}
            </span>
          ) : r.failureReason ? (
            <span className="text-[11px] text-[var(--danger)]" title={r.failureReason}>
              {r.failureReason.slice(0, 40)}
              {r.failureReason.length > 40 ? "…" : ""}
            </span>
          ) : (
            <span className="text-[var(--text-3)]">—</span>
          ),
      },
    ],
    []
  );

  return (
    <>
      {canManage ? (
        <PageActions>
          <Button variant="primary" size="sm" onClick={() => setScheduling(true)}>
            <Play className="h-3.5 w-3.5" />
            Run a quarter
          </Button>
        </PageActions>
      ) : null}

      {waitingPeriods.length ? (
        <Panel className="mb-4 overflow-hidden">
          <PanelHeader
            title={`${waiting.data?.total ?? 0} ${(waiting.data?.total ?? 0) === 1 ? "batch is" : "batches are"} waiting for approval`}
            description="Created automatically in the first week of each quarter (or by a manual run). Approve, then execute once the money has moved."
          />
          <div className="flex flex-wrap gap-2 px-4 py-3">
            {waitingPeriods.map(([p, n]) => (
              <Button
                key={p}
                size="sm"
                variant="secondary"
                onClick={() => {
                  list.setFilter("status", "SCHEDULED");
                  setPeriod(p);
                }}
              >
                {p} <Badge tone="warning">{n}</Badge>
              </Button>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel className="overflow-hidden">
        <FilterRow
          onReset={() => {
            list.reset();
            setPeriod(undefined);
          }}
          active={list.active || !!period}
        >
          <FilterSelect
            label="Status"
            value={list.filters.status}
            onChange={(v) => list.setFilter("status", v)}
            options={STATUSES}
            allLabel="All statuses"
          />
          <FilterSelect
            label="Currency"
            value={list.filters.currency}
            onChange={(v) => list.setFilter("currency", v)}
            options={[...FINANCE_CURRENCIES]}
            allLabel="Any"
          />
          <FilterPicker
            label="Quarter"
            value={period}
            onChange={setPeriod}
            options={[...new Set([...(period ? [period] : []), ...periods])].map((p) => ({ value: p, label: p }))}
            allLabel="All on this page"
          />
        </FilterRow>

        {query.isLoading ? (
          <TableSkeleton rows={10} cols={7} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <>
            <DataTable
              columns={columns}
              rows={rows}
              getRowKey={(r) => r.id}
              onRowClick={(r) => setOpenId(r.id)}
              onRowIntent={(r) => prefetch(r.id)}
              dimmed={query.isFetching}
              emptyState={
                <EmptyState
                  icon={Banknote}
                  title="No payout batches yet"
                  description={
                    canManage
                      ? "The server creates each quarter's batches in its first week. Run a quarter by hand to preview or create them now."
                      : "Batches appear here once a quarter's payouts are created."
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
        <PayoutDrawer payoutId={openId} onClose={() => setOpenId(null)} />
      ) : null}
      {scheduling ? (
        <SchedulePayoutsDialog onClose={() => setScheduling(false)} />
      ) : null}
    </>
  );
}
