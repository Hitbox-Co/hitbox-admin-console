"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, CreditCard, ExternalLink, RotateCcw, Undo2, X } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useOrderUnit, useRequestRefund } from "@/lib/api/hooks";
import { blockedCopy, buildRefundRequest, lineMoney, pricedLines, refundCap } from "@/lib/order-lines";
import { formatCurrency, formatDateTime, humanize } from "@/lib/format";
import { cn } from "@/lib/cn";
import { usePermissions } from "@/components/layout/authz-provider";
import { Badge, Button, Field, Input, Panel, PanelHeader, Textarea, Tooltip, toneForStatus } from "@/components/ui/primitives";
import { GatewayStatusChip } from "@/components/payments/gateway-status-chip";
import type { AdminOrderDetail, LineMoneySummary, OrderMoneySummary, RefundReasonCode } from "@/lib/types";

/**
 * The order's money: what was charged, collected and given back, every
 * payment attempt, every refund — and the Refund button
 * (order-payments-and-refunds-api.md §2, §3, §14).
 *
 * Two server fields mean nothing here re-implements a business rule:
 * `money.canRequestRefund` / `refundBlockedReason` decide the button, and
 * each refund's own page drives its workflow from `allowedActions`.
 *
 * `money`, `payments` and `refunds` arrive only with payment-royalty:read;
 * without it the card is absent, not empty.
 */

export const REFUND_REASONS: { value: RefundReasonCode; label: string; noReturn?: boolean }[] = [
  { value: "DEFECTIVE_ITEM", label: "Defective item" },
  { value: "DEFECTIVE_TAG", label: "Defective NFC tag" },
  { value: "NOT_AS_DESCRIBED", label: "Not as described" },
  { value: "NOT_DELIVERED", label: "Not delivered", noReturn: true },
  { value: "DUPLICATE_CHARGE", label: "Duplicate charge", noReturn: true },
  { value: "BUYER_CHANGED_MIND", label: "Buyer changed their mind" },
  { value: "FRAUDULENT_CHARGE", label: "Fraudulent charge", noReturn: true },
  { value: "OTHER", label: "Other" },
];

const STRIPE = "https://dashboard.stripe.com";

function stripeLink(ref: string | null | undefined) {
  if (!ref) return null;
  if (ref.startsWith("pi_") || ref.startsWith("ch_")) return `${STRIPE}/payments/${ref}`;
  if (ref.startsWith("re_")) return `${STRIPE}/refunds/${ref}`;
  return null;
}

/** Statuses an order can be refunded from (§3, ORDER_NOT_REFUNDABLE). */
const REFUNDABLE_STATUSES = new Set(["PAID", "PROCESSING", "SHIPPED", "DELIVERED"]);

