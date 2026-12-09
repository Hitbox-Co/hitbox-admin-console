"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Archive, ArrowLeft, Copy, Download, KeyRound, Pencil, Plus, Receipt } from "lucide-react";
import {
  useArchiveDiscount,
  useCreateCoupons,
  useDiscount,
  useDiscountCoupons,
  useDiscountRedemptions,
  useUpdateCoupon,
} from "@/lib/api/hooks";
import { cn } from "@/lib/cn";
import {
  EMPTY_COUPON_FORM,
  MAX_BULK_CODES,
  REDEMPTION_HELP,
  STATUS_HELP,
  buildCouponCreate,
  buildCouponUpdate,
  codesCsv,
  couponEditForm,
  couponVisibility,
  effectivePublic,
  discountValueLabel,
  formatMinor,
  windowState,
  type CodeMode,
  type CouponCreateForm,
  type CouponEditForm,
  type DiscountFailure,
  type FieldErrors,
} from "@/lib/discounts";
import { formatDateTime, formatNumber, shortId } from "@/lib/format";
import type { Coupon, CouponRedemption, DiscountDetail, RedemptionStatus } from "@/lib/types";
import { usePermissions } from "@/components/layout/authz-provider";
import { PageActions, usePageChrome } from "@/components/layout/app-shell";
import { Badge, Button, Field, Input, Mono, Panel, PanelHeader, Segmented, Textarea, Tooltip } from "@/components/ui/primitives";
import { DataTable, Pagination, type Column } from "@/components/ui/table";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { FilterRow, FilterSelect, SearchInput, useListState } from "@/components/ui/filters";
import { ActionDialog, ActiveSwitch, Banner, DialogButtons, FormDialog, ReadOnly } from "@/components/ui/dialogs";
import { DiscountFormDialog } from "./discount-form";
import {
  DiscountRulesHelp,
  DiscountStatusBadge,
  TargetChip,
  reportDiscountError,
  useCanManageDiscounts,
  useMarketInfo,
  useTargetNames,
} from "./discount-shared";

/** GET /admin/discounts/:id with its usage, then its codes and redemptions. */
export function DiscountDetailView({ discountId }: { discountId: string }) {
  const q = useDiscount(discountId);
  usePageChrome({ title: q.data?.name ?? "Discount", description: "A discount, its coupon codes and who used them." });
  if (q.isLoading) return <TableSkeleton rows={6} cols={4} />;
  if (q.isError || !q.data) {
    return (
      <Panel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Panel>
    );
  }
  return <Loaded discount={q.data} />;
}

type Tab = "codes" | "redemptions";

