"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowRight, Lock, Pencil } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useReplaceBoxParts } from "@/lib/api/hooks";
import {
  BOX_MIXED_ORGS_COPY,
  BOX_PARTS_LOCKED_COPY,
  mixedOrganizations,
  partProblemsById,
  partSizes,
  partsEditable,
  validateParts,
  type PartDraft,
} from "@/lib/boxes";
import { boxCountTiles } from "@/lib/drop-sales";
import { formatNumber } from "@/lib/format";
import { usePermissions } from "@/components/layout/authz-provider";
import { Button, Panel, PanelHeader, Tooltip } from "@/components/ui/primitives";
import { FormDialog } from "@/components/ui/dialogs";
import { BoxPartsPicker, PartThumb } from "./box-parts-picker";
import type { AdminProductDetail } from "@/lib/types";

/** A box's contents: each part with its quantity and sizes, linked to its own drop. */
export function BoxContentsPanel({ product }: { product: AdminProductDetail }) {
  const perms = usePermissions();
  const canWrite = perms.canManageCatalog();
  const canOpenDrop = perms.canOpen("/products/detail");
  const parts = product.parts ?? [];
  const archived = !!product.archivedAt || product.status === "ARCHIVED";
  const editable = partsEditable(product.status) && !archived;
  const [editing, setEditing] = React.useState(false);
  const units = parts.reduce((s, p) => s + p.quantity, 0);

  const editButton = (
    <Button variant="secondary" size="sm" disabled={!editable} onClick={() => setEditing(true)}>
      {editable ? <Pencil className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
      Edit contents
    </Button>
  );

  return (
    <Panel>
      <PanelHeader
        title="Contents"
        description={
          parts.length
            ? `${parts.length} drop${parts.length === 1 ? "" : "s"}, ${units} unit${units === 1 ? "" : "s"} in every box. Each box sold takes these units from the parts' own stock.`
            : "This box has no parts yet."
        }
        action={
          canWrite ? (
            editable ? (
              editButton
            ) : (
              <Tooltip content={BOX_PARTS_LOCKED_COPY}>
                <span className="inline-flex">{editButton}</span>
              </Tooltip>
            )
          ) : null
        }
      />
      {parts.length ? (
        <ul className="divide-y divide-[var(--hairline)]">
          {parts.map((p) => {
            const sizes = partSizes(p.variants);
            const name = <span className="truncate">{p.name}</span>;
            return (
              <li key={p.dropId} className="flex items-center gap-3 px-4 py-2.5">
                <PartThumb image={p.image} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 items-baseline gap-2 text-[13px] font-medium text-[var(--text-1)]">
                    {name}
                    <span className="tnum shrink-0 text-[12px] font-normal text-[var(--text-3)]">×{p.quantity}</span>
                  </p>
                  {sizes ? <p className="text-[11.5px] text-[var(--text-3)]">{sizes}</p> : null}
                </div>
                {canOpenDrop ? (
                  <Link
                    href={`/products/${p.dropId}`}
                    className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--accent-text)] hover:underline"
                  >
                    Open drop
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-4 py-4 text-[12px] text-[var(--text-3)]">
          Add at least 2 units of other drops before submitting it for review.
        </p>
      )}
      {editing ? <EditContentsDialog product={product} onClose={() => setEditing(false)} /> : null}
    </Panel>
  );
}

function EditContentsDialog({ product, onClose }: { product: AdminProductDetail; onClose: () => void }) {
  const replace = useReplaceBoxParts(product.id);
  // The detail doesn't say each part's organization; the box's own is the
  // one they all share, so the known parts start with it.
  const [parts, setParts] = React.useState<PartDraft[]>(() =>
    (product.parts ?? []).map((p) => ({
      dropId: p.dropId,
      quantity: p.quantity,
      name: p.name,
      image: p.image,
      organizationId: product.organizationId,
    }))
  );
  const [problems, setProblems] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | undefined>();

  const save = () => {
    const msg = validateParts(parts) ?? (mixedOrganizations(parts) ? BOX_MIXED_ORGS_COPY : null);
    if (msg) {
      setError(msg);
      return;
    }
    replace.mutate(
      parts.map((p) => ({ dropId: p.dropId, quantity: p.quantity })),
      {
        onSuccess: () => {
          toast.success("Contents saved");
          onClose();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "PRODUCTS_GROUP_PART_INVALID") {
            setProblems(partProblemsById(err.details));
            setError(err.friendly);
            return;
          }
          if (err instanceof ApiError && err.code === "PRODUCTS_GROUP_PARTS_LOCKED") {
            toast.error(BOX_PARTS_LOCKED_COPY);
            onClose();
            return;
          }
          if (err instanceof ApiError && err.status === 422) {
            setError(err.validationSummary ?? err.friendly);
            return;
          }
          setError(err instanceof ApiError ? err.friendly : "Could not save the contents.");
        },
      }
    );
  };

  return (
    <FormDialog title={`Edit contents — ${product.name}`} onClose={onClose} wide>
      <div className="space-y-3 px-4 py-4">
        <BoxPartsPicker
          value={parts}
          onChange={(next) => {
            setParts(next);
            setProblems((prev) => new Map([...prev].filter(([id]) => next.some((p) => p.dropId === id))));
            setError(undefined);
          }}
          problems={problems}
          selfId={product.id}
          disabled={replace.isPending}
          error={error}
        />
        <p className="text-[11px] text-[var(--text-3)]">
          Saving replaces the whole contents. The box&rsquo;s organization and artist are taken again from
          the parts.
        </p>
      </div>
      <div className="flex justify-end gap-2 border-t border-[var(--hairline)] px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={replace.isPending}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" loading={replace.isPending} onClick={save}>
          Save contents
        </Button>
      </div>
    </FormDialog>
  );
}

/** Boxes sold, on hold and left, out of `totalSupply`. */
export function BoxCountsPanel({ product }: { product: AdminProductDetail }) {
  const tiles = boxCountTiles(product.boxes);
  if (tiles.length === 0) return null;
  return (
    <Panel>
      <PanelHeader
        title="Boxes"
        description={
          product.totalSupply > 0
            ? `Out of ${formatNumber(product.totalSupply)} boxes. Each part's own free units can also run out first.`
            : "The number of boxes isn't set — it's needed before publishing."
        }
      />
      <div
        className={`grid gap-2 p-3 ${
          tiles.length === 1 ? "grid-cols-1" : tiles.length === 2 ? "grid-cols-2" : "grid-cols-3"
        }`}
      >
        {tiles.map(([label, value, hint]) => {
          const tile = (
            <div className="rounded-[8px] border border-hairline bg-surface-2 px-2.5 py-2">
              <p className="text-[10.5px] uppercase tracking-wide text-text-3">{label}</p>
              <p className="tnum mt-0.5 text-[15px] font-semibold text-text-1">
                {formatNumber(value)}
              </p>
            </div>
          );
          return hint ? (
            <Tooltip key={label} content={hint}>
              {tile}
            </Tooltip>
          ) : (
            <React.Fragment key={label}>{tile}</React.Fragment>
          );
        })}
      </div>
    </Panel>
  );
}
