"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, Info } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useRepriceRoyaltyEntry } from "@/lib/api/hooks";
import {
  REPRICE_ERRORS,
  changeSentences,
  termsLabel,
  touchesPayout,
} from "@/lib/reprice";
import { formatCurrency, humanize, shortId } from "@/lib/format";
import { Badge, Button, Field, Mono, Textarea, toneForStatus } from "@/components/ui/primitives";
import { FormDialog } from "@/components/ui/dialogs";
import { usePayeeNames } from "./entity-pickers";
import type { RepriceLine, RepriceResult } from "@/lib/types";

/**
 * Re-price a sale's royalty (api-reference.md "Re-pricing a sale"): reverse
 * what the wrong rule recorded and record what the right rule gives, in one
 * step. Always previewed first — Re-price is enabled only after a dry run
 * succeeds.
 */
export function RepriceDialog({
  entryId,
  knownPayee,
  onClose,
  onOpenEntry,
}: {
  entryId: string;
  /** The entry's own payee, already named — saves a directory lookup. */
  knownPayee?: { id: string | null; name: string | null };
  onClose: () => void;
  /** Opens another entry (the new one) after a re-price. */
  onOpenEntry?: (id: string) => void;
}) {
  const reprice = useRepriceRoyaltyEntry(entryId);
  const directoryName = usePayeeNames();
  const [reason, setReason] = React.useState("");
  const [preview, setPreview] = React.useState<RepriceResult | null>(null);
  const [error, setError] = React.useState<{ message: string; rules?: boolean; locks?: boolean } | null>(null);
  const [mode, setMode] = React.useState<"preview" | "commit" | null>(null);

  const trimmed = reason.trim();
  const nameOf = (id: string | null) =>
    id === null
      ? null
      : (knownPayee?.id === id ? knownPayee.name : null) ?? directoryName(id) ?? null;

  const fail = (err: unknown) => {
    const known = err instanceof ApiError ? REPRICE_ERRORS[err.code ?? ""] : undefined;
    setError(
      known ?? { message: err instanceof ApiError ? err.friendly : "Something went wrong. Try again." }
    );
    // Whatever the preview said no longer stands: Re-price needs a fresh one.
    setPreview(null);
  };

  const runPreview = () => {
    if (!trimmed) return;
    setError(null);
    setMode("preview");
    reprice.mutate(
      { reason: trimmed, dryRun: true },
      {
        onSuccess: (res) => setPreview(res),
        onError: fail,
        onSettled: () => setMode(null),
      }
    );
  };

  const commit = () => {
    if (!trimmed || !preview) return;
    setError(null);
    setMode("commit");
    reprice.mutate(
      { reason: trimmed, dryRun: false },
      {
        onSuccess: (res) => {
          const newId = res.createdEntryIds[0];
          toast.success(
            res.clawbackEntryIds.length ? "Royalty re-priced. Deducted from next payout." : "Royalty re-priced.",
            newId && onOpenEntry
              ? { action: { label: "View new entry", onClick: () => onOpenEntry(newId) } }
              : undefined
          );
          onClose();
        },
        onError: fail,
        onSettled: () => setMode(null),
      }
    );
  };

  const sentences = preview ? changeSentences(preview.from, preview.to, formatCurrency) : [];
  const paidWarning = preview ? touchesPayout(preview.from) : false;

  return (
    <FormDialog title="Re-price this sale" onClose={onClose} wide>
      <div className="space-y-4 px-4 py-4">
        <p className="text-[12px] leading-relaxed text-[var(--text-2)]">
          Reverses the royalty recorded with the wrong rule and records the one the correct rule gives, in
          one step. Preview it first.
        </p>

        <Field
          label="Reason"
          htmlFor="reprice-reason"
          required
          hint="Required, 1–500 characters. It's kept on the correction for good."
        >
          <Textarea
            id="reprice-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Priced by another drop's rule"
          />
        </Field>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[8px] border border-[rgba(204,92,92,0.3)] bg-[var(--danger-dim)] px-3 py-2.5 text-[12px] text-[var(--text-1)]"
          >
            <AlertTriangle className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[var(--danger)]" aria-hidden />
            <span>
              {error.message}
              {error.rules ? (
                <>
                  {" "}
                  <Link href="/finance/rules" className="font-medium text-[var(--accent-text)] hover:underline">
                    Open the Rules tab
                  </Link>
                </>
              ) : null}
            </span>
          </div>
        ) : null}

        {preview ? (
          <>
            <CompareTable from={preview.from} to={preview.to} nameOf={nameOf} />

            <div className="space-y-1 rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--surface-2)] px-3 py-2.5 text-[12.5px] font-medium text-[var(--text-1)]">
              {sentences.map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>

            {paidWarning ? (
              <p className="flex items-start gap-2 rounded-[8px] border border-[rgba(216,166,52,0.3)] bg-[var(--warning-dim)] px-3 py-2.5 text-[12px] text-[var(--text-1)]">
                <AlertTriangle className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[var(--warning)]" aria-hidden />
                This royalty was already paid or is in a payout. It won&rsquo;t be undone; the difference is
                deducted from the payee&rsquo;s next payout.
              </p>
            ) : null}
          </>
        ) : null}

        <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-[var(--text-3)]">
          <Info className="mt-[1px] h-3.5 w-3.5 shrink-0" aria-hidden />
          All royalty entries for this sold unit are re-priced together, and the sale date and 30-day return
          window stay the same.
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[var(--hairline)] px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={reprice.isPending}>
          Cancel
        </Button>
        <Button
          variant="secondary"
          size="sm"
          loading={mode === "preview"}
          disabled={!trimmed || reprice.isPending}
          onClick={runPreview}
        >
          {preview ? "Preview again" : "Preview"}
        </Button>
        <Button
          variant="danger"
          size="sm"
          loading={mode === "commit"}
          disabled={!preview || !trimmed || reprice.isPending || !!error?.locks}
          onClick={commit}
        >
          Re-price
        </Button>
      </div>
    </FormDialog>
  );
}