function Loaded({ discount: d }: { discount: DiscountDetail }) {
  const canManage = useCanManageDiscounts();
  const archived = d.status === "ARCHIVED";
  const writable = canManage && !archived;
  const { label: marketLabel } = useMarketInfo();
  const targetName = useTargetNames();
  const archive = useArchiveDiscount();
  const [editing, setEditing] = React.useState(false);
  const [confirmArchive, setConfirmArchive] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>("codes");
  const w = windowState(d);
  // Usage is summed by the server across every order's currency; label it plainly.
  const oneCurrency = d.markets.length > 0 && new Set(d.markets.map((m) => m.currency).filter(Boolean)).size === 1;
  const usageCurrency = oneCurrency ? d.markets.find((m) => m.currency)?.currency : null;

  return (
    <div className="space-y-4">
      <Link href="/discounts" className="inline-flex items-center gap-1 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]">
        <ArrowLeft className="h-3.5 w-3.5" />
        All discounts
      </Link>
      {writable ? (
        <PageActions>
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </Button>
          <Button size="sm" variant="danger" onClick={() => setConfirmArchive(true)}>
            <Archive className="h-3.5 w-3.5" />
            Archive
          </Button>
        </PageActions>
      ) : null}

      {archived ? <Banner tone="warning">Archived: read-only. Every code of this discount has stopped working.</Banner> : null}

      <Panel>
        <PanelHeader
          title={
            <span className="flex items-center gap-2">
              {d.name}
              <DiscountStatusBadge status={d.status} />
              {d.isAutomatic ? <Badge tone="accent">Automatic</Badge> : null}
            </span>
          }
          description={
            <>
              <Mono>{d.campaignKey}</Mono> · {STATUS_HELP[d.status]}
              {d.description ? <span className="block">{d.description}</span> : null}
            </>
          }
        />
        <dl className="grid gap-x-6 gap-y-3 px-4 py-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
          <ReadOnly label="Takes off">{discountValueLabel(d)}</ReadOnly>
          <ReadOnly label="Minimum order">{d.minOrderMinor == null ? "None" : formatMinor(d.minOrderMinor)}</ReadOnly>
          <ReadOnly label="Window">
            {d.startsAt ? formatDateTime(d.startsAt) : "Any time"} → {d.endsAt ? formatDateTime(d.endsAt) : "no end"}
            {w !== "open" ? ` (${w === "upcoming" ? "not started" : "ended"})` : ""}
          </ReadOnly>
          <ReadOnly label="Priority">{d.priority}</ReadOnly>
          <ReadOnly label="Uses">
            {d.maxRedemptions == null ? "No total limit" : `${formatNumber(d.maxRedemptions)} in total`}
            {" · "}
            {d.maxPerUser == null ? "no per-buyer limit" : `${d.maxPerUser} per buyer`}
          </ReadOnly>
          <ReadOnly label="Stacking">{d.combinable ? "Combinable" : "Stands alone"}</ReadOnly>
          <ReadOnly label="Who">
            {[d.firstOrderOnly ? "First order only" : null, d.newUserOnly ? `New customers (${d.newUserWindowDays} days)` : null]
              .filter(Boolean)
              .join(" · ") || "Anyone"}
          </ReadOnly>
          <ReadOnly label="Used on">
            <span className="tnum">
              {formatNumber(d.usage.orders)} {d.usage.orders === 1 ? "order" : "orders"} · {formatMinor(d.usage.amountMinor, usageCurrency)} off
            </span>
          </ReadOnly>
        </dl>
        <div className="space-y-2 border-t border-[var(--hairline)] px-4 py-3 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[86px] text-[11px] uppercase tracking-wide text-[var(--text-3)]">Applies to</span>
            {d.scope === "ORDER" ? <span>Whole order</span> : <span>Specific items</span>}
            {d.targets.map((t, i) => (
              <TargetChip key={i} target={t} name={targetName(t)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[86px] text-[11px] uppercase tracking-wide text-[var(--text-3)]">Markets</span>
            {d.markets.length === 0 ? (
              <span>Every market</span>
            ) : (
              d.markets.map((m) => (
                <Badge key={m.marketId} tone="neutral">
                  {marketLabel(m.marketId)}
                  {m.fixedMinor != null ? ` · ${formatMinor(m.fixedMinor, m.currency)} off` : ""}
                </Badge>
              ))
            )}
          </div>
          <p className="text-[11px] text-[var(--text-3)]">
            Public codes appear only in the markets selected here. A discount with no markets appears in every market, except fixed-amount discounts, which need a market amount.
          </p>
          {!oneCurrency && d.usage.amountMinor > 0 ? (
            <p className="text-[11px] text-[var(--text-3)]">
              The amount off is the server&rsquo;s total across orders in every currency, so it has no single currency.
            </p>
          ) : null}
        </div>
      </Panel>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "codes" as Tab, label: "Codes" },
          { value: "redemptions" as Tab, label: "Redemptions" },
        ]}
      />
      {tab === "codes" ? <CodesPanel discount={d} writable={writable} /> : <RedemptionsPanel discountId={d.id} />}

      <Panel>
        <DiscountRulesHelp />
      </Panel>

      {editing ? <DiscountFormDialog discount={d} onClose={() => setEditing(false)} /> : null}
      <ActionDialog
        open={confirmArchive}
        tone="danger"
        title={`Archive ${d.name}?`}
        body={
          <>
            Every code of this discount stops working, and automatic offers stop applying. Orders already placed are not
            changed. It stays listed as Archived and can&rsquo;t be edited again; nothing is deleted.
          </>
        }
        confirmLabel="Archive"
        busy={archive.isPending}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() =>
          archive.mutate(d.id, {
            onSuccess: () => {
              toast.success("Discount archived.");
              setConfirmArchive(false);
            },
            onError: (e) => {
              reportDiscountError(e);
              setConfirmArchive(false);
            },
          })
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Codes                                                               */
/* ------------------------------------------------------------------ */

function CodesPanel({ discount, writable }: { discount: DiscountDetail; writable: boolean }) {
  const list = useListState<{ active: string | undefined }>({ active: undefined });
  const [search, setSearch] = React.useState("");
  const q = useDiscountCoupons(discount.id, {
    q: search.trim() || undefined,
    active: list.filters.active === "ACTIVE" ? "true" : list.filters.active === "INACTIVE" ? "false" : undefined,
    page: list.page,
    limit: list.limit,
  });
  const update = useUpdateCoupon(discount.id);
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<Coupon | null>(null);

  const toggle = (c: Coupon) =>
    update.mutate(
      { id: c.id, body: { isActive: !c.isActive } },
      { onSuccess: () => toast.success(`${c.code} ${c.isActive ? "disabled" : "enabled"}.`), onError: reportDiscountError }
    );

  const columns: Column<Coupon>[] = [
    {
      key: "code",
      header: "Code",
      cell: (c) => (
        <span className="inline-flex items-center gap-1.5">
          <Mono>{c.code}</Mono>
          <CopyButton text={c.code} label={`Copy ${c.code}`} />
        </span>
      ),
    },
    {
      key: "active",
      header: "Active",
      cell: (c) =>
        writable ? (
          <ActiveSwitch on={c.isActive} label={c.isActive ? `Disable ${c.code}` : `Enable ${c.code}`} disabled={update.isPending} onToggle={() => toggle(c)} />
        ) : (
          <Badge tone={c.isActive ? "positive" : "neutral"}>{c.isActive ? "Active" : "Off"}</Badge>
        ),
    },
    {
      key: "user",
      header: "Assigned to",
      cell: (c) => (c.assignedUserId ? <Mono title={c.assignedUserId}>{shortId(c.assignedUserId)}</Mono> : <span className="text-[var(--text-3)]">Anyone</span>),
    },
    {
      key: "visibility",
      header: "Visibility",
      cell: (c) => {
        const v = couponVisibility(c);
        return (
          <Badge tone={v === "public" ? "positive" : "neutral"} className="whitespace-nowrap">
            {v === "public" ? "Public" : v === "assigned" ? "Assigned" : "Private"}
          </Badge>
        );
      },
    },
    { key: "expires", header: "Expires", cell: (c) => (c.expiresAt ? formatDateTime(c.expiresAt) : <span className="text-[var(--text-3)]">Never</span>) },
    {
      key: "used",
      header: "Used / held",
      numeric: true,
      cell: (c) => (
        <Tooltip content="Redeemed (paid) / reserved (waiting for payment)">
          <span>
            {formatNumber(c.redeemedCount)} / {formatNumber(c.reservedCount)}
          </span>
        </Tooltip>
      ),
    },
    {
      key: "limits",
      header: "Limits",
      cell: (c) => (
        <span className="text-[12px]">
          {c.maxRedemptions == null ? "No total limit" : `${c.maxRedemptions} total`} · {c.maxPerUser == null ? "no per-buyer limit" : `${c.maxPerUser} per buyer`}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      cell: (c) =>
        writable ? (
          <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.code}`} onClick={() => setEditing(c)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ) : null,
    },
  ];

  return (
    <Panel>
      <PanelHeader
        title="Codes"
        description="A buyer types one of these at checkout. Codes are stored upper-case."
        action={
          writable ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create codes
            </Button>
          ) : null
        }
      />
      <FilterRow active={list.active || !!search} onReset={() => (list.reset(), setSearch(""))}>
        <SearchInput value={search} onChange={(v) => (setSearch(v), list.setPage(1))} placeholder="Search codes" className="w-[200px]" />
        <FilterSelect label="State" value={list.filters.active} onChange={(v) => list.setFilter("active", v)} options={["ACTIVE", "INACTIVE"]} />
      </FilterRow>
      {q.isLoading ? (
        <TableSkeleton rows={5} cols={7} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={q.data?.items ?? []}
            getRowKey={(c) => c.id}
            dimmed={q.isFetching}
            emptyState={
              <EmptyState
                icon={KeyRound}
                title={list.active || search ? "No code matches." : "No codes yet."}
                description={discount.isAutomatic ? "An automatic discount applies without a code." : undefined}
              />
            }
          />
          <Pagination page={list.page} limit={list.limit} total={q.data?.total ?? 0} onPageChange={list.setPage} onLimitChange={list.setLimit} />
        </>
      )}
      {creating ? <CreateCodesDialog discountId={discount.id} onClose={() => setCreating(false)} /> : null}
      {editing ? <EditCodeDialog discountId={discount.id} coupon={editing} onClose={() => setEditing(null)} /> : null}
    </Panel>
  );
}

function CreateCodesDialog({ discountId, onClose }: { discountId: string; onClose: () => void }) {
  const create = useCreateCoupons(discountId);
  const [form, setForm] = React.useState<CouponCreateForm>(EMPTY_COUPON_FORM);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [failure, setFailure] = React.useState<DiscountFailure | null>(null);
  const [result, setResult] = React.useState<{ created: number; codes?: string[] } | null>(null);
  const set = <K extends keyof CouponCreateForm>(k: K, v: CouponCreateForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const built = buildCouponCreate(form);
    if (!built.ok) return setErrors(built.errors);
    setErrors({});
    create.mutate(built.body, {
      onSuccess: (r) => {
        toast.success(`${formatNumber(r.created)} ${r.created === 1 ? "code" : "codes"} created.`);
        setResult(r);
      },
      onError: (err) => {
        const f = reportDiscountError(err);
        setFailure(f);
        if (Object.keys(f.fields).length) setErrors(f.fields);
      },
    });
  };

  if (result) {
    return (
      <FormDialog title="Codes created" onClose={onClose}>
        <div className="space-y-3 px-4 py-4 text-[13px]">
          <p>
            {formatNumber(result.created)} {result.created === 1 ? "code was" : "codes were"} created.
          </p>
          {result.codes?.length ? (
            <>
              <Textarea readOnly rows={Math.min(10, result.codes.length + 1)} value={result.codes.join("\n")} className="font-mono text-[12px]" />
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => copy(result.codes!.join("\n"), "Codes copied.")}>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
                <Button size="sm" variant="secondary" onClick={() => downloadCsv(result.codes!)}>
                  <Download className="h-3.5 w-3.5" />
                  Download CSV
                </Button>
              </div>
            </>
          ) : (
            <Banner tone="warning">
              The server returns the list of codes only for 100 or fewer. Find these in the Codes list (search by prefix).
            </Banner>
          )}
          <div className="pt-1">
            <Button size="sm" variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </FormDialog>
    );
  }

  return (
    <FormDialog title="Create codes" onClose={onClose}>
      <div className="px-4 pt-4">
        {/* Outside the form: its tab buttons have no type, so inside they would submit. */}
        <Segmented<CodeMode>
          value={form.mode}
          onChange={(v) => set("mode", v)}
          options={[
            { value: "single", label: "One code" },
            { value: "list", label: "Paste a list" },
            { value: "generate", label: "Generate" },
          ]}
        />
      </div>
      <form onSubmit={submit} className="space-y-4 px-4 py-4" noValidate>
        {failure ? (
          <Banner>
            {failure.message} <code className="ml-1 font-mono text-[11px] text-[var(--text-3)]">{failure.code}</code>
            {failure.takenCodes.length ? (
              <span className="mt-1 block font-mono text-[11.5px]">Already taken: {failure.takenCodes.join(", ")}</span>
            ) : null}
          </Banner>
        ) : null}
        {form.mode === "single" ? (
          <Field label="Code" required error={errors.code} hint="3 to 40 letters, digits, - or _. Stored upper-case.">
            <Input value={form.code} invalid={!!errors.code} onChange={(e) => set("code", e.target.value)} className="font-mono uppercase" placeholder="DIWALI10" />
          </Field>
        ) : form.mode === "list" ? (
          <Field
            label="Codes"
            required
            error={errors.list}
            hint={`One per line, or separated by commas. Up to ${MAX_BULK_CODES}. Repeats are dropped.`}
          >
            <Textarea rows={6} value={form.list} onChange={(e) => set("list", e.target.value)} className="font-mono text-[12px] uppercase" />
          </Field>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="How many" required error={errors.count} hint={`1 to ${MAX_BULK_CODES}`}>
              <Input inputMode="numeric" value={form.count} invalid={!!errors.count} onChange={(e) => set("count", e.target.value)} />
            </Field>
            <Field label="Prefix" error={errors.prefix} hint="Optional, e.g. DIWALI">
              <Input value={form.prefix} invalid={!!errors.prefix} onChange={(e) => set("prefix", e.target.value)} className="font-mono uppercase" />
            </Field>
            <Field label="Length" required error={errors.length} hint="6 to 24, after the prefix">
              <Input inputMode="numeric" value={form.length} invalid={!!errors.length} onChange={(e) => set("length", e.target.value)} />
            </Field>
          </div>
        )}
        <LimitsFields form={form} errors={errors} onChange={(k, v) => set(k, v)} />
        <VisibilityField form={form} onChange={(v) => set("isPublic", v)} />
        <DialogButtons busy={create.isPending} label="Create" onCancel={onClose} />
      </form>
    </FormDialog>
  );
}

function EditCodeDialog({ discountId, coupon, onClose }: { discountId: string; coupon: Coupon; onClose: () => void }) {
  const update = useUpdateCoupon(discountId);
  const [form, setForm] = React.useState<CouponEditForm>(() => couponEditForm(coupon));
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const built = buildCouponUpdate(form, coupon);
    if (!built.ok) return setErrors(built.errors);
    setErrors({});
    if (!built.body) {
      toast.message("Nothing changed.");
      return onClose();
    }
    update.mutate(
      { id: coupon.id, body: built.body },
      {
        onSuccess: () => (toast.success(`${coupon.code} saved.`), onClose()),
        onError: (err) => {
          const f = reportDiscountError(err);
          if (Object.keys(f.fields).length) setErrors(f.fields);
        },
      }
    );
  };
  return (
    <FormDialog title={`Edit ${coupon.code}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 px-4 py-4" noValidate>
        <LimitsFields form={form} errors={errors} onChange={(k, v) => setForm((f) => ({ ...f, [k]: v }))} clearHints />
        <VisibilityField form={form} onChange={(v) => setForm((f) => ({ ...f, isPublic: v }))} />
        <DialogButtons busy={update.isPending} label="Save" onCancel={onClose} />
      </form>
    </FormDialog>
  );
}

/** "Show in the app's coupon list". Off and locked for a code assigned to one user. */
function VisibilityField({ form, onChange }: { form: { isPublic: boolean; assignedUserId: string }; onChange: (v: boolean) => void }) {
  const assigned = !!form.assignedUserId.trim();
  const on = effectivePublic(form);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] font-medium text-[var(--text-1)]">
          Show in the app&rsquo;s coupon list
        </span>
        <ActiveSwitch on={on} label="Show in the app's coupon list" disabled={assigned} onToggle={() => onChange(!form.isPublic)} />
      </div>
      {assigned ? (
        <p className="text-[11.5px] text-[var(--text-3)]">Assigned codes are shown only to that user.</p>
      ) : (
        <p className="text-[11.5px] leading-relaxed text-[var(--text-2)]">
          Every buyer in this discount&rsquo;s markets will see this code and can use it. Leave off for codes you share privately (influencers, support, one-off offers).
        </p>
      )}
    </div>
  );
}

function LimitsFields({
  form,
  errors,
  onChange,
  clearHints,
}: {
  form: CouponEditForm;
  errors: FieldErrors;
  onChange: (k: Exclude<keyof CouponEditForm, "isPublic">, v: string) => void;
  /** Editing: say that emptying a field clears it. */
  clearHints?: boolean;
}) {
  const none = clearHints ? "Empty clears it" : "Empty: no limit";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Uses of this code" error={errors.maxRedemptions} hint={none}>
        <Input inputMode="numeric" value={form.maxRedemptions} invalid={!!errors.maxRedemptions} onChange={(e) => onChange("maxRedemptions", e.target.value)} />
      </Field>
      <Field label="Uses per buyer" error={errors.maxPerUser} hint={none}>
        <Input inputMode="numeric" value={form.maxPerUser} invalid={!!errors.maxPerUser} onChange={(e) => onChange("maxPerUser", e.target.value)} />
      </Field>
      <Field label="Only for user (id)" error={errors.assignedUserId} hint={clearHints ? "Empty: anyone can use it" : "Optional. Anyone else gets “not valid”."}>
        <Input value={form.assignedUserId} invalid={!!errors.assignedUserId} onChange={(e) => onChange("assignedUserId", e.target.value)} className="font-mono" placeholder="uuid" />
      </Field>
      <Field label="Expires" error={errors.expiresAt} hint={clearHints ? "Empty: never" : "Your local time. Empty: never."}>
        <Input type="datetime-local" value={form.expiresAt} invalid={!!errors.expiresAt} onChange={(e) => onChange("expiresAt", e.target.value)} />
      </Field>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Redemptions                                                         */
/* ------------------------------------------------------------------ */

const REDEMPTION_TONE: Record<RedemptionStatus, "warning" | "positive" | "neutral"> = {
  RESERVED: "warning",
  REDEEMED: "positive",
  RELEASED: "neutral",
};

function RedemptionsPanel({ discountId }: { discountId: string }) {
  const canOpenOrders = usePermissions().canOpen("/orders");
  const list = useListState<{ status: string | undefined }>({ status: undefined });
  const q = useDiscountRedemptions(discountId, {
    status: list.filters.status as RedemptionStatus | undefined,
    page: list.page,
    limit: list.limit,
  });

  const columns: Column<CouponRedemption>[] = [
    { key: "code", header: "Code", cell: (r) => <Mono>{r.code}</Mono> },
    {
      key: "order",
      header: "Order",
      cell: (r) =>
        canOpenOrders ? (
          <Link href={`/orders/${r.orderId}`} className="font-mono text-[12px] text-[var(--accent-text)] hover:underline" title={r.orderId}>
            {shortId(r.orderId)}
          </Link>
        ) : (
          <Mono title={r.orderId}>{shortId(r.orderId)}</Mono>
        ),
    },
    { key: "user", header: "Buyer (id)", cell: (r) => <Mono title={r.userId}>{shortId(r.userId)}</Mono> },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <Tooltip content={REDEMPTION_HELP[r.status]}>
          <span className="inline-flex">
            <Badge tone={REDEMPTION_TONE[r.status]} dot>
              {r.status.charAt(0) + r.status.slice(1).toLowerCase()}
            </Badge>
          </span>
        </Tooltip>
      ),
    },
    { key: "amount", header: "Amount off", numeric: true, cell: (r) => formatMinor(r.amountMinor) },
    { key: "reserved", header: "Reserved", cell: (r) => formatDateTime(r.reservedAt) },
    {
      key: "settled",
      header: "Redeemed / released",
      cell: (r) =>
        r.redeemedAt ? (
          formatDateTime(r.redeemedAt)
        ) : r.releasedAt ? (
          <span>
            {formatDateTime(r.releasedAt)}
            {r.releaseReason ? <span className="block text-[11px] text-[var(--text-3)]">{r.releaseReason}</span> : null}
          </span>
        ) : (
          <span className="text-[var(--text-3)]">—</span>
        ),
    },
  ];

  return (
    <Panel>
      <PanelHeader
        title="Redemptions"
        description="Reserved: held while the buyer pays. Redeemed: paid. Released: the order failed, was cancelled or expired. Amounts are in the order's currency."
      />
      <FilterRow active={list.active} onReset={list.reset}>
        <FilterSelect label="Status" value={list.filters.status} onChange={(v) => list.setFilter("status", v)} options={["RESERVED", "REDEEMED", "RELEASED"]} />
      </FilterRow>
      {q.isLoading ? (
        <TableSkeleton rows={5} cols={7} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={q.data?.items ?? []}
            getRowKey={(r) => r.id}
            dimmed={q.isFetching}
            emptyState={<EmptyState icon={Receipt} title={list.active ? "No redemption matches." : "No code of this discount has been used yet."} />}
          />
          <Pagination page={list.page} limit={list.limit} total={q.data?.total ?? 0} onPageChange={list.setPage} onLimitChange={list.setLimit} />
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Copy and CSV (built in the browser; there is no export endpoint)    */
/* ------------------------------------------------------------------ */

function copy(text: string, done: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(done),
    () => toast.error("Couldn't copy. Select the text and copy it by hand.")
  );
}

function downloadCsv(codes: string[]) {
  const url = URL.createObjectURL(new Blob([codesCsv(codes)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `coupon-codes-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        copy(text, "Copied.");
      }}
      className={cn("rounded-[4px] p-0.5 text-[var(--text-3)] transition-colors hover:text-[var(--text-1)]")}
    >
      <Copy className="h-3 w-3" />
    </button>
  );
}