export function OrderMoneyPanel({ order }: { order: AdminOrderDetail }) {
  const perms = usePermissions();
  const canOpenRefunds = perms.canOpen("/payments/refunds");
  const money = order.money;
  const payments = order.payments ?? [];
  const refunds = order.refunds ?? [];
  const [requesting, setRequesting] = React.useState(false);
  // Refunds are per line: name the line on an order with several.
  const lineName = (id: string | null | undefined) => {
    if (!id || !order.lines || order.lines.length < 2) return null;
    const l = order.lines.find((x) => x.id === id);
    return l ? `Line ${l.position}: ${l.product.name}` : null;
  };

  // Without payment-royalty:read nothing money-shaped is sent. A caller who
  // may still refund (order:refund:global) gets the button on its own.
  const canRefundBlind =
    !money && perms.hasAction("order", "refund", "global") && REFUNDABLE_STATUSES.has(order.status);
  if (!money && !order.payments && !order.refunds) {
    return canRefundBlind ? (
      <Panel className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-[12.5px] text-[var(--text-2)]">
          Refunds — amounts are hidden from your role, but you can raise one for the buyer.
        </p>
        <Button variant="secondary" size="sm" onClick={() => setRequesting(true)}>
          <RotateCcw className="h-3.5 w-3.5" />
          Refund
        </Button>
        {requesting ? <RequestRefundDialog order={order} onClose={() => setRequesting(false)} /> : null}
      </Panel>
    ) : null;
  }

  const currency = money?.currency ?? order.currency ?? payments[0]?.currency ?? "USD";
  const fmt = (v: string) => formatCurrency(v, currency);

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Payments & refunds"
        description={order.paidAt ? `Paid ${formatDateTime(order.paidAt)}` : "Not paid yet."}
        action={money ? <RefundButton money={money} onRequest={() => setRequesting(true)} /> : null}
      />

      {money ? (
        <>
          <dl className="grid grid-cols-2 divide-[var(--hairline)] border-b border-[var(--hairline)] sm:grid-cols-4 sm:divide-x">
            {(
              [
                ["Charged", money.charged, "What the buyer was charged."],
                ["Paid", money.paid, "Succeeded payments only."],
                ["Refunded", money.refunded, "Processed refunds — money actually given back."],
                ["Refundable", money.refundable, "The most a new refund may ask for."],
              ] as const
            ).map(([k, v, help]) => (
              <Tooltip key={k} content={help}>
                <div className="cursor-help px-4 py-3">
                  <dt className="text-[11px] text-[var(--text-3)]">{k}</dt>
                  <dd
                    className={cn(
                      "tnum text-[17px] font-semibold tracking-[-0.01em]",
                      k === "Refunded" && Number(v) > 0 ? "text-[var(--info)]" : "text-[var(--text-1)]"
                    )}
                  >
                    {fmt(v)}
                  </dd>
                </div>
              </Tooltip>
            ))}
          </dl>
          {Number(money.refundFailed ?? 0) > 0 ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 border-b border-[var(--danger)] bg-[var(--danger-dim)] px-4 py-2.5 text-[12.5px] text-[var(--text-1)]">
              <AlertTriangle className="h-4 w-4 text-[var(--danger)]" aria-hidden />
              <strong className="font-semibold text-[var(--danger)]">
                A refund of {fmt(money.refundFailed ?? "0")} failed at Stripe — the buyer has not been paid back.
              </strong>
              <span className="text-[var(--text-2)]">Contact the buyer and pay them another way.</span>
            </p>
          ) : null}
          {Number(money.refundInProgress) > 0 ? (
            <p className="flex flex-wrap items-center gap-2 border-b border-[var(--hairline)] bg-[var(--warning-dim)] px-4 py-2 text-[12px] text-[var(--text-2)]">
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--warning)]" aria-hidden />
              A refund of <strong className="font-medium text-[var(--text-1)]">{fmt(money.refundInProgress)}</strong> is in
              progress.
              {money.openRefundId && canOpenRefunds ? (
                <Link
                  href={`/payments/refunds/${money.openRefundId}`}
                  className="ml-auto inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                >
                  View refund <ArrowRight className="h-3 w-3" />
                </Link>
              ) : null}
            </p>
          ) : null}
        </>
      ) : null}

      {/* Payment attempts */}
      <Section title="Payments" count={payments.length}>
        {payments.length === 0 ? (
          <Empty>No payment attempts recorded yet.</Empty>
        ) : (
          payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <Icon kind="payment" />
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--text-1)]">
                    <Badge tone={toneForStatus(p.status)} dot>
                      {humanize(p.status)}
                    </Badge>
                    {p.needsReview ? (
                      <Badge tone="warning" className="px-1 py-0 text-[10px]">
                        Needs review
                      </Badge>
                    ) : p.reviewedAt ? (
                      <Tooltip content={p.reviewNote ?? "Reviewed"}>
                        <span>
                          <Badge tone="neutral" className="px-1 py-0 text-[10px]">Reviewed</Badge>
                        </span>
                      </Tooltip>
                    ) : null}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--text-3)]">
                    {p.gateway ? humanize(p.gateway) : "—"} · {formatDateTime(p.createdAt)}
                    {p.gatewayRef ? <StripeRef value={p.gatewayRef} /> : null}
                  </p>
                  {p.failureReason ? (
                    <p className="mt-0.5 text-[11.5px] text-[var(--danger)]">{p.failureReason}</p>
                  ) : null}
                </div>
              </div>
              <span className="tnum text-[13px] font-medium text-[var(--text-1)]">
                {formatCurrency(p.amount, p.currency)}
              </span>
            </li>
          ))
        )}
      </Section>

      {/* Refunds */}
      <Section title="Refunds" count={refunds.length}>
        {refunds.length === 0 ? (
          <Empty>No refunds on this order.</Empty>
        ) : (
          refunds.map((r) => {
            const body = (
              <>
                <div className="flex min-w-0 items-start gap-2.5">
                  <Icon kind="refund" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--text-1)]">
                      <Badge tone={toneForStatus(r.status)} dot>
                        {humanize(r.status)}
                      </Badge>
                      <span>{humanize(r.reasonCode ?? "")}</span>
                      {lineName(r.orderLineId) ? (
                        <span className="text-[11px] text-[var(--text-3)]">
                          · {lineName(r.orderLineId)}
                          {r.quantity ? ` · ${r.quantity} unit${r.quantity === 1 ? "" : "s"} back` : ""}
                        </span>
                      ) : null}
                      <GatewayStatusChip
                        status={r.gatewayStatus}
                        reason={r.gatewayFailureReason}
                        processed={r.status === "PROCESSED"}
                      />
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--text-3)]">
                      Requested {formatDateTime(r.createdAt)}
                      {r.processedAt ? ` · paid back ${formatDateTime(r.processedAt)}` : ""}
                      {r.gatewayRefundId ? <StripeRef value={r.gatewayRefundId} /> : null}
                    </p>
                    {r.rejectionReason ? (
                      <p className="mt-0.5 text-[11.5px] text-[var(--danger)]">Rejected: {r.rejectionReason}</p>
                    ) : null}
                  </div>
                </div>
                <span className="flex items-center gap-2">
                  <span className="tnum text-[13px] font-medium text-[var(--info)]">
                    −{formatCurrency(r.amount, r.currency)}
                  </span>
                  {canOpenRefunds ? <ArrowRight className="h-3.5 w-3.5 text-[var(--text-3)]" /> : null}
                </span>
              </>
            );
            return (
              <li key={r.id}>
                {canOpenRefunds ? (
                  <Link
                    href={`/payments/refunds/${r.id}`}
                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--surface-2)]"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5">{body}</div>
                )}
              </li>
            );
          })
        )}
      </Section>

      {requesting ? <RequestRefundDialog order={order} onClose={() => setRequesting(false)} /> : null}
    </Panel>
  );
}

