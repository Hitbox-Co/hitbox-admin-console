"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  ArchiveRestore,
  Crown,
  Eye,
  Gift,
  Info,
  Lock,
  Pencil,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ApiError } from "@/lib/api/client";
import {
  dropTierFilesTarget,
  useArtistDropContent,
  useCreateDropContentTier,
  useRemoveDropContentTier,
  useRestoreDropContentTier,
  useUpdateDropContentTier,
} from "@/lib/api/hooks";
import { formatDateTime, formatNumber } from "@/lib/format";
import { describeSerials, formatSerials, parseSerials, serialDiff, serialLabel } from "@/lib/serials";
import { usePageChrome } from "@/components/layout/app-shell";
import { Badge, Button, Field, Input, Panel, Skeleton, Textarea, Tooltip } from "@/components/ui/primitives";
import { useCollectionsLocked } from "@/components/artist/my-collections";
import { ErrorState } from "@/components/ui/states";
import { ConfirmDialog } from "@/components/packing/packing-ui";
import { BOX_NO_CONTENT_COPY, isBox } from "@/lib/boxes";
import {
  RewardFiles,
  Stat,
  StatusBadge,
  Switch,
  rewardContentsSummary,
} from "@/components/artist/collection-reward-tab";
import type {
  ArtistDropContent,
  DropContentClaimedUnit,
  DropContentTier,
  DropContentTierKind,
} from "@/lib/types";

/**
 * A drop's content, from the artist's side (drop-content.md §3).
 *
 *  - REGULAR (at most one): every owner of any unit opens it.
 *  - EXCLUSIVE (up to ten): only owners of the units whose serial numbers it
 *    lists — "#042 comes with the signed video". On top of regular content.
 *
 * "Owner" means owns it now AND has tapped it; access is decided live, so a
 * resale moves it and a refund ends it. A serial can be added to or taken off
 * a tier only while its unit is unclaimed with no owner (or not minted yet):
 * 409 DROP_CONTENT_UNIT_CLAIMED otherwise, with nothing saved.
 */

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.friendly : fallback);

type Drop = ArtistDropContent["drop"];
type Limits = ArtistDropContent["limits"];

