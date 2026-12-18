"use client";

import Link from "next/link";
import { ChevronRight, Package, Sparkles } from "lucide-react";
import { useProducts } from "@/lib/api/hooks";
import { isBox } from "@/lib/boxes";
import { formatNumber, humanize } from "@/lib/format";
import { Badge, Panel, PanelHeader, Skeleton, toneForStatus } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/states";

/** Where an artist adds regular and exclusive content to one of their drops. */
export const dropContentHref = (dropId: string) => `/artist/drops/${dropId}`;

/** A compact "Manage content" link-button. */
export function ManageContentLink({ dropId, className }: { dropId: string; className?: string }) {
  return (
    <Link
      href={dropContentHref(dropId)}
      className={
        "inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-1)] transition-colors hover:border-[var(--hairline-strong)] " +
        (className ?? "")
      }
    >
      <Sparkles className="h-3 w-3" aria-hidden /> Manage content
    </Link>
  );
}

/**
 * "Add content to your drops" — the artist's drops, each with a way into its
 * content page. Shown to artist logins (the OWN brand-artist-record grant).
 */
export function AddContentToDropsPanel() {
  const q = useProducts({ page: 1, limit: 10 });
  // A box has no content of its own — its parts do.
  const rows = (q.data?.items ?? []).filter((r) => !isBox(r));

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Add content to your drops"
        description="Give every owner of a drop something extra, or give chosen units exclusive content. Pick a drop to start."
      />
      {q.isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-[8px]" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Package} title="No drops yet" description="Once you have a drop, you can add content to it here." />
      ) : (
        <ul className="divide-y divide-[var(--hairline)]">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                href={dropContentHref(r.id)}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--surface-2)]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-[var(--text-1)]">{r.name}</p>
                  <p className="text-[11px] text-[var(--text-3)]">{formatNumber(r.totalSupply)} units</p>
                </div>
                <Badge tone={toneForStatus(r.status)} dot>
                  {humanize(r.status)}
                </Badge>
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-text)]">
                  Manage content <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(q.data?.total ?? 0) > rows.length ? (
        <Link href="/products" className="block border-t border-[var(--hairline)] px-4 py-2.5 text-[12px] text-[var(--text-2)] hover:text-[var(--text-1)]">
          All {formatNumber(q.data!.total)} drops — click one to manage its content →
        </Link>
      ) : null}
    </Panel>
  );
}
