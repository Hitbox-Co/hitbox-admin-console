"use client";

import * as React from "react";
import { AlertTriangle, ArrowDown, ArrowUp, GripVertical, Package, Plus, Search, X } from "lucide-react";
import { useAdminOrganizations, useDropSearch } from "@/lib/api/hooks";
import {
  BOX_MAX_PARTS,
  BOX_MIXED_ORGS_COPY,
  BOX_PART_MAX_QUANTITY,
  isBox,
  mixedOrganizations,
  moveItem,
  type PartDraft,
} from "@/lib/boxes";
import { cn } from "@/lib/cn";
import { humanize, shortId } from "@/lib/format";
import { Badge, Button, Input, Mono } from "@/components/ui/primitives";

/**
 * The contents of a box: search existing drops, add each once with a
 * quantity from 1 to 5, reorder by drag (or the arrows, for the keyboard).
 *
 * Archived drops are already left out by the list; switched-off drops and
 * boxes are filtered here. Every part shows its organization, and a mix of
 * organizations is warned about before saving — the API refuses it.
 */
export function BoxPartsPicker({
  value,
  onChange,
  problems,
  selfId,
  disabled,
  error,
}: {
  value: PartDraft[];
  onChange: (next: PartDraft[]) => void;
  /** dropId → message, from the API's `details.problems`. */
  problems?: Map<string, string>;
  /** The box being edited: never offered as its own part. */
  selfId?: string;
  disabled?: boolean;
  error?: string;
}) {
  const orgs = useAdminOrganizations();
  const orgName = React.useCallback(
    (id: string | null | undefined) => {
      if (id === undefined) return "Organization not known";
      if (id === null) return "No organization";
      return (orgs.data ?? []).find((o) => o.id === id)?.name ?? shortId(id);
    },
    [orgs.data]
  );

  const [term, setTerm] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(term), 250);
    return () => clearTimeout(t);
  }, [term]);
  const search = useDropSearch(debounced, !disabled);

  const chosen = new Set(value.map((p) => p.dropId));
  const candidates = (search.data?.items ?? []).filter(
    (r) => r.id !== selfId && r.isActive !== false && !isBox(r) && r.status !== "ARCHIVED"
  );
  const full = value.length >= BOX_MAX_PARTS;
  const mixed = mixedOrganizations(value);
  const units = value.reduce((s, p) => s + p.quantity, 0);

  const set = (i: number, patch: Partial<PartDraft>) =>
    onChange(value.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const [dragFrom, setDragFrom] = React.useState<number | null>(null);
  const [dragOver, setDragOver] = React.useState<number | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] font-medium text-[var(--text-1)]">What&rsquo;s in the box</p>
        <span className="tnum text-[11.5px] text-[var(--text-3)]">
          {value.length} drop{value.length === 1 ? "" : "s"} · {units} unit{units === 1 ? "" : "s"} per box
        </span>
      </div>

      {value.length === 0 ? (
        <p className="rounded-[8px] border border-dashed border-[var(--hairline-strong)] px-3 py-4 text-center text-[12px] text-[var(--text-3)]">
          No parts yet. Search for drops below — a box needs at least 2 units in total.
        </p>
      ) : (
        <ol className="space-y-1.5">
          {value.map((p, i) => {
            const problem = problems?.get(p.dropId);
            return (
              <li
                key={p.dropId}
                draggable={!disabled}
                onDragStart={(e) => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (dragFrom === null) return;
                  e.preventDefault();
                  setDragOver(i);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFrom !== null) onChange(moveItem(value, dragFrom, i));
                  setDragFrom(null);
                  setDragOver(null);
                }}
                onDragEnd={() => {
                  setDragFrom(null);
                  setDragOver(null);
                }}
                className={cn(
                  "rounded-[8px] border bg-[var(--surface-2)] px-2 py-2",
                  problem ? "border-[rgba(204,92,92,0.45)]" : "border-[var(--hairline)]",
                  dragOver === i && dragFrom !== i && "border-[var(--accent)]",
                  dragFrom === i && "opacity-50"
                )}
              >
                <div className="flex items-center gap-2">
                  <GripVertical
                    className={cn("h-4 w-4 shrink-0 text-[var(--text-3)]", !disabled && "cursor-grab")}
                    aria-hidden
                  />
                  <PartThumb image={p.image} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-[var(--text-1)]">{p.name}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-3)]">
                      {p.code ? <Mono className="text-[10px]">{p.code}</Mono> : null}
                      <span>{orgName(p.organizationId)}</span>
                    </p>
                  </div>
                  <label className="flex items-center gap-1 text-[11px] text-[var(--text-3)]">
                    <span className="sr-only">Quantity of {p.name}</span>×
                    <select
                      value={p.quantity}
                      disabled={disabled}
                      onChange={(e) => set(i, { quantity: Number(e.target.value) })}
                      className="h-7 rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-1)] px-1.5 text-[12px] text-[var(--text-1)]"
                    >
                      {Array.from({ length: BOX_PART_MAX_QUANTITY }, (_, n) => n + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${p.name} up`}
                    disabled={disabled || i === 0}
                    onClick={() => onChange(moveItem(value, i, i - 1))}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${p.name} down`}
                    disabled={disabled || i === value.length - 1}
                    onClick={() => onChange(moveItem(value, i, i + 1))}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${p.name}`}
                    disabled={disabled}
                    onClick={() => onChange(value.filter((_, j) => j !== i))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {problem ? (
                  <p className="mt-1.5 flex items-start gap-1.5 pl-6 text-[11.5px] text-[var(--danger)]">
                    <AlertTriangle className="mt-[2px] h-3 w-3 shrink-0" aria-hidden />
                    {problem}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      {mixed ? (
        <p className="flex items-start gap-2 rounded-[8px] border border-[rgba(216,166,52,0.3)] bg-[var(--warning-dim)] px-3 py-2 text-[11.5px] text-[var(--text-1)]">
          <AlertTriangle className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[var(--warning)]" aria-hidden />
          {BOX_MIXED_ORGS_COPY} One order is paid to one organization.
        </p>
      ) : null}
      {error ? <p className="text-[11.5px] text-[var(--danger)]">{error}</p> : null}

      <div className="rounded-[8px] border border-[var(--hairline)]">
        <div className="flex items-center gap-2 border-b border-[var(--hairline)] px-2 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" aria-hidden />
          <Input
            aria-label="Search drops to add"
            value={term}
            disabled={disabled || full}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={full ? `A box holds at most ${BOX_MAX_PARTS} different drops` : "Search drops by name or code"}
            className="h-7 border-0 bg-transparent px-1"
          />
        </div>
        <ul className="max-h-56 divide-y divide-[var(--hairline)] overflow-y-auto">
          {search.isLoading ? (
            <li className="px-3 py-2 text-[12px] text-[var(--text-3)]">Searching…</li>
          ) : search.isError ? (
            <li className="px-3 py-2 text-[12px] text-[var(--danger)]">The drop list couldn&rsquo;t be loaded.</li>
          ) : candidates.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-[var(--text-3)]">No drops match.</li>
          ) : (
            candidates.map((r) => {
              const added = chosen.has(r.id);
              return (
                <li key={r.id} className="flex items-center gap-2 px-3 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] text-[var(--text-1)]">{r.name}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-3)]">
                      <Mono className="text-[10px]">{r.groupCode}</Mono>
                      <span>{orgName(r.organizationId)}</span>
                      <Badge className="px-1 py-0 text-[10px]">{humanize(r.status)}</Badge>
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled || added || full}
                    onClick={() =>
                      onChange([
                        ...value,
                        { dropId: r.id, quantity: 1, name: r.name, code: r.groupCode, organizationId: r.organizationId },
                      ])
                    }
                  >
                    {added ? "Added" : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </>
                    )}
                  </Button>
                </li>
              );
            })
          )}
        </ul>
      </div>
      <p className="text-[11px] text-[var(--text-3)]">
        Each drop goes in once — raise its quantity for more. Archived and switched-off drops, and other
        boxes, aren&rsquo;t offered.
      </p>
    </div>
  );
}

export function PartThumb({ image, size = 32 }: { image?: string | null; size?: number }) {
  return image ? (
    // eslint-disable-next-line @next/next/no-img-element -- signed/public media URL, not a static asset
    <img
      src={image}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-[6px] border border-[var(--hairline)] object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      className="flex shrink-0 items-center justify-center rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-3)]"
      style={{ width: size, height: size }}
    >
      <Package className="h-3.5 w-3.5 text-[var(--text-3)]" aria-hidden />
    </span>
  );
}
