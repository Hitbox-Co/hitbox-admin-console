"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { ArchiveRestore, Power, PowerOff, Trash2, X } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { Button, Field, Textarea } from "@/components/ui/primitives";
import type { CollectionRewardStatus, RewardModerationAction } from "@/lib/types";

/**
 * HitBox moderation for anything with ON / OFF / REMOVED and a lock:
 * collection rewards (admin-rewards-api.md) and drop content tiers
 * (drop-content.md). Switch off and remove need a reason the artist sees;
 * switch on and restore lift a HitBox lock only — what the artist did
 * themselves is theirs to undo (409 CONTENT_REWARD_NOT_MODERATED).
 */

/** Which buttons make sense for this state. */
export function moderationActions(status: CollectionRewardStatus, locked: boolean): RewardModerationAction[] {
  const out: RewardModerationAction[] = [];
  if (locked && status === "OFF") out.push("switch-on");
  if (locked && status === "REMOVED") out.push("restore");
  if (status === "ON") out.push("switch-off");
  if (status !== "REMOVED") out.push("remove");
  return out;
}

export type ModerationNoun = "reward" | "tier";

interface ActionCopy {
  label: string;
  title: string;
  body: string;
  reasonRequired: boolean;
  danger: boolean;
  icon: typeof Power;
  done: string;
}

function copyFor(action: RewardModerationAction, noun: ModerationNoun): ActionCopy {
  const who = noun === "reward" ? "Fans" : "Owners";
  const Noun = noun === "reward" ? "Reward" : "Content";
  switch (action) {
    case "switch-off":
      return {
        label: "Switch off",
        title: `Switch this ${noun} off?`,
        body: `${who} can't open it${noun === "reward" ? " and nobody new unlocks it" : ""}. It's locked: the artist can still fix the files, but only staff can switch it back on. Nothing is deleted.`,
        reasonRequired: true,
        danger: true,
        icon: PowerOff,
        done: `${Noun} switched off and locked`,
      };
    case "remove":
      return {
        label: "Remove",
        title: `Remove this ${noun}?`,
        body: `It's taken down and locked. Its files${noun === "reward" ? " and fans' unlocks" : " and units"} are kept, so restoring brings it all back.`,
        reasonRequired: true,
        danger: true,
        icon: Trash2,
        done: `${Noun} removed and locked`,
      };
    case "switch-on":
      return {
        label: "Switch on",
        title: `Switch this ${noun} back on?`,
        body: `The lock is lifted and ${who.toLowerCase()} can open it again.`,
        reasonRequired: false,
        danger: false,
        icon: Power,
        done: `${Noun} switched on`,
      };
    case "restore":
      return {
        label: "Restore",
        title: `Restore this ${noun}?`,
        body: "The removal and lock are lifted. If HitBox had also switched it off, it comes back off — but unlocked, so the artist can switch it on.",
        reasonRequired: false,
        danger: false,
        icon: ArchiveRestore,
        done: `${Noun} restored`,
      };
  }
}

/** Codes where the screen was simply behind the server — the caller re-reads. */
const STALE = new Set(["CONTENT_REWARD_STATE_UNCHANGED", "DROP_CONTENT_NOT_ARCHIVED"]);

export function ModerationButtons({
  status,
  locked,
  noun,
  subtitle,
  run,
}: {
  status: CollectionRewardStatus;
  locked: boolean;
  noun: ModerationNoun;
  /** Under the dialog title, e.g. "Signed poster · Kaze Tee". */
  subtitle: string;
  /** Resolves with the new state; the caller's mutation updates the cache. */
  run: (action: RewardModerationAction, reason?: string) => Promise<unknown>;
}) {
  const [pending, setPending] = React.useState<RewardModerationAction | null>(null);
  const actions = moderationActions(status, locked);
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a) => {
        const c = copyFor(a, noun);
        return (
          <Button
            key={a}
            variant={c.danger ? (a === "remove" ? "ghost" : "danger") : "primary"}
            size="sm"
            className={a === "remove" ? "text-[var(--danger)]" : undefined}
            onClick={() => setPending(a)}
          >
            <c.icon className="h-3.5 w-3.5" /> {c.label}
          </Button>
        );
      })}
      {pending ? (
        <ModerationDialog
          copy={copyFor(pending, noun)}
          subtitle={subtitle}
          onRun={(reason) => run(pending, reason)}
          onClose={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}

function ModerationDialog({
  copy: c,
  subtitle,
  onRun,
  onClose,
}: {
  copy: ActionCopy;
  subtitle: string;
  onRun: (reason?: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = reason.trim();
    if (c.reasonRequired && !text) {
      setError("A reason is required — the artist sees it.");
      return;
    }
    setBusy(true);
    try {
      await onRun(text || undefined);
      toast.success(c.done);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && STALE.has(err.code)) {
        // Already in that state: the screen was behind. It has been re-read.
        toast.info("It had already changed — the screen is up to date now.");
        onClose();
        return;
      }
      // 409s carry the precise wording — shown as returned.
      setError(err instanceof ApiError ? err.friendly : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="rx-overlay fixed inset-0 z-[60] bg-[rgba(0,0,0,0.55)] backdrop-blur-[2px]" />
        <Dialog.Content className="rx-content rx-anchored fixed left-1/2 top-1/2 z-[60] w-[min(460px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[14px] border border-[var(--hairline-strong)] bg-[var(--surface-1)] shadow-[var(--shadow-3)]">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3.5">
            <div>
              <Dialog.Title className="text-[14.5px] font-semibold text-[var(--text-1)]">{c.title}</Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[12px] text-[var(--text-3)]">{subtitle}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </Dialog.Close>
          </div>
          <form onSubmit={submit} className="space-y-4 px-4 py-4">
            <p className="text-[12.5px] leading-relaxed text-[var(--text-2)]">{c.body}</p>
            <Field
              label={c.reasonRequired ? "Reason (shown to the artist)" : "Reason (optional)"}
              htmlFor="mod-reason"
              required={c.reasonRequired}
              error={error ?? undefined}
              hint={`${reason.length}/500 · kept in the audit trail`}
            >
              <Textarea
                id="mod-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
                placeholder={
                  c.reasonRequired
                    ? "e.g. The video contains copyrighted music. Replace it and contact support."
                    : "e.g. Reviewed: the music was replaced."
                }
                autoFocus
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={c.danger ? "danger" : "primary"}
                size="sm"
                loading={busy}
                disabled={c.reasonRequired && !reason.trim()}
              >
                {c.label}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
