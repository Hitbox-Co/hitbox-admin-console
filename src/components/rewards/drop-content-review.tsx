"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, Crown, Eye, Gift, History, Lock, RefreshCw, ShieldAlert, Users } from "lucide-react";
import { useAdminDropContent, useModerateDropTier } from "@/lib/api/hooks";
import { cn } from "@/lib/cn";
import { formatBytes, formatDateTime, formatNumber } from "@/lib/format";
import { describeSerials } from "@/lib/serials";
import { usePermissions } from "@/components/layout/authz-provider";
import { Badge, Button, Panel, PanelHeader, Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Preview, StatusBadge } from "@/components/artist/collection-reward-tab";
import { ResourceHistory } from "@/components/artist/collection-history";
import { ContentMix } from "./content-mix";
import { ModerationButtons } from "./moderation";
import type { AdminDropContent, AdminDropTier } from "@/lib/types";

/**
 * A drop's content tiers for HitBox review (drop-content.md, admin): every
 * file played or shown inline, holders and opened-by, the lock, and switch
 * off / on, remove / restore. Choosing exclusive units is the panel below it
 * (ExclusiveUnitsPanel).
 *
 * The files are signed links valid for an hour: the query is never cached
 * and is re-read before they expire.
 *
 * `?tier=<bundleId>` opens and scrolls to one tier — the Drop content list
 * links here that way.
 */
export function DropContentReview({ dropId }: { dropId: string }) {
  return (
    <React.Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
      <Review dropId={dropId} />
    </React.Suspense>
  );
}