/** The Refund button, from canRequestRefund / refundBlockedReason (§3). */
function RefundButton({ money, onRequest }: { money: OrderMoneySummary; onRequest: () => void }) {
  if (money.canRequestRefund) {
    return (
      <Button variant="secondary" size="sm" onClick={onRequest}>
        <RotateCcw className="h-3.5 w-3.5" />
        Refund
      </Button>
    );
  }
  switch (money.refundBlockedReason) {
    case "NO_PERMISSION":
      return null;
    case "REFUND_IN_PROGRESS":
      return money.openRefundId ? (
        <Button asChild variant="secondary" size="sm">
          <Link href={`/payments/refunds/${money.openRefundId}`}>
            View refund in progress
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      ) : null;
    case "FULLY_REFUNDED":
      return <Badge tone="info">Fully refunded</Badge>;
    case "ORDER_NOT_REFUNDABLE":
      return (
        <Tooltip content="Only paid, processing, shipped or delivered orders can be refunded.">
          <span>
            <Button variant="secondary" size="sm" disabled>
              <RotateCcw className="h-3.5 w-3.5" />
              Refund
            </Button>
          </span>
        </Tooltip>
      );
    default:
      return null;
  }
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <div className="border-b border-[var(--hairline)] last:border-b-0">
      <p className="px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">
        {title} {count ? <span className="normal-case tracking-normal">· {count}</span> : null}
      </p>
      <ul className="divide-y divide-[var(--hairline)]">{children}</ul>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="px-4 py-3 text-[12px] text-[var(--text-3)]">{children}</li>;
}

function Icon({ kind }: { kind: "payment" | "refund" }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
        kind === "refund" ? "bg-[var(--info-dim)] text-[var(--info)]" : "bg-[var(--surface-3)] text-[var(--text-2)]"
      )}
    >
      {kind === "refund" ? <Undo2 className="h-3.5 w-3.5" /> : <CreditCard className="h-3.5 w-3.5" />}
    </span>
  );
}

/** A gateway reference, linked to the Stripe dashboard when recognisable. */
export function StripeRef({ value }: { value: string }) {
  const href = stripeLink(value);
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-0.5 font-mono text-[10.5px] text-[var(--accent-text)] hover:underline"
    >
      {value}
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  ) : (
    <span className="font-mono text-[10.5px]">{value}</span>
  );
}

/* ------------------------------------------------------------------ */
/* Request a refund — POST /refunds                                    */
/* ------------------------------------------------------------------ */