export function ArtistDropContentView({ dropId }: { dropId: string }) {
  const q = useArtistDropContent(dropId);
  const [creating, setCreating] = React.useState<DropContentTierKind | null>(null);
  // HitBox archived or deactivated the profile: everything is read-only
  // (writes would answer 403 ARTIST_PROFILE_LOCKED).
  const readOnly = useCollectionsLocked();

  usePageChrome({
    title: q.data ? `${q.data.drop.name} — content` : "Drop content",
    description: "What owners of this drop's units open: regular content for all, exclusive for chosen units.",
  });

  if (q.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-28 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <Panel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Panel>
    );
  }

  const { drop, regular, exclusive, limits } = q.data;
  const exclusiveFull = exclusive.length >= limits.maxExclusiveTiers;

  // A box (group-drops.md) has no content of its own: never offer "Add content".
  if (isBox(drop)) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface-1)] px-4 py-3 text-[12.5px] leading-relaxed text-[var(--text-2)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" aria-hidden />
        {BOX_NO_CONTENT_COPY}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {readOnly ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[var(--warning)] bg-[var(--warning-dim)] px-4 py-3 text-[12.5px] text-[var(--text-1)]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" aria-hidden />
          Your profile is locked. Contact HitBox support.
        </div>
      ) : null}

      <p className="flex items-start gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface-1)] px-4 py-3 text-[12.5px] leading-relaxed text-[var(--text-2)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" aria-hidden />
        <span>
          {drop.name} has {formatNumber(drop.totalSupply)} units. Regular content opens for the owner of
          any unit; exclusive content opens only for the units you list, on top of the regular.
        </span>
      </p>

      {/* Regular ---------------------------------------------------- */}
      <section className="space-y-3">
        <SectionHeading
          title="Regular content"
          hint="One per drop — every owner opens it."
        />
        {regular ? (
          <TierCard tier={regular} drop={drop} limits={limits} readOnly={readOnly} />
        ) : readOnly ? (
          <p className="text-[12.5px] text-[var(--text-3)]">No regular content.</p>
        ) : creating === "REGULAR" ? (
          <Panel className="overflow-hidden">
            <TierForm kind="REGULAR" drop={drop} limits={limits} onDone={() => setCreating(null)} />
          </Panel>
        ) : (
          <EmptyTier
            disabled={creating === "EXCLUSIVE"}
            disabledHint="Finish or cancel the exclusive content you're creating first."
            title="Add content every owner gets"
            body="A making-of video, a track or a poster that the owner of any unit of this drop can open."
            action="Add regular content"
            onAction={() => setCreating("REGULAR")}
          />
        )}
      </section>

      {/* Exclusive -------------------------------------------------- */}
      <section className="space-y-3">
        <SectionHeading
          title="Exclusive content"
          hint={`Only owners of the units you list open it · ${exclusive.length} of ${limits.maxExclusiveTiers} tiers used (removed ones count)`}
          action={
            creating !== "EXCLUSIVE" && !readOnly ? (
              exclusiveFull ? (
                <Tooltip
                  content={`You can have up to ${limits.maxExclusiveTiers}. Restore and reuse a removed one.`}
                >
                  <span>
                    <Button variant="secondary" size="sm" disabled>
                      <Plus className="h-3.5 w-3.5" /> Add exclusive content
                    </Button>
                  </span>
                </Tooltip>
              ) : creating === "REGULAR" ? (
                <Tooltip content="Finish or cancel the regular content you're creating first.">
                  <span>
                    <Button variant="secondary" size="sm" disabled>
                      <Plus className="h-3.5 w-3.5" /> Add exclusive content
                    </Button>
                  </span>
                </Tooltip>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setCreating("EXCLUSIVE")}>
                  <Plus className="h-3.5 w-3.5" /> Add exclusive content
                </Button>
              )
            ) : undefined
          }
        />
        {creating === "EXCLUSIVE" ? (
          <Panel className="overflow-hidden">
            <TierForm kind="EXCLUSIVE" drop={drop} limits={limits} onDone={() => setCreating(null)} />
          </Panel>
        ) : null}
        {exclusive.length === 0 && creating !== "EXCLUSIVE" && readOnly ? (
          <p className="text-[12.5px] text-[var(--text-3)]">No exclusive content.</p>
        ) : exclusive.length === 0 && creating !== "EXCLUSIVE" ? (
          <EmptyTier
            disabled={creating === "REGULAR"}
            disabledHint="Finish or cancel the regular content you're creating first."
            title="No exclusive tiers"
            body={`Give specific units something extra — e.g. ${serialLabel(1, drop.totalSupply)} comes with a signed video the rest don't get.`}
            action="Add exclusive content"
            onAction={() => setCreating("EXCLUSIVE")}
          />
        ) : (
          exclusive.map((t) => <TierCard key={t.id} tier={t} drop={drop} limits={limits} readOnly={readOnly} />)
        )}
      </section>
    </div>
  );
}

function SectionHeading({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">{title}</h2>
        <p className="text-[12px] text-[var(--text-3)]">{hint}</p>
      </div>
      {action}
    </div>
  );
}