function Review({ dropId }: { dropId: string }) {
  const q = useAdminDropContent(dropId);
  const focus = useSearchParams().get("tier");

  const tiers = React.useMemo(() => {
    const all = q.data?.tiers ?? [];
    // Regular first, then exclusive; removed ones last.
    return [...all].sort(
      (a, b) =>
        Number(a.removed) - Number(b.removed) ||
        Number(a.tier === "EXCLUSIVE") - Number(b.tier === "EXCLUSIVE")
    );
  }, [q.data]);

  return (
    <Panel id="drop-content" className="overflow-hidden">
      <PanelHeader
        title="Content"
        description="What owners of this drop's units open — review every file and moderate. Regular content opens for any unit; exclusive for the units listed."
        action={
          q.data && tiers.some((t) => t.items.length) ? (
            <Button variant="ghost" size="sm" onClick={() => q.refetch()} loading={q.isFetching}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh links
            </Button>
          ) : undefined
        }
      />
      {q.isLoading ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ) : q.isError || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : tiers.length === 0 ? (
        <EmptyState icon={Gift} title="No content on this drop" description="The artist hasn't added regular or exclusive content yet." />
      ) : (
        <ul className="divide-y divide-[var(--hairline)]">
          {tiers.map((t) => (
            <TierRow key={t.bundleId} tier={t} drop={q.data!.drop} dropId={dropId} focused={t.bundleId === focus} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function TierRow({
  tier: t,
  drop,
  dropId,
  focused,
}: {
  tier: AdminDropTier;
  drop: AdminDropContent["drop"];
  dropId: string;
  focused: boolean;
}) {
  const perms = usePermissions();
  const moderate = useModerateDropTier(dropId);
  const [open, setOpen] = React.useState(focused);
  const [history, setHistory] = React.useState(false);
  const ref = React.useRef<HTMLLIElement>(null);
  const exclusive = t.tier === "EXCLUSIVE";
  const canAudit = perms.canOpen("/activity");

  React.useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focused]);

  const items = [...t.items].sort((a, b) => a.position - b.position);

  return (
    <li ref={ref} id={`tier-${t.bundleId}`} className={cn("scroll-mt-20", focused && "bg-[var(--accent-dim)]/30")}>
      {t.moderation.locked ? (
        <div role="alert" className="mx-4 mt-3 flex items-start gap-2.5 rounded-xl border border-[var(--danger)] bg-[var(--danger-dim)] px-3.5 py-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
          <p className="text-[12.5px]">
            <span className="font-semibold text-[var(--danger)]">
              {t.status === "REMOVED" ? "Removed" : "Switched off"} by HitBox: {t.moderation.reason ?? "no reason recorded"}
            </span>
            <span className="block text-[var(--text-2)]">
              {t.moderation.lockedAt ? `Since ${formatDateTime(t.moderation.lockedAt)}. ` : ""}
              The artist sees this reason and can&rsquo;t switch it on or restore it until staff lift the lock.
            </span>
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-start gap-3 px-4 py-3.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="mt-0.5 text-[var(--text-3)] hover:text-[var(--text-1)]"
          aria-expanded={open}
          aria-label={open ? "Hide files" : "Show files"}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white",
            exclusive ? "bg-gradient-to-br from-[#e0a72e] to-[#c86dd7]" : "bg-gradient-to-br from-[var(--accent)] to-[#c86dd7]"
          )}
        >
          {exclusive ? <Crown className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setOpen((o) => !o)} className="text-left text-[14px] font-semibold text-[var(--text-1)] hover:underline">
              {t.name}
            </button>
            {exclusive ? <Badge tone="warning">Exclusive</Badge> : <Badge tone="neutral">Regular</Badge>}
            <StatusBadge status={t.status} />
            {t.moderation.locked ? (
              <Badge tone="danger">
                <Lock className="h-3 w-3" /> Locked by HitBox
              </Badge>
            ) : null}
          </div>
          {exclusive ? (
            <p className="mt-1 text-[12.5px] text-[var(--text-2)]">
              Opens for <span className="font-mono text-[var(--text-1)]">{describeSerials(t.serialNumbers, drop.totalSupply)}</span>
              <span className="text-[var(--text-3)]"> · {formatNumber(t.serialNumbers.length)} unit{t.serialNumbers.length === 1 ? "" : "s"}</span>
            </p>
          ) : (
            <p className="mt-1 text-[12.5px] text-[var(--text-3)]">Opens for the owner of any unit.</p>
          )}
          {t.description ? (
            <p className="mt-1 max-w-[70ch] whitespace-pre-line text-[12.5px] text-[var(--text-2)]">{t.description}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-2)]">
            <ContentMix counts={t.itemCounts} />
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5 text-[var(--text-3)]" />
              Owned by {formatNumber(t.holders)} buyer{t.holders === 1 ? "" : "s"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Eye className="h-3.5 w-3.5 text-[var(--text-3)]" />
              Opened by {formatNumber(t.openedBy)}
            </span>
            {canAudit ? (
              <button
                type="button"
                onClick={() => setHistory((h) => !h)}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
              >
                <History className="h-3.5 w-3.5" /> {history ? "Hide history" : "History"}
              </button>
            ) : null}
          </div>
        </div>
        <ModerationButtons
          status={t.status}
          locked={t.moderation.locked}
          noun="tier"
          subtitle={`${t.name} · ${drop.name}`}
          run={(action, reason) => moderate.mutateAsync({ bundleId: t.bundleId, action, reason })}
        />
      </div>

      {history && canAudit ? (
        <div className="mx-4 mb-3 overflow-hidden rounded-xl border border-[var(--hairline)]">
          <ResourceHistory resourceType={t.auditTrail.resourceType} resourceId={t.auditTrail.resourceId} />
        </div>
      ) : null}

      {open ? (
        <div className="px-4 pb-4">
          {items.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--hairline-strong)] px-4 py-6 text-center text-[12.5px] text-[var(--text-3)]">
              No files in this tier yet.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map((it, i) => (
                <li key={it.id} className="overflow-hidden rounded-xl border border-[var(--hairline)] bg-[var(--surface-1)]">
                  <div className="[&>div]:w-full [&>div]:rounded-none [&>div]:sm:w-full">
                    <Preview item={it} />
                  </div>
                  <div className="px-3.5 py-3">
                    <p className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-1)]">
                      <span className="tnum text-[11px] text-[var(--text-3)]">{i + 1}</span>
                      <span className="truncate">{it.title}</span>
                    </p>
                    <p className="mt-0.5 truncate text-[11.5px] text-[var(--text-3)]" title={`${it.fileName} · ${it.mimeType}`}>
                      {it.fileName} · {it.mimeType} · {formatBytes(it.sizeBytes)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </li>
  );
}
