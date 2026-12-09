"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Tag } from "lucide-react";
import { useDiscounts } from "@/lib/api/hooks";
import { discountValueLabel, windowState } from "@/lib/discounts";
import { formatDateTime } from "@/lib/format";
import type { Discount, DiscountStatus } from "@/lib/types";
import { Badge, Button, Mono, Panel } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { FilterRow, FilterSelect, SearchInput, useListState } from "@/components/ui/filters";
import { PageActions } from "@/components/layout/app-shell";
import { DiscountFormDialog } from "./discount-form";
import { DiscountRulesHelp, DiscountStatusBadge, useCanManageDiscounts } from "./discount-shared";

const STATUSES: DiscountStatus[] = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"];
const TYPE_LABEL = { PERCENTAGE: "Percentage", FIXED_AMOUNT: "Fixed amount", FREE_SHIPPING: "Free shipping" } as const;

/** GET /admin/discounts: newest first, filtered by status and a name / campaign-key search. */
export function DiscountList() {
  const router = useRouter();
  const canManage = useCanManageDiscounts();
  const list = useListState<{ status: string | undefined }>({ status: undefined });
  const [search, setSearch] = React.useState("");
  const q = useDeferred(search.trim());
  const query = useDiscounts({
    status: list.filters.status as DiscountStatus | undefined,
    q: q || undefined,
    page: list.page,
    limit: list.limit,
  });
  const [creating, setCreating] = React.useState(false);

  const columns: Column<Discount>[] = [
    {
      key: "name",
      header: "Name",
      cell: (d) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-[var(--text-1)]">{d.name}</p>
          <Mono className="text-[10.5px]">{d.campaignKey}</Mono>
        </div>
      ),
    },
    { key: "type", header: "Type", cell: (d) => TYPE_LABEL[d.type] },
    { key: "value", header: "Value", cell: (d) => <span className="tnum">{discountValueLabel(d)}</span> },
    { key: "status", header: "Status", cell: (d) => <DiscountStatusBadge status={d.status} /> },
    {
      key: "window",
      header: "Window",
      cell: (d) => {
        const w = windowState(d);
        return (
          <div className="text-[12px]">
            <p>
              {d.startsAt ? formatDateTime(d.startsAt) : "Any time"} → {d.endsAt ? formatDateTime(d.endsAt) : "no end"}
            </p>
            {w !== "open" ? <p className="text-[11px] text-[var(--text-3)]">{w === "upcoming" ? "Not started" : "Ended"}</p> : null}
          </div>
        );
      },
    },
    {
      key: "auto",
      header: "Automatic",
      cell: (d) => (d.isAutomatic ? <Badge tone="accent">Automatic</Badge> : <span className="text-[var(--text-3)]">Code</span>),
    },
    { key: "priority", header: "Priority", numeric: true, cell: (d) => d.priority },
  ];

  return (
    <>
      {canManage ? (
        <PageActions>
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" />
            New discount
          </Button>
        </PageActions>
      ) : null}
      <Panel>
        <DiscountRulesHelp />
        <FilterRow
          active={list.active || !!search}
          onReset={() => {
            list.reset();
            setSearch("");
          }}
        >
          <SearchInput value={search} onChange={(v) => (setSearch(v), list.setPage(1))} placeholder="Name or campaign key" className="w-[240px]" />
          <FilterSelect label="Status" value={list.filters.status} onChange={(v) => list.setFilter("status", v)} options={STATUSES} />
        </FilterRow>
        {query.isLoading ? (
          <TableSkeleton rows={6} cols={7} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <>
            <DataTable
              columns={columns}
              rows={query.data?.items ?? []}
              getRowKey={(d) => d.id}
              onRowClick={(d) => router.push(`/discounts/${d.id}`)}
              dimmed={query.isFetching}
              emptyState={
                <EmptyState
                  icon={Tag}
                  title={list.active || q ? "No discount matches." : "No discounts yet."}
                  description={canManage ? "Create one, then add coupon codes to it (or make it automatic)." : undefined}
                />
              }
            />
            <Pagination
              page={list.page}
              limit={list.limit}
              total={query.data?.total ?? 0}
              onPageChange={list.setPage}
              onLimitChange={list.setLimit}
            />
          </>
        )}
      </Panel>
      {creating ? (
        <DiscountFormDialog discount={null} onClose={() => setCreating(false)} onCreated={(d) => router.push(`/discounts/${d.id}`)} />
      ) : null}
    </>
  );
}

/** The search text after the operator stops typing for a moment. */
function useDeferred(value: string, ms = 300) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
