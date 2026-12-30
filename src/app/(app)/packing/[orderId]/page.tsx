"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useAdminOrder, useAssignOrderUnit, useOrderUnit } from "@/lib/api/hooks";
import { formatDateTime, humanize } from "@/lib/format";
import {
  buildScanBody,
  findUnit,
  nextWaitingUnit,
  orderSummary,
  packingProgress,
  pickLabel,
} from "@/lib/order-lines";
import { usePageChrome } from "@/components/layout/app-shell";
import { usePermissions } from "@/components/layout/authz-provider";
import { PageGuard } from "@/components/layout/page-guard";
import { Badge, Button, Mono, Panel, PanelHeader, Skeleton, toneForStatus } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/states";
import {
  AvailableUnits,
  ConfirmDialog,
  PackingSlipButton,
  PickCard,
  ProgressMeter,
  ScanErrorCard,
  ScanStation,
  ShipAction,
  StatusFlow,
  UnitsBoard,
  failure,
  success,
  type Feedback,
  type ScanStationHandle,
} from "@/components/packing/packing-ui";
import type { UnitScan } from "@/lib/types";

/**
 * Packing one order (order-unit-assignment-api.md §5, §6; multi-item-orders.md §4b).
 *
 *   PAID ──scan every unit──▶ PROCESSING ──ship──▶ SHIPPED
 *
 * An order can hold several lines and several units; each is scanned on its
 * own. Without a chosen unit a scan goes to the first waiting unit the item
 * fits — the server decides — so a packer can just scan items in any order.
 * Choosing "Scan this one" aims the next scan at a particular unit (unitId).
 * The order stays PAID until the LAST unit is scanned; Ship unlocks only on
 * `readyToShip`.
 *
 * Replacing a packed unit is explicit: "Replace" on that unit, or a confirm
 * after the server refuses a scan with 409 ORDERS_UNIT_ALREADY_ASSIGNED.
 */
export default function PackingDetailPage() {
  return (
    <PageGuard can={(p) => p.canOpen("/packing")} what="Packing" requires="order:read">
      <Route />
    </PageGuard>
  );
}

function Route() {
  const { orderId } = useParams<{ orderId: string }>();
  return <PackingDetail key={orderId} orderId={orderId} />;
}

function scannedText(s: UnitScan) {
  return "tagId" in s && s.tagId ? s.tagId : "skuCode" in s && s.skuCode ? s.skuCode : `#${(s as { serialNumber: number }).serialNumber}`;
}