function CompareTable({
  from,
  to,
  nameOf,
}: {
  from: RepriceLine[];
  to: RepriceLine[];
  nameOf: (id: string | null) => string | null;
}) {
  const rows = Math.max(from.length, to.length);
  return (
    <div className="overflow-hidden rounded-[8px] border border-[var(--hairline)]">
      <div className="grid grid-cols-2 border-b border-[var(--hairline)] bg-[var(--surface-2)] text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-3)]">
        <p className="px-3 py-2">Now</p>
        <p className="border-l border-[var(--hairline)] px-3 py-2">After re-price</p>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="grid grid-cols-2 border-b border-[var(--hairline)] last:border-b-0">
          <LineCell line={from[i]} nameOf={nameOf} />
          <div className="border-l border-[var(--hairline)]">
            <LineCell line={to[i]} nameOf={nameOf} after />
          </div>
        </div>
      ))}
    </div>
  );
}

function LineCell({
  line,
  nameOf,
  after,
}: {
  line: RepriceLine | undefined;
  nameOf: (id: string | null) => string | null;
  after?: boolean;
}) {
  if (!line) return <p className="px-3 py-2.5 text-[12px] text-[var(--text-3)]">—</p>;
  const name = nameOf(line.payeeId);
  const rows: [string, React.ReactNode][] = [
    [
      "Rule",
      <Link
        key="rule"
        href={`/finance/rules?rule=${line.ruleId}`}
        className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
      >
        <Mono className="text-[10px]">{shortId(line.ruleId)}</Mono>
        <ArrowRight className="h-3 w-3" />
      </Link>,
    ],
    ["Terms", termsLabel(line)],
    [
      "Payee",
      <span key="payee">
        {humanize(line.payeeType)}
        {line.payeeId ? <span className="text-[var(--text-3)]"> · {name ?? shortId(line.payeeId)}</span> : null}
      </span>,
    ],
    ["Amount", <span key="amt" className="tnum font-medium">{formatCurrency(line.amount, line.currency)} {line.currency}</span>],
    [
      "Status",
      <Badge key="st" tone={toneForStatus(after ? "ACCRUED" : line.status)} className="px-1 py-0 text-[10px]">
        {humanize(after ? "ACCRUED" : line.status)}
      </Badge>,
    ],
  ];
  return (
    <dl className="space-y-1 px-3 py-2.5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 text-[12px]">
          <dt className="shrink-0 text-[var(--text-3)]">{k}</dt>
          <dd className="min-w-0 truncate text-right text-[var(--text-1)]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