function EmptyTier({
  title,
  body,
  action,
  onAction,
  disabled = false,
  disabledHint,
}: {
  title: string;
  body: string;
  action: string;
  onAction: () => void;
  /** Another create form is open — one at a time. */
  disabled?: boolean;
  disabledHint?: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--hairline-strong)] px-6 py-8 text-center">
      <p className="text-[13.5px] font-semibold text-[var(--text-1)]">{title}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-[12.5px] text-[var(--text-3)]">{body}</p>
      <Button
        variant="primary"
        size="sm"
        className="mt-4"
        onClick={onAction}
        disabled={disabled}
        title={disabled ? disabledHint : undefined}
      >
        <Sparkles className="h-3.5 w-3.5" /> {action}
      </Button>
      {disabled && disabledHint ? <p className="mt-2 text-[11.5px] text-[var(--text-3)]">{disabledHint}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One tier                                                            */
/* ------------------------------------------------------------------ */

function TierCard({
  tier: t,
  drop,
  limits,
  readOnly,
}: {
  tier: DropContentTier;
  drop: Drop;
  limits: Limits;
  readOnly: boolean;
}) {
  const update = useUpdateDropContentTier(drop.id);
  const remove = useRemoveDropContentTier(drop.id);
  const restore = useRestoreDropContentTier(drop.id);
  const filesTarget = React.useMemo(() => dropTierFilesTarget(drop.id, t.id), [drop.id, t.id]);
  const [editing, setEditing] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);

  const removed = t.status === "REMOVED";
  const locked = t.moderation?.locked === true;
  const exclusive = t.tier === "EXCLUSIVE";
  const contents = rewardContentsSummary(t.itemCounts);

  const toggle = () =>
    update.mutate(
      { bundleId: t.id, isActive: !t.isActive },
      {
        onSuccess: () => toast.success(t.isActive ? "Paused — hidden from owners" : "Switched on"),
        onError: (err) => toast.error(errText(err, "Could not change it.")),
      }
    );

  return (
    <div className="space-y-3">
      {locked ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border-2 border-[var(--danger)] bg-[var(--danger-dim)] px-4 py-3">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
          <p className="text-[12.5px]">
            <span className="font-semibold text-[var(--danger)]">
              {removed ? "HitBox removed this" : "HitBox switched this off"}: {t.moderation?.reason ?? "no reason given"}
            </span>
            <span className="block text-[var(--text-2)]">
              {t.moderation?.lockedAt ? `Since ${formatDateTime(t.moderation.lockedAt)}. ` : ""}
              Only HitBox can {removed ? "restore it" : "switch it back on"}. You can still rename it and change its files.
            </span>
          </p>
        </div>
      ) : null}

      <div className="relative overflow-hidden rounded-2xl border border-[var(--hairline)] bg-[var(--surface-1)]">
        {editing ? (
          <TierForm
            kind={t.tier}
            drop={drop}
            limits={limits}
            tier={t}
            onDone={() => setEditing(false)}
          />
        ) : (
          <div className="flex flex-wrap items-start gap-4 px-5 py-4">
            <span
              className={
                exclusive
                  ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#e0a72e] to-[#c86dd7] text-white"
                  : "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[#c86dd7] text-white"
              }
            >
              {exclusive ? <Crown className="h-5 w-5" /> : <Gift className="h-5 w-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">{t.name}</h3>
                <StatusBadge status={t.status} />
                {exclusive ? <Badge tone="warning">Exclusive</Badge> : <Badge tone="neutral">Regular</Badge>}
              </div>
              {exclusive ? (
                <p className="mt-1 text-[12.5px] text-[var(--text-1)]">
                  Opens for{" "}
                  <span className="font-medium">{describeSerials(t.serialNumbers, drop.totalSupply)}</span>
                  <span className="text-[var(--text-3)]">
                    {" "}
                    · {formatNumber(t.serialNumbers.length)} unit{t.serialNumbers.length === 1 ? "" : "s"}
                  </span>
                </p>
              ) : null}
              {t.description ? (
                <p className="mt-1 max-w-[70ch] whitespace-pre-line text-[12.5px] text-[var(--text-2)]">{t.description}</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Stat icon={Eye} text={`Opened by ${formatNumber(t.openedBy)}`} />
                {contents ? <Stat icon={Sparkles} text={contents} /> : <Stat icon={Sparkles} text="No files yet" warn />}
              </div>
            </div>
            {readOnly ? null : !removed ? (
              <div className="flex flex-wrap items-center gap-2">
                <Switch
                  checked={t.isActive}
                  onChange={toggle}
                  disabled={update.isPending || (locked && !t.isActive)}
                  label={locked && !t.isActive ? "Locked" : t.isActive ? "On" : "Off"}
                />
                <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
                <Button variant="ghost" size="sm" className="text-[var(--danger)]" onClick={() => setRemoving(true)}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                size="sm"
                loading={restore.isPending}
                disabled={locked}
                title={locked ? "Locked by HitBox — only staff can restore it" : undefined}
                onClick={() =>
                  restore.mutate(t.id, {
                    onSuccess: () => toast.success("Restored, with its files and units"),
                    onError: (err) => toast.error(errText(err, "Could not restore it.")),
                  })
                }
              >
                <ArchiveRestore className="h-3.5 w-3.5" /> Restore
              </Button>
            )}
          </div>
        )}
      </div>

      {!removed ? <RewardFiles items={t.items} target={filesTarget} editable={!readOnly} noun="tier" /> : null}

      <ConfirmDialog
        open={removing}
        title={`Remove “${t.name}”?`}
        body="Nobody opens it while it's removed. Its files and unit list are kept — restore it any time."
        confirmLabel="Remove"
        busy={remove.isPending}
        onCancel={() => setRemoving(false)}
        onConfirm={() =>
          remove.mutate(t.id, {
            onSuccess: () => {
              toast.success("Removed");
              setRemoving(false);
            },
            onError: (err) => {
              toast.error(errText(err, "Could not remove it."));
              setRemoving(false);
            },
          })
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Create / edit                                                       */
/* ------------------------------------------------------------------ */

function TierForm({
  kind,
  drop,
  limits,
  tier,
  onDone,
}: {
  kind: DropContentTierKind;
  drop: Drop;
  limits: Limits;
  /** Undefined creates. */
  tier?: DropContentTier;
  onDone: () => void;
}) {
  const create = useCreateDropContentTier(drop.id);
  const update = useUpdateDropContentTier(drop.id);
  const pending = create.isPending || update.isPending;
  const exclusive = kind === "EXCLUSIVE";

  const [name, setName] = React.useState(tier?.name ?? "");
  const [description, setDescription] = React.useState(tier?.description ?? "");
  const [serialText, setSerialText] = React.useState(tier ? formatSerials(tier.serialNumbers) : "");
  // Off while the artist uploads; they switch it on when it's ready.
  const [hidden, setHidden] = React.useState(true);
  const [errors, setErrors] = React.useState<{ name?: string; serials?: string }>({});
  /** The units the server refused — kept beside the field until the list changes. */
  const [claimed, setClaimed] = React.useState<DropContentClaimedUnit[]>([]);

  const parsed = React.useMemo(
    () => parseSerials(serialText, drop.totalSupply, limits.maxSerialsPerTier),
    [serialText, drop.totalSupply, limits.maxSerialsPerTier]
  );
  const diff = tier ? serialDiff(tier.serialNumbers, parsed.serials) : null;
  const serialsChanged = !!diff && (diff.added.length > 0 || diff.removed.length > 0);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const next: typeof errors = {};
    if (!name.trim()) next.name = "Required.";
    if (exclusive) {
      if (parsed.errors.length) next.serials = parsed.errors.join(" · ");
      else if (parsed.serials.length === 0) next.serials = "List at least one unit.";
    }
    setErrors(next);
    if (Object.keys(next).length) return;

    const onError = (err: unknown) => {
      if (err instanceof ApiError && err.code === "DROP_CONTENT_UNIT_CLAIMED") {
        // Nothing was saved; keep the edit in the form and point at the units.
        const units = ((err.details as { units?: DropContentClaimedUnit[] })?.units ?? []).sort(
          (a, b) => a.serialNumber - b.serialNumber
        );
        setClaimed(units);
        setErrors({ serials: err.message || err.friendly });
        return;
      }
      if (err instanceof ApiError && err.code === "DROP_CONTENT_SERIALS_INVALID") {
        const invalid = (err.details as { invalid?: number[] })?.invalid;
        setErrors({
          serials: invalid?.length
            ? `${invalid.map((n) => serialLabel(n, drop.totalSupply)).join(", ")} can't be used. ${err.friendly}`
            : err.friendly,
        });
        return;
      }
      if (err instanceof ApiError && err.code === "DROP_CONTENT_REGULAR_EXISTS") {
        // The list is re-read on failure, so the existing tier is on screen.
        toast.error("This drop already has regular content");
        onDone();
        return;
      }
      toast.error(errText(err, "Could not save."));
    };

    if (!tier) {
      create.mutate(
        {
          tier: kind,
          name: name.trim(),
          description: description.trim() || undefined,
          ...(hidden ? { isActive: false } : {}),
          ...(exclusive ? { serialNumbers: parsed.serials } : {}),
        },
        {
          onSuccess: () => {
            toast.success(exclusive ? "Exclusive tier created" : "Regular content created");
            onDone();
          },
          onError,
        }
      );
      return;
    }

    // Send only what changed: the lock rule checks changed serials, so a
    // rename of a tier that lists a claimed unit must not resend the list.
    const body = {
      ...(name.trim() !== tier.name ? { name: name.trim() } : {}),
      ...((description.trim() || null) !== (tier.description ?? null)
        ? { description: description.trim() || null }
        : {}),
      ...(exclusive && serialsChanged ? { serialNumbers: parsed.serials } : {}),
    };
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    update.mutate(
      { bundleId: tier.id, ...body },
      {
        onSuccess: () => {
          toast.success("Saved");
          onDone();
        },
        onError,
      }
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4 px-5 py-5">
      <p className="text-[13px] font-semibold text-[var(--text-1)]">
        {tier ? `Edit “${tier.name}”` : exclusive ? "New exclusive tier" : "Regular content"}
      </p>

      <Field label="Name" htmlFor="tier-name" error={errors.name} required>
        <Input
          id="tier-name"
          value={name}
          maxLength={120}
          invalid={!!errors.name}
          onChange={(e) => setName(e.target.value)}
          placeholder={exclusive ? "Signed video" : "Making-of"}
          autoFocus
        />
      </Field>

      <Field label="Description" htmlFor="tier-desc" hint="Shown to owners.">
        <Textarea
          id="tier-desc"
          rows={2}
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>

      {exclusive ? (
        <div className="space-y-2">
          <Field
            label="Units that open it"
            htmlFor="tier-serials"
            error={errors.serials}
            required
            hint={`Serial numbers 1–${drop.totalSupply}, e.g. “1, 7, 40-45”. Up to ${formatNumber(limits.maxSerialsPerTier)}.`}
          >
            <Input
              id="tier-serials"
              value={serialText}
              invalid={!!errors.serials}
              onChange={(e) => {
                setSerialText(e.target.value);
                setClaimed([]);
                setErrors((x) => ({ ...x, serials: undefined }));
              }}
              placeholder="1, 7, 40-45"
              className="font-mono"
            />
          </Field>

          {/* The server's message is above (field error); these are the units it named. */}
          {claimed.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" aria-label="Units that can't be changed">
              {claimed.map((u) => (
                <span
                  key={u.skuId ?? u.serialNumber}
                  className="rounded-full border border-[var(--danger)] bg-[var(--danger-dim)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--danger)]"
                >
                  {serialLabel(u.serialNumber, drop.totalSupply)}
                </span>
              ))}
            </div>
          ) : null}

          {parsed.serials.length > 0 && !parsed.errors.length ? (
            <p className="text-[11.5px] text-[var(--text-2)]">
              {formatNumber(parsed.serials.length)} unit{parsed.serials.length === 1 ? "" : "s"}:{" "}
              {describeSerials(parsed.serials, drop.totalSupply)}
              {diff && serialsChanged ? (
                <span className="text-[var(--text-3)]">
                  {diff.added.length ? ` · adding ${describeSerials(diff.added, drop.totalSupply, 6)}` : ""}
                  {diff.removed.length ? ` · removing ${describeSerials(diff.removed, drop.totalSupply, 6)}` : ""}
                </span>
              ) : null}
            </p>
          ) : null}

        </div>
      ) : null}

      {!tier ? (
        <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-2)]">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(e) => setHidden(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          Keep it off while I add files — switch it on when it&rsquo;s ready
        </label>
      ) : null}

      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" size="sm" loading={pending}>
          {tier ? "Save" : "Create"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
