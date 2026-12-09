"use client";

import * as React from "react";
import { toast } from "sonner";
import { Info } from "lucide-react";
import { useAdminArtists, useAdminCollections, useAdminMarkets, useProducts } from "@/lib/api/hooks";
import { usePermissions } from "@/components/layout/authz-provider";
import { ArtistPicker, DropPicker } from "@/components/finance/entity-pickers";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Badge, Input, Mono } from "@/components/ui/primitives";
import { discountFailure, TARGET_KIND_LABEL, type DiscountFailure, type MarketInfo } from "@/lib/discounts";
import { shortId } from "@/lib/format";
import { VENDOR_TYPES, type DiscountStatus, type DiscountTarget, type DiscountTargetKind } from "@/lib/types";

/**
 * Pieces shared by the discount screens (discounts-design.md §8). The routes
 * are globalOnly: order:read (platform-wide) to view, order:manage
 * (platform-wide) to change anything. Write controls are hidden without it.
 */

export function useCanManageDiscounts() {
  return usePermissions().can("order", "manage", "global");
}

/** Toasts the server's message with its error code, and returns the parsed failure. */
export function reportDiscountError(err: unknown): DiscountFailure {
  const f = discountFailure(err);
  toast.error(f.message, { description: f.code });
  return f;
}

export const selectCls =
  "h-8 w-full rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[13px] text-[var(--text-1)] disabled:opacity-60";

const STATUS_TONE: Record<DiscountStatus, "neutral" | "positive" | "warning" | "danger"> = {
  DRAFT: "neutral",
  ACTIVE: "positive",
  PAUSED: "warning",
  ARCHIVED: "danger",
};

export function DiscountStatusBadge({ status }: { status: DiscountStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </Badge>
  );
}

/** Markets from GET /admin/markets, as the form needs them. Empty when the list can't be read. */
export function useMarketInfo() {
  const q = useAdminMarkets({ limit: 100 });
  const markets: MarketInfo[] = React.useMemo(
    () =>
      (q.data?.items ?? [])
        .filter((m) => !m.archivedAt)
        .map((m) => ({ id: m.id, currency: m.currency, label: `${m.name} (${m.code} · ${m.currency})` })),
    [q.data]
  );
  const label = React.useCallback(
    (id: string) => markets.find((m) => m.id === id)?.label ?? shortId(id),
    [markets]
  );
  return { markets, label, isLoading: q.isLoading, isError: q.isError };
}

/** Collections have no directory for everyone: the admin monitor needs brand-artist-record:read (global). */
function useCollectionOptions() {
  const allowed = usePermissions().can("brand-artist-record", "read", "global");
  const q = useAdminCollections({ status: "live", limit: 100 }, allowed);
  return { q, allowed };
}

function CollectionPicker(props: { value: string | undefined; onChange: (v: string | undefined) => void; invalid?: boolean }) {
  const { q, allowed } = useCollectionOptions();
  const options: ComboOption[] = React.useMemo(
    () =>
      (q.data?.items ?? []).map((c) => ({ value: c.id, label: c.name, hint: `${c.artist.name} · ${c.publicCode}` })),
    [q.data]
  );
  return (
    <Combobox
      {...props}
      options={options}
      loading={allowed && q.isLoading}
      allowUuid
      placeholder={!allowed || q.isError ? "Collection list unavailable — paste an id" : "Select a collection"}
      searchPlaceholder="Search collections"
      emptyText="No collection matches. Paste its id."
    />
  );
}

/** The picker that suits a target kind; a category is free text with the known values offered. */
export function TargetRefInput({
  kind,
  value,
  onChange,
  invalid,
  listId,
}: {
  kind: DiscountTargetKind;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  listId: string;
}) {
  const set = (v: string | undefined) => onChange(v ?? "");
  if (kind === "PRODUCT") return <DropPicker value={value || undefined} onChange={set} invalid={invalid} />;
  if (kind === "ARTIST") return <ArtistPicker value={value || undefined} onChange={set} invalid={invalid} />;
  if (kind === "COLLECTION") return <CollectionPicker value={value || undefined} onChange={set} invalid={invalid} />;
  return (
    <>
      <Input list={listId} value={value} invalid={invalid} onChange={(e) => onChange(e.target.value)} placeholder="POSTER" />
      <datalist id={listId}>
        {VENDOR_TYPES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </>
  );
}

/** Names for target ids, from the same directories the pickers use; the id when unknown. */
export function useTargetNames() {
  const p = usePermissions();
  const drops = useProducts({ page: 1, limit: 100 });
  const artists = useAdminArtists(undefined, p.reaches("drop"));
  const { q: collections } = useCollectionOptions();
  return React.useCallback(
    (t: DiscountTarget): string | null => {
      if (t.kind === "CATEGORY") return t.targetRef;
      if (t.kind === "PRODUCT") return drops.data?.items.find((d) => d.id === t.targetRef)?.name ?? null;
      if (t.kind === "ARTIST") return artists.data?.find((a) => a.id === t.targetRef)?.name ?? null;
      return collections.data?.items.find((c) => c.id === t.targetRef)?.name ?? null;
    },
    [drops.data, artists.data, collections.data]
  );
}

export function TargetChip({ target, name }: { target: DiscountTarget; name: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 py-0.5 text-[12px]">
      <Badge tone={target.mode === "EXCLUDE" ? "danger" : "info"}>{target.mode === "EXCLUDE" ? "Exclude" : "Include"}</Badge>
      <span className="text-[var(--text-3)]">{TARGET_KIND_LABEL[target.kind]}</span>
      {name ? <span className="text-[var(--text-1)]">{name}</span> : <Mono className="text-[10.5px]">{shortId(target.targetRef)}</Mono>}
    </span>
  );
}

/** The rules a buyer's order follows, as built (discounts-design.md §8.2–8.3). */
export function DiscountRulesHelp() {
  return (
    <div className="flex items-start gap-2 border-b border-[var(--hairline)] bg-[var(--surface-2)] px-4 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-3)]">
      <Info className="mt-[2px] h-3.5 w-3.5 shrink-0" aria-hidden />
      <ul className="list-disc space-y-0.5 pl-4">
        <li>
          <span className="font-medium text-[var(--text-2)]">One coupon code per order.</span> A code marked combinable
          stacks with the combinable automatic offers; a non-combinable code stands alone. Offers apply by priority, each
          on what the previous left (two 10 % give 19 %).
        </li>
        <li>
          Percent discounts come off the tax-inclusive price; the tax on the order is recomputed on the discounted amount.
        </li>
        <li>
          A code is <span className="font-medium text-[var(--text-2)]">reserved</span> when the buyer places the order and
          counts against its limits while the order waits for payment. It is given back if the order fails or expires. A
          refund does <span className="font-medium text-[var(--text-2)]">not</span> give a use back.
        </li>
        <li>The artist&rsquo;s royalty is calculated on the discounted price.</li>
        <li>A discount that would make the whole order free is refused at checkout.</li>
        <li>Free shipping waives the shipping of eligible items only.</li>
      </ul>
    </div>
  );
}