function PackingDetail({ orderId }: { orderId: string }) {
  const perms = usePermissions();
  const canScan = perms.can("order", "manage");
  const query = useOrderUnit(orderId);
  const order = useAdminOrder(orderId);
  const assign = useAssignOrderUnit(orderId);
  const state = query.data;
  const scanRef = React.useRef<ScanStationHandle>(null);

  const [feedback, setFeedback] = React.useState<Feedback | null>(null);
  /** A waiting unit the packer chose; null = the server's choice. */
  const [targetId, setTargetId] = React.useState<string | null>(null);
  /** An assigned unit being swapped; the next scan replaces it. */
  const [replaceId, setReplaceId] = React.useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = React.useState<string | null>(null);
  /** A scan refused because what it fits is already packed — asks before resending. */
  const [pendingReplace, setPendingReplace] = React.useState<{ scan: UnitScan; unitId: string | null } | null>(null);

  const summary = state ? orderSummary(state) : null;
  usePageChrome({
    title: state ? `Pack ${state.publicCode}` : "Packing",
    description: summary ? summary.name + (summary.moreLines ? ` + ${summary.moreLines} more` : "") : undefined,
  });

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);

  const send = (scan: UnitScan, opts: { unitId: string | null; replace: boolean }) => {
    const label = scannedText(scan);
    assign.mutate(buildScanBody(scan, opts), {
      onSuccess: (s) => {
        setFeedback(success(s, label));
        setPendingReplace(null);
        setReplaceId(null);
        // The chosen unit is filled: back to "any waiting unit".
        if (targetId && findUnit(s, targetId)?.unit.state !== "PROVISIONAL") setTargetId(null);
      },
      onError: (err) => {
        setFeedback(failure(err, label));
        if (err instanceof ApiError && err.code === "ORDERS_UNIT_ALREADY_ASSIGNED" && !opts.replace) {
          setPendingReplace({ scan, unitId: opts.unitId });
        }
        // The order moved under us (another packer, a refund): re-read it.
        if (err instanceof ApiError && (err.code === "ORDERS_ASSIGN_CONFLICT" || (err.code === "ORDERS_UNIT_NOT_FOUND" && opts.unitId))) {
          setTargetId(null);
          setReplaceId(null);
          query.refetch();
        }
        focusScan();
      },
    });
  };

  const onScan = (scan: UnitScan) =>
    send(scan, { unitId: replaceId ?? targetId, replace: Boolean(replaceId) });

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError || !state) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Panel>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Panel>
      </div>
    );
  }

  const progress = packingProgress(state);
  const shipped = state.status === "SHIPPED" || state.status === "DELIVERED";
  const scannable = canScan && state.unitState !== "NONE" && !shipped;
  const replacing = replaceId ? findUnit(state, replaceId) : null;
  const target = replacing ?? findUnit(state, targetId) ?? nextWaitingUnit(state);
  const confirmUnit = findUnit(state, confirmReplace);

  return (
    <div className="space-y-4">
      <BackLink />

      {/* Header */}
      <Panel className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <Mono className="text-[12px]">{state.publicCode}</Mono>
          <span className="text-[13px] font-medium text-[var(--text-1)]">
            {summary?.name}
            {summary?.moreLines ? <span className="font-normal text-[var(--text-3)]"> + {summary.moreLines} more</span> : null}
          </span>
          <Badge tone={toneForStatus(state.status)} dot>
            {humanize(state.status)}
          </Badge>
          <span className="text-[11.5px] text-[var(--text-3)]">placed {formatDateTime(state.placedAt)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {progress.total > 0 ? <ProgressMeter progress={progress} /> : null}
          <StatusFlow status={state.status} />
          {perms.canOpen("/orders") ? (
            <Link
              href={`/orders/${orderId}`}
              className="inline-flex items-center gap-1 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
            >
              Order <ExternalLink className="h-3 w-3" />
            </Link>
          ) : null}
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="min-w-0 space-y-4 xl:col-span-3">
          {state.unitState === "NONE" ? (
            <Panel className="px-4 py-3 text-[13px] text-[var(--text-2)]">
              Nothing to pack — this order holds no stock (unpaid or cancelled).
            </Panel>
          ) : (
            <PickCard target={shipped ? null : target} progress={progress} replacing={Boolean(replacing)} />
          )}

          {scannable && (target || replacing) ? (
            <Panel className="space-y-3 p-4">
              {replacing ? (
                <p className="flex items-center justify-between gap-2 rounded-[8px] bg-[var(--warning-dim)] px-3 py-2 text-[12.5px] text-[var(--text-1)]">
                  <span>
                    <strong>Replacing</strong> <span className="font-mono">{replacing.unit.unit.skuCode}</span> — scan
                    the new item. The current one goes back into stock.
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setReplaceId(null)}>
                    Cancel
                  </Button>
                </p>
              ) : null}
              <ScanStation
                ref={scanRef}
                busy={assign.isPending}
                productCode={target?.line.productCode ?? state.productCode}
                onScan={onScan}
                allowSerial
                placeholder={
                  target && progress.total > 1 && !replacing
                    ? `Scan item ${target.index} of ${progress.total} — ${pickLabel(target.line)}`
                    : undefined
                }
              />
              {feedback?.kind === "error" ? (
                <ScanErrorCard feedback={feedback} expectedLabel={target ? pickLabel(target.line) : state.variantLabel} />
              ) : feedback?.kind === "success" && !progress.complete ? (
                <p role="status" className="rounded-[8px] bg-[var(--positive-dim)] px-3 py-2 text-[12.5px] font-medium text-[var(--positive)]">
                  Scanned {feedback.scanned}. {progress.total - progress.assigned} more to go.
                </p>
              ) : null}
            </Panel>
          ) : !canScan && !progress.complete && state.unitState !== "NONE" ? (
            <Panel className="px-4 py-3 text-[12.5px] text-[var(--text-3)]">
              You can view this order, but your role can&rsquo;t scan or ship it.
            </Panel>
          ) : null}

          <UnitsBoard
            state={state}
            targetId={target && !replacing && target.unit.state === "PROVISIONAL" && targetId ? target.unit.unitId : null}
            replaceId={replaceId}
            canScan={scannable}
            onTarget={(id) => {
              setReplaceId(null);
              setTargetId(id);
              setFeedback(null);
              focusScan();
            }}
            onReplace={(id) => setConfirmReplace(id)}
          />

          {progress.complete ? (
            <div className="flex flex-wrap items-center gap-2">
              <PackingSlipButton state={state} order={order.data} />
            </div>
          ) : state.unitState === "PROVISIONAL" ? (
            <p className="text-[11.5px] text-[var(--text-3)]">
              Checkout is holding placeholder units for this order. Each returns to stock when you scan a
              different matching item — you don&rsquo;t need to find them.
            </p>
          ) : null}
        </div>

        <aside className="min-w-0 space-y-4 xl:col-span-2">
          <Panel className="overflow-hidden">
            <PanelHeader
              title="Ship"
              description={
                state.readyToShip
                  ? "Packed and ready."
                  : shipped
                    ? undefined
                    : progress.total > 1
                      ? `Unlocks once every item is scanned (${progress.assigned} of ${progress.total}).`
                      : "Unlocks after the item is scanned."
              }
            />
            <div className="px-4 py-3">
              {canScan ? (
                <ShipAction orderId={orderId} readyToShip={state.readyToShip} status={state.status} />
              ) : (
                <p className="text-[12px] text-[var(--text-3)]">Your role can&rsquo;t ship orders.</p>
              )}
            </div>
          </Panel>

          {scannable && target ? (
            <AvailableUnits
              state={state}
              target={target}
              busy={assign.isPending}
              onPick={(skuCode) =>
                send({ skuCode }, { unitId: replaceId ?? target.unit.unitId ?? null, replace: Boolean(replaceId) })
              }
            />
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={!!confirmReplace}
        title="Replace this packed item?"
        body={
          <>
            The next scan swaps <span className="font-mono">{confirmUnit?.unit.unit.skuCode}</span>
            {confirmUnit ? ` (${pickLabel(confirmUnit.line)})` : ""} for the item you scan. The current one goes
            back into stock — take it out of the parcel.
          </>
        }
        confirmLabel="Scan replacement"
        onCancel={() => {
          setConfirmReplace(null);
          scanRef.current?.focus();
        }}
        onConfirm={() => {
          setReplaceId(confirmReplace);
          setTargetId(null);
          setConfirmReplace(null);
          setFeedback(null);
          focusScan();
        }}
      />

      <ConfirmDialog
        open={!!pendingReplace}
        title={progress.total > 1 ? "Those items are already packed" : "This order is already packed"}
        body={
          <>
            {pendingReplace?.unitId
              ? "The unit you chose is already packed."
              : progress.total > 1
                ? "Every unit this item fits is already packed."
                : "It already has a packed item."}{" "}
            Replace {pendingReplace?.unitId || progress.total === 1 ? "it" : "the first of them"} with the item you just
            scanned? The current one goes back into stock.
          </>
        }
        confirmLabel="Replace it"
        busy={assign.isPending}
        onCancel={() => {
          setPendingReplace(null);
          scanRef.current?.focus();
        }}
        onConfirm={() => {
          if (pendingReplace) send(pendingReplace.scan, { unitId: pendingReplace.unitId, replace: true });
        }}
      />
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/packing"
      className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-3)] transition-colors hover:text-[var(--text-1)]"
    >
      <ArrowLeft className="h-3.5 w-3.5" />
      Packing queue
    </Link>
  );
}