export interface RefundPreset {
  title?: string;
  description?: string;
  reasonCode?: RefundReasonCode;
  reason?: string;
  physicalReturnRequired?: boolean;
}

interface LineChoice {
  id: string;
  position: number;
  label: string;
  sub: string | null;
  quantity: number;
  /** From money.lines; null when amounts are hidden. */
  money: LineMoneySummary | null;
}

/**
 * The lines a refund can be raised against. Priced lines come with money
 * access; without it the packing state still names each line (no amounts).
 */
function useLineChoices(order: AdminOrderDetail): LineChoice[] {
  const priced = pricedLines(order);
  const packing = useOrderUnit(priced ? undefined : order.id);
  if (priced) {
    return priced.map((l) => ({
      id: l.id,
      position: l.position,
      label: l.product.name,
      sub: l.product.code,
      quantity: l.quantity,
      money: lineMoney(order.money, l.id),
    }));
  }
  return (packing.data?.lines ?? [])
    .filter((l) => l.lineId)
    .map((l) => ({
      id: l.lineId,
      position: l.position,
      label: l.productName,
      sub: l.variantLabel,
      quantity: l.quantity,
      money: null,
    }));
}

/**
 * POST /refunds (order-payments-and-refunds-api.md §6.1; multi-item-orders.md).
 *
 * A refund is against ONE line. With several lines the operator picks one;
 * each shows its own balance and whether it can take a refund (one open
 * refund blocks that line only). The amount defaults to the line's balance
 * and can never exceed it — or what the order has left — in this form.
 * `quantity` says how many of the line's units come back; left empty, the
 * server decides (all on a full refund or a confirmed return, none on a
 * goodwill refund of part of the price).
 */
