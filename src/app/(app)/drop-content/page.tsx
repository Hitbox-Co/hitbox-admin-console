"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Crown, Gift, Lock } from "lucide-react";
import { useAdminArtists, useAdminDropContentList } from "@/lib/api/hooks";
import { formatDate } from "@/lib/format";
import { describeSerials } from "@/lib/serials";
import { usePageChrome } from "@/components/layout/app-shell";
import { usePermissions } from "@/components/layout/authz-provider";
import { PageGuard } from "@/components/layout/page-guard";
import { Badge, Panel, Tooltip } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { FilterPicker, FilterRow, SearchInput, useListState } from "@/components/ui/filters";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { StatusBadge } from "@/components/artist/collection-reward-tab";
import { ContentMix } from "@/components/rewards/content-mix";
import type { AdminDropContentFilters, AdminDropContentRow } from "@/lib/types";

/**
 * Drop content — what every artist is putting on their drops, platform-wide
 * (GET /admin/rewards/drop-content). content-unlock:manage at global scope.
 * The list carries no file links; a row opens the drop's Content panel on
 * that tier, where the files are reviewed and moderated.
 */
export default function DropContentPage() {
  return (
    <PageGuard
      can={(p) => p.canOpen("/drop-content")}
      what="Drop content"
      requires="content-unlock:manage (platform-wide)"
    >
      <React.Suspense fallback={<TableSkeleton rows={10} cols={7} />}>
        <DropContentList />
      </React.Suspense>
    </PageGuard>
  );
}

type Filters = { tier?: string; status?: string; artistId?: string; dropId?: string; q?: string };

function DropContentList() {
  usePageChrome({
    title: "Drop content",
    description: "Regular and exclusive content artists attach to their drops — what's on, and what HitBox has locked.",
  });
  const router = useRouter();
  const searchParams = useSearchParams();
  const perms = usePermissions();

  const list = useListState<Filters>({
    tier: searchParams.get("tier") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    artistId: searchParams.get("artistId") ?? undefined,
    dropId: searchParams.get("dropId") ?? undefined,
    q: undefined,
  });
  const [search, setSearch] = React.useState("");
  const { setFilter } = list;
  React.useEffect(() => {
    const t = setTimeout(() => setFilter("q", search.trim() || undefined), 300);
    return () => clearTimeout(t);
  }, [search, setFilter]);

  const query = useAdminDropContentList(list.params as AdminDropContentFilters);
  // The artist directory takes drop:read — offered only when it's readable.
  const artists = useAdminArtists(undefined, perms.canRead("drop"));
  const f = list.filters;

  const columns: Column<AdminDropContentRow>[] = [
    {
      key: "artist",
      header: "Artist",
      cell: (r) => <span className="text-[12.5px] text-[var(--text-2)]">{r.artist?.name ?? "—"}</span>,
    },
    {
      key: "drop",
      header: "Drop",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate text-[12.5px] text-[var(--text-1)]">{r.drop.name}</p>
          <p className="text-[11px] text-[var(--text-3)]">{r.drop.publicCode ?? r.drop.status}</p>
        </div>
      ),
    },
    {
      key: "name",
      header: "Content",
      cell: (r) => (
        <div className="flex min-w-[180px] flex-wrap items-center gap-1.5">
          {r.tier === "EXCLUSIVE" ? (
            <Badge tone="warning">
              <Crown className="h-3 w-3" /> Exclusive
            </Badge>
          ) : (
            <Badge tone="neutral">
              <Gift className="h-3 w-3" /> Regular
            </Badge>
          )}
          <span className="truncate font-medium text-[var(--text-1)]">{r.name}</span>
        </div>
      ),
    },
    {
      key: "units",
      header: "Units",
      cell: (r) =>
        r.tier === "EXCLUSIVE" ? (
          <span className="font-mono text-[11.5px] text-[var(--text-2)]">
            {describeSerials(r.serialNumbers, r.drop.totalSupply, 4)}
          </span>
        ) : (
          <span className="text-[11.5px] text-[var(--text-3)]">Every unit</span>
        ),
    },
    { key: "files", header: "Files", cell: (r) => <ContentMix counts={r.itemCounts} /> },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={r.status} />
          {r.moderation.locked ? (
            <Tooltip content={`Locked by HitBox: ${r.moderation.reason ?? "no reason recorded"}`}>
              <span>
                <Badge tone="danger">
                  <Lock className="h-3 w-3" /> Locked by HitBox
                </Badge>
              </span>
            </Tooltip>
          ) : null}
        </span>
      ),
    },
    {
      key: "updated",
      header: "Updated",
      cell: (r) => <span className="tnum text-[12px] text-[var(--text-3)]">{formatDate(r.updatedAt)}</span>,
    },
  ];

  return (
    <Panel className="min-w-0 overflow-hidden">
      <FilterRow
        active={list.active || Boolean(search)}
        onReset={() => {
          setSearch("");
          list.reset();
          for (const k of ["tier", "status", "artistId", "dropId"] as const) list.setFilter(k, undefined);
        }}
      >
        <SearchInput value={search} onChange={setSearch} placeholder="Content, drop or artist" className="w-[230px]" />
        <FilterPicker
          label="Tier"
          value={f.tier}
          onChange={(v) => list.setFilter("tier", v)}
          options={[
            { value: "REGULAR", label: "Regular" },
            { value: "EXCLUSIVE", label: "Exclusive" },
          ]}
        />
        <FilterPicker
          label="Status"
          value={f.status}
          onChange={(v) => list.setFilter("status", v)}
          options={[
            { value: "ON", label: "On" },
            { value: "OFF", label: "Off" },
            { value: "REMOVED", label: "Removed" },
            { value: "LOCKED", label: "Locked by HitBox" },
          ]}
        />
        {artists.data ? (
          <FilterPicker
            label="Artist"
            value={f.artistId}
            onChange={(v) => list.setFilter("artistId", v)}
            options={artists.data.map((a) => ({ value: a.id, label: a.name }))}
          />
        ) : null}
      </FilterRow>

      {query.isLoading ? (
        <TableSkeleton rows={10} cols={7} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={query.data?.items ?? []}
            getRowKey={(r) => r.bundleId}
            dimmed={query.isFetching}
            onRowClick={(r) => router.push(`/products/${r.drop.id}?tier=${r.bundleId}#drop-content`)}
            rowClassName={(r) =>
              r.moderation.locked ? "bg-[var(--danger-dim)]" : r.status === "REMOVED" ? "opacity-60" : undefined
            }
            emptyState={
              <EmptyState
                icon={Gift}
                title="No drop content matches"
                description={list.active || search ? "Try clearing a filter." : "Content appears here once artists add it to their drops."}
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
  );
}
