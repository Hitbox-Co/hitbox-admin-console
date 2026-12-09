"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button, Tooltip } from "@/components/ui/primitives";

/**
 * Dialog and form chrome shared by the setup screens (shipping, discounts):
 * confirm and form dialogs, banners, switches and check rows.
 */

/** Disabled with a reason for read-only staff: wraps the control in a tooltip. */
export function Gated({ allowed, hint, children }: { allowed: boolean; hint: string; children: React.ReactElement }) {
  if (allowed) return children;
  return (
    <Tooltip content={hint}>
      <span className="inline-flex">{children}</span>
    </Tooltip>
  );
}

export function Banner({ tone = "danger", children }: { tone?: "danger" | "warning"; children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-[8px] border px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-1)]",
        tone === "danger"
          ? "border-[rgba(204,92,92,0.25)] bg-[var(--danger-dim)]"
          : "border-[rgba(216,166,52,0.3)] bg-[var(--warning-dim)]"
      )}
    >
      <AlertTriangle
        className={cn("mt-[2px] h-3.5 w-3.5 shrink-0", tone === "danger" ? "text-[var(--danger)]" : "text-[var(--warning)]")}
        aria-hidden
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function ReadOnly({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] uppercase tracking-wide text-[var(--text-3)]">{label}</dt>
      <dd className="truncate text-[var(--text-1)]">{children}</dd>
    </div>
  );
}

export function ActiveSwitch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        on ? "bg-[var(--positive)]" : "bg-[var(--surface-3)]"
      )}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
          on ? "translate-x-[18px]" : "translate-x-0.5"
        )}
      />
    </button>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-[var(--accent)]"
      />
      {label}
    </label>
  );
}

/**
 * Confirm dialog. `tone="danger"` paints it red for what can't be undone;
 * `confirmLabel={null}` leaves only Close (a refusal to explain).
 */
export function ActionDialog({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
  tone = "default",
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirmLabel: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  tone?: "default" | "danger";
}) {
  const danger = tone === "danger";
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && !busy && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="rx-overlay fixed inset-0 z-[60] bg-[rgba(0,0,0,0.5)]" />
        <Dialog.Content
          className={cn(
            "rx-content rx-anchored fixed left-1/2 top-1/2 z-[60] w-[min(460px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[12px] border bg-[var(--surface-1)] p-4 shadow-[var(--shadow-3)]",
            danger ? "border-[rgba(204,92,92,0.45)]" : "border-[var(--hairline-strong)]"
          )}
        >
          <Dialog.Title
            className={cn("flex items-center gap-2 text-[15px] font-semibold", danger ? "text-[var(--danger)]" : "text-[var(--text-1)]")}
          >
            {danger ? <AlertTriangle className="h-4 w-4" aria-hidden /> : null}
            {title}
          </Dialog.Title>
          <Dialog.Description asChild>
            <div className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-2)]">{body}</div>
          </Dialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
              {confirmLabel ? "Cancel" : "Close"}
            </Button>
            {confirmLabel ? (
              <Button variant={danger ? "danger" : "primary"} size="sm" loading={busy} onClick={onConfirm} autoFocus={!danger}>
                {confirmLabel}
              </Button>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** `wide` for long forms (a discount); the default suits a short one. */
export function FormDialog({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="rx-overlay fixed inset-0 z-[60] bg-[rgba(0,0,0,0.5)]" />
        <Dialog.Content
          className={cn(
            "rx-content rx-anchored fixed left-1/2 top-1/2 z-[60] flex max-h-[min(90dvh,760px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--surface-1)] shadow-[var(--shadow-3)]",
            wide ? "w-[min(760px,calc(100vw-32px))]" : "w-[min(520px,calc(100vw-32px))]"
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3.5">
            <Dialog.Title className="text-[14px] font-semibold text-[var(--text-1)]">{title}</Dialog.Title>
            <Dialog.Description className="sr-only">{title}</Dialog.Description>
            <Dialog.Close asChild>
              <Button variant="ghost" size="sm" aria-label="Close">
                <X className="h-3.5 w-3.5" />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Check({
  checked,
  onChange,
  label,
  help,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  help: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex items-start gap-2.5 rounded-[8px] border border-[var(--hairline)] bg-[var(--surface-2)] px-3 py-2.5",
        disabled && "opacity-60"
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
      />
      <span>
        <span className="block text-[12.5px] font-medium text-[var(--text-1)]">{label}</span>
        <span className="block text-[11.5px] leading-relaxed text-[var(--text-3)]">{help}</span>
      </span>
    </label>
  );
}

export function DialogButtons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <Button type="submit" variant="primary" size="sm" loading={busy}>
        {label}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