export function RequestRefundDialog({
  order,
  onClose,
  preset,
}: {
  order: AdminOrderDetail;
  onClose: () => void;
  /** e.g. Cancel & refund: no return, "Cancelled before packing". */
  preset?: RefundPreset;
}) {
  const router = useRouter();
  const perms = usePermissions();
  const request = useRequestRefund();
  const money = order.money;
  const currency = money?.currency ?? order.currency ?? "";
  const choices = useLineChoices(order);
  const multiLine = choices.length > 1;
  const windowClosed = money?.returnWindowOpen === false;

  const [lineId, setLineId] = React.useState<string | null>(null);
  // A single-line order needs no choice; with several, nothing is preselected.
  const line = (lineId ? choices.find((c) => c.id === lineId) : null) ?? (multiLine ? null : choices[0] ?? null);

  const [reasonCode, setReasonCode] = React.useState<RefundReasonCode>(preset?.reasonCode ?? "DEFECTIVE_ITEM");
  const [reason, setReason] = React.useState(preset?.reason ?? "");
  const [partial, setPartial] = React.useState(false);
  const [amount, setAmount] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [returnRequired, setReturnRequired] = React.useState(
    windowClosed ? false : preset?.physicalReturnRequired ?? true
  );
  const [touchedReturn, setTouchedReturn] = React.useState(preset?.physicalReturnRequired !== undefined);
  const [errors, setErrors] = React.useState<Partial<Record<"line" | "reason" | "amount" | "quantity", string>>>({});

  const cap = refundCap(money, line?.id ?? null);
  const fmtCap = cap !== null ? formatCurrency(cap.toFixed(2), currency) : null;
  const lineBlocked = line?.money && !line.money.canRequestRefund ? line.money : null;

  const pickReason = (code: RefundReasonCode) => {
    setReasonCode(code);
    // Nothing to send back for these — unless the operator chose otherwise.
    if (!touchedReturn && !windowClosed) setReturnRequired(!REFUND_REASONS.find((r) => r.value === code)?.noReturn);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (request.isPending || lineBlocked) return;
    const built = buildRefundRequest({
      orderId: order.id,
      orderLineId: line?.id ?? null,
      multiLine,
      reasonCode,
      reason,
      amount: partial ? amount : "",
      quantity,
      lineQuantity: line?.quantity ?? null,
      physicalReturnRequired: windowClosed ? false : returnRequired,
      cap,
    });
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    request.mutate(built.body, {
      onSuccess: (r) => {
        toast.success(`Refund of ${formatCurrency(r.amount, r.currency)} requested`);
        onClose();
        if (perms.canOpen("/payments/refunds")) router.push(`/payments/refunds/${r.id}`);
      },
      onError: (err) => {
        if (!(err instanceof ApiError)) {
          toast.error("Could not request the refund.");
          return;
        }
        switch (err.code) {
          case "PAYMENTS_AMOUNT_EXCEEDS_CAPTURE": {
            const d = (err.details ?? {}) as { orderAmount?: string; alreadyRefunded?: string };
            setErrors({
              amount:
                d.orderAmount && d.alreadyRefunded
                  ? `Charged ${d.orderAmount}, already refunded ${d.alreadyRefunded} — that's more than is left.`
                  : err.friendly,
            });
            return;
          }
          case "PAYMENTS_REFUND_AMOUNT_INVALID":
            setErrors({ amount: err.friendly });
            return;
          case "PAYMENTS_REFUND_QUANTITY_INVALID":
            setErrors({ quantity: err.friendly });
            return;
          case "PAYMENTS_ORDER_LINE_REQUIRED":
          case "PAYMENTS_ORDER_LINE_NOT_FOUND":
            setErrors({ line: err.friendly });
            return;
        }
        if (err.status === 422) setErrors(err.fieldErrors);
        toast.error(err.validationSummary ?? err.friendly);
      },
    });
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="rx-overlay fixed inset-0 z-[60] bg-[rgba(0,0,0,0.5)]" />
        <Dialog.Content className="rx-content rx-anchored fixed left-1/2 top-1/2 z-[60] flex max-h-[min(90dvh,760px)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--surface-1)] shadow-[var(--shadow-3)]">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3.5">
            <div>
              <Dialog.Title className="text-[14px] font-semibold text-[var(--text-1)]">
                {preset?.title ?? (multiLine ? "Refund a line of this order" : "Refund this order")}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[12px] text-[var(--text-3)]">
                {multiLine ? `${choices.length} lines` : line?.label ?? order.productName}
                {money ? ` · ${formatCurrency(money.refundable, currency)} refundable on the order` : ""}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" size="sm" aria-label="Close">
                <X className="h-3.5 w-3.5" />
              </Button>
            </Dialog.Close>
          </div>

          <form onSubmit={submit} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {preset?.description ? (
              <p className="rounded-[8px] bg-[var(--surface-2)] px-3 py-2 text-[12px] leading-relaxed text-[var(--text-2)]">
                {preset.description}
              </p>
            ) : null}

            {multiLine ? (
              <Field label="Line" required error={errors.line} hint="A refund is against one line. Other lines are not affected.">
                <div
                  role="radiogroup"
                  aria-label="Order line"
                  className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[8px] border border-[var(--hairline)]"
                >
                  {choices.map((c) => {
                    const blocked = Boolean(c.money && !c.money.canRequestRefund);
                    const selected = line?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={blocked}
                        onClick={() => {
                          setLineId(c.id);
                          setQuantity("");
                          setErrors((x) => ({ ...x, line: undefined, amount: undefined, quantity: undefined }));
                        }}
                        className={cn(
                          "flex w-full items-start justify-between gap-3 px-3 py-2 text-left transition-colors",
                          selected ? "bg-[var(--accent-dim)]" : "hover:bg-[var(--surface-2)]",
                          blocked && "cursor-not-allowed opacity-60 hover:bg-transparent"
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[12.5px] font-medium text-[var(--text-1)]">
                            {c.label} <span className="font-normal text-[var(--text-3)]">× {c.quantity}</span>
                          </span>
                          <span className="block text-[11px] text-[var(--text-3)]">
                            Line {c.position}
                            {c.sub ? ` · ${c.sub}` : ""}
                            {blocked && c.money ? ` · ${blockedCopy(c.money.refundBlockedReason)}` : ""}
                          </span>
                        </span>
                        {c.money ? (
                          <span className="tnum shrink-0 text-right text-[11.5px]">
                            <span className="block text-[var(--text-1)]">{formatCurrency(c.money.refundable, currency)}</span>
                            <span className="block text-[var(--text-3)]">of {formatCurrency(c.money.charged, currency)}</span>
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </Field>
            ) : null}

            {lineBlocked ? (
              <p
                role="alert"
                className="flex flex-wrap items-center gap-2 rounded-[8px] bg-[var(--warning-dim)] px-3 py-2 text-[12px] text-[var(--text-1)]"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-[var(--warning)]" aria-hidden />
                {blockedCopy(lineBlocked.refundBlockedReason)}
                {lineBlocked.openRefundId && perms.canOpen("/payments/refunds") ? (
                  <Link
                    href={`/payments/refunds/${lineBlocked.openRefundId}`}
                    className="ml-auto text-[var(--accent-text)] hover:underline"
                  >
                    View refund
                  </Link>
                ) : null}
              </p>
            ) : null}

            <Field label="Reason" htmlFor="rf-code" required>
              <select
                id="rf-code"
                value={reasonCode}
                onChange={(e) => pickReason(e.target.value as RefundReasonCode)}
                className="h-8 w-full rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[13px] text-[var(--text-1)]"
              >
                {REFUND_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Details" htmlFor="rf-reason" required error={errors.reason} hint="On the record. 1–1000 characters.">
              <Textarea
                id="rf-reason"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Print peeled after the first wash — photos in the support ticket."
                autoFocus={!multiLine}
              />
            </Field>

            <div className="space-y-2">
              <div className="flex gap-1" role="radiogroup" aria-label="Refund amount">
                {[false, true].map((p) => (
                  <button
                    key={String(p)}
                    type="button"
                    role="radio"
                    aria-checked={partial === p}
                    onClick={() => setPartial(p)}
                    className={cn(
                      "pressable h-7 rounded-[6px] px-2.5 text-[12px] transition-colors",
                      partial === p
                        ? "bg-[var(--surface-3)] font-medium text-[var(--text-1)]"
                        : "text-[var(--text-3)] hover:text-[var(--text-2)]"
                    )}
                  >
                    {p ? "Partial amount" : `${multiLine ? "Whole line" : "Full refund"}${fmtCap ? ` · ${fmtCap}` : ""}`}
                  </button>
                ))}
              </div>
              {partial ? (
                <Field
                  label={`Amount${currency ? ` (${currency})` : ""}`}
                  htmlFor="rf-amount"
                  error={errors.amount}
                  hint={fmtCap ? `Up to ${fmtCap}${multiLine ? " on this line" : ""}.` : undefined}
                >
                  <Input
                    id="rf-amount"
                    inputMode="decimal"
                    value={amount}
                    invalid={!!errors.amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                    placeholder="500.00"
                  />
                </Field>
              ) : null}
              <p className="text-[11.5px] leading-relaxed text-[var(--text-3)]">
                The order becomes Refunded only once everything it was charged is refunded; until then it keeps its
                status and shows the amount refunded.
              </p>
            </div>

            {line && line.quantity > 1 ? (
              <Field
                label="Units coming back"
                htmlFor="rf-qty"
                error={errors.quantity}
                hint={`Optional, 1–${Math.min(5, line.quantity)}. Empty: all of the line's units on a full refund or a confirmed return, none on a partial goodwill refund. Royalty is reversed only for the units taken back.`}
              >
                <Input
                  id="rf-qty"
                  inputMode="numeric"
                  value={quantity}
                  invalid={!!errors.quantity}
                  onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))}
                  placeholder="All"
                  className="w-24"
                />
              </Field>
            ) : null}

            <label
              className={cn(
                "flex items-start gap-2.5 rounded-[8px] border border-[var(--hairline)] bg-[var(--surface-2)] px-3 py-2.5",
                windowClosed && "opacity-70"
              )}
            >
              <input
                type="checkbox"
                checked={windowClosed ? false : returnRequired}
                disabled={windowClosed}
                onChange={(e) => {
                  setReturnRequired(e.target.checked);
                  setTouchedReturn(true);
                }}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span>
                <span className="block text-[12.5px] font-medium text-[var(--text-1)]">Item must be returned</span>
                <span className="block text-[11.5px] leading-relaxed text-[var(--text-3)]">
                  {windowClosed
                    ? `Return window closed${money?.returnWindowEndsAt ? ` on ${formatDateTime(money.returnWindowEndsAt)}` : ""} — a refund can still be made with nothing sent back.`
                    : returnRequired
                      ? "Money moves only after the item is back and its tag condition is recorded."
                      : "Nothing to send back — e.g. not delivered or a duplicate charge."}
                </span>
              </span>
            </label>

            {errors.amount && !partial ? <p className="text-[11px] text-[var(--danger)]">{errors.amount}</p> : null}

            <div className="flex items-center gap-2 pt-1">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={request.isPending}
                disabled={Boolean(lineBlocked) || (multiLine && !line) || (cap !== null && cap <= 0)}
              >
                Request refund
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              {multiLine && !line ? <span className="text-[11.5px] text-[var(--text-3)]">Choose a line first.</span> : null}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
