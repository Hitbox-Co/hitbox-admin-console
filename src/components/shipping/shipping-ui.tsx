"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { Archive, Info, Pencil, Plus, Star, X } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import {
  useAdminMarkets,
  useAdminOrganizations,
  useArchiveShippingRate,
  useArchiveWarehouse,
  useCreateShippingRate,
  useCreateWarehouse,
  useProducts,
  useShippingRates,
  useUpdateShippingRate,
  useUpdateWarehouse,
  useWarehouses,
} from "@/lib/api/hooks";
import { formatCurrency, humanize } from "@/lib/format";
import { cn } from "@/lib/cn";
import {
  TARGET_RANK,
  buildRateCreate,
  buildWarehouseCreate,
  rateTarget,
  type FieldErrors,
  type RateForm,
  type WarehouseForm,
} from "@/lib/order-lines";
import { usePermissions } from "@/components/layout/authz-provider";
import { DropPicker, OrganizationPicker } from "@/components/finance/entity-pickers";
import { Badge, Button, Field, Input, Mono, Panel, PanelHeader, Tooltip } from "@/components/ui/primitives";
import { DataTable, type Column } from "@/components/ui/table";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { ConfirmDialog } from "@/components/packing/packing-ui";
import { VENDOR_TYPES, type ShippingRate, type Warehouse } from "@/lib/types";

/**
 * Shipping setup (shipping-rates.md): where orders ship from, and what
 * shipping costs per market. Reads take order:read at GLOBAL scope, writes
 * order:manage at GLOBAL scope — a rate decides what every buyer pays, so a
 * brand's staff never reach these.
 *
 * A rate is frozen onto each order line at checkout: editing or archiving
 * one never changes an order already placed.
 */

export function useCanManageShipping() {
  return usePermissions().can("order", "manage", "global");
}

const selectCls =
  "h-8 w-full rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[13px] text-[var(--text-1)] disabled:opacity-60";

function onWriteError(err: unknown, setErrors?: (e: Record<string, string>) => void) {
  if (err instanceof ApiError && err.status === 422 && setErrors) {
    setErrors(err.fieldErrors);
    if (err.validationSummary) toast.error(err.validationSummary);
    return;
  }
  toast.error(err instanceof ApiError ? err.friendly : "Could not save.");
}

/* ------------------------------------------------------------------ */
/* Warehouses                                                          */
/* ------------------------------------------------------------------ */

export function WarehousesPanel() {
  const canManage = useCanManageShipping();
  const canOrgs = usePermissions().reaches("drop");
  const [includeInactive, setIncludeInactive] = React.useState(false);
  const list = useWarehouses({ includeInactive });
  const orgs = useAdminOrganizations(canOrgs);
  const update = useUpdateWarehouse();
  const archive = useArchiveWarehouse();
  const [editing, setEditing] = React.useState<Warehouse | "new" | null>(null);
  const [archiving, setArchiving] = React.useState<Warehouse | null>(null);

  const orgName = React.useCallback(
    (id: string | null) => (id ? orgs.data?.find((o) => o.id === id)?.name ?? null : null),
    [orgs.data]
  );

  const columns: Column<Warehouse>[] = [
    {
      key: "name",
      header: "Warehouse",
      cell: (w) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-1)]">
            {w.name}
            {w.isDefault ? (
              <Tooltip content="Lines ship from here unless the organization has its own default.">
                <span>
                  <Badge tone="accent" className="px-1.5 py-0 text-[10px]">
                    <Star className="h-2.5 w-2.5" /> Default
                  </Badge>
                </span>
              </Tooltip>
            ) : null}
          </p>
          <Mono className="text-[10.5px]">{w.code}</Mono>
        </div>
      ),
    },
    { key: "country", header: "Country", cell: (w) => <span className="text-[12.5px]">{w.countryCode}</span> },
    {
      key: "owner",
      header: "Belongs to",
      cell: (w) =>
        w.organizationId ? (
          <span className="text-[12.5px]">{orgName(w.organizationId) ?? <Mono className="text-[10.5px]">{w.organizationId.slice(0, 8)}</Mono>}</span>
        ) : (
          <span className="text-[12.5px] text-[var(--text-3)]">Platform — any organization</span>
        ),
    },
    {
      key: "state",
      header: "State",
      cell: (w) => (w.isActive ? <Badge tone="positive" dot>Active</Badge> : <Badge tone="neutral">Inactive</Badge>),
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "",
            cell: (w: Warehouse) => (
              <span className="flex justify-end gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(w)} aria-label={`Edit ${w.name}`}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                {!w.isDefault && w.isActive ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={update.isPending && update.variables?.id === w.id}
                    onClick={() =>
                      update.mutate(
                        { id: w.id, body: { isDefault: true } },
                        { onSuccess: () => toast.success(`${w.name} is now the default`), onError: (e) => onWriteError(e) }
                      )
                    }
                  >
                    Make default
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => setArchiving(w)} aria-label={`Archive ${w.name}`}>
                  <Archive className="h-3.5 w-3.5" />
                </Button>
              </span>
            ),
          } satisfies Column<Warehouse>,
        ]
      : []),
  ];

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Warehouses"
        description="Where order lines ship from: the organization's default, else the platform's default."
        action={
          <span className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Show inactive
            </label>
            {canManage ? (
              <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-3.5 w-3.5" />
                Warehouse
              </Button>
            ) : null}
          </span>
        }
      />
      {list.isLoading ? (
        <TableSkeleton rows={3} cols={5} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={list.data ?? []}
          getRowKey={(w) => w.id}
          dimmed={list.isFetching}
          rowClassName={(w) => (w.isActive ? undefined : "opacity-60")}
          emptyState={
            <EmptyState
              title="No warehouses yet"
              description="Without one, order lines carry no warehouse and only warehouse-independent rates apply."
            />
          }
        />
      )}

      {editing ? <WarehouseDialog warehouse={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!archiving}
        title={`Archive ${archiving?.name ?? "warehouse"}?`}
        body={
          <>
            It stops being used for new orders. Orders already placed keep it. Its code{" "}
            <span className="font-mono">{archiving?.code}</span> can never be reused.
          </>
        }
        confirmLabel="Archive"
        busy={archive.isPending}
        onCancel={() => setArchiving(null)}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success("Warehouse archived");
              setArchiving(null);
            },
            onError: (e) => onWriteError(e),
          })
        }
      />
    </Panel>
  );
}

function WarehouseDialog({ warehouse, onClose }: { warehouse: Warehouse | null; onClose: () => void }) {
  const canOrgs = usePermissions().reaches("drop");
  const create = useCreateWarehouse();
  const update = useUpdateWarehouse();
  const [form, setForm] = React.useState<WarehouseForm & { isActive: boolean }>({
    name: warehouse?.name ?? "",
    code: warehouse?.code ?? "",
    countryCode: warehouse?.countryCode ?? "",
    organizationId: warehouse?.organizationId ?? "",
    isDefault: warehouse?.isDefault ?? false,
    isActive: warehouse?.isActive ?? true,
  });
  const [errors, setErrors] = React.useState<FieldErrors<string>>({});
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const busy = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const built = buildWarehouseCreate(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    if (warehouse) {
      // Code and owner are fixed once created; send only what changed.
      const body: Record<string, unknown> = {};
      if (built.body.name !== warehouse.name) body.name = built.body.name;
      if (built.body.countryCode !== warehouse.countryCode) body.countryCode = built.body.countryCode;
      if (form.isDefault !== warehouse.isDefault) body.isDefault = form.isDefault;
      if (form.isActive !== warehouse.isActive) body.isActive = form.isActive;
      if (!Object.keys(body).length) return onClose();
      update.mutate(
        { id: warehouse.id, body },
        { onSuccess: () => (toast.success("Warehouse saved"), onClose()), onError: (err) => onWriteError(err, setErrors) }
      );
    } else {
      create.mutate(built.body, {
        onSuccess: (w) => (toast.success(`Warehouse ${w.code} created`), onClose()),
        onError: (err) => {
          if (err instanceof ApiError && err.code === "ORDERS_WAREHOUSE_CODE_TAKEN") return setErrors({ code: err.friendly });
          onWriteError(err, setErrors);
        },
      });
    }
  };

  return (
    <FormDialog title={warehouse ? `Edit ${warehouse.name}` : "New warehouse"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 px-4 py-4">
        <Field label="Name" htmlFor="wh-name" required error={errors.name}>
          <Input id="wh-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Bengaluru" autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Code"
            htmlFor="wh-code"
            required
            error={errors.code}
            hint={warehouse ? "Fixed once created." : "Stored upper-case; never reusable."}
          >
            <Input
              id="wh-code"
              value={form.code}
              disabled={!!warehouse}
              onChange={(e) => set("code", e.target.value.toUpperCase())}
              placeholder="BLR-01"
              className="font-mono"
            />
          </Field>
          <Field label="Country" htmlFor="wh-cc" required error={errors.countryCode} hint="ISO code, e.g. IN.">
            <Input
              id="wh-cc"
              value={form.countryCode}
              maxLength={2}
              onChange={(e) => set("countryCode", e.target.value.replace(/[^A-Za-z]/g, "").toUpperCase())}
              placeholder="IN"
            />
          </Field>
        </div>
        <Field
          label="Organization"
          htmlFor="wh-org"
          hint={warehouse ? "Fixed once created." : "Empty: a platform warehouse any organization may ship from."}
          error={errors.organizationId}
        >
          {canOrgs && !warehouse ? (
            <OrganizationPicker
              id="wh-org"
              value={form.organizationId || undefined}
              onChange={(v) => set("organizationId", v ?? "")}
              placeholder="Platform (no organization)"
            />
          ) : (
            <Input id="wh-org" value={form.organizationId || "Platform"} disabled />
          )}
        </Field>
        <Check
          checked={form.isDefault}
          onChange={(v) => set("isDefault", v)}
          label="Default warehouse"
          help="Clears the default on the organization's (or the platform's) other warehouses."
        />
        {warehouse ? (
          <Check
            checked={form.isActive}
            onChange={(v) => set("isActive", v)}
            label="Active"
            help="An inactive warehouse isn't chosen for new orders."
          />
        ) : null}
        <DialogButtons busy={busy} label={warehouse ? "Save" : "Create warehouse"} onCancel={onClose} />
      </form>
    </FormDialog>
  );
}

/* ------------------------------------------------------------------ */
/* Shipping rates                                                      */
/* ------------------------------------------------------------------ */

export function RatesPanel() {
  const canManage = useCanManageShipping();
  const [marketId, setMarketId] = React.useState("");
  const [includeInactive, setIncludeInactive] = React.useState(false);
  const list = useShippingRates({ marketId: marketId || undefined, includeInactive });
  const markets = useAdminMarkets({ limit: 100 });
  const warehouses = useWarehouses({ includeInactive: true });
  const drops = useProducts({ page: 1, limit: 100 });
  const update = useUpdateShippingRate();
  const archive = useArchiveShippingRate();
  const [editing, setEditing] = React.useState<ShippingRate | "new" | null>(null);
  const [archiving, setArchiving] = React.useState<ShippingRate | null>(null);

  const market = (id: string) => markets.data?.items.find((m) => m.id === id);
  const warehouse = (id: string | null) => (id ? warehouses.data?.find((w) => w.id === id) : null);
  const dropName = (id: string) => drops.data?.items.find((d) => d.id === id)?.name;

  // Most specific first, as the server matches them; then priority.
  const rows = React.useMemo(
    () =>
      [...(list.data ?? [])].sort(
        (a, b) =>
          (market(a.marketId)?.code ?? "").localeCompare(market(b.marketId)?.code ?? "") ||
          TARGET_RANK[rateTarget(a).kind] - TARGET_RANK[rateTarget(b).kind] ||
          b.priority - a.priority
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list.data, markets.data]
  );

  const columns: Column<ShippingRate>[] = [
    {
      key: "market",
      header: "Market",
      cell: (r) => {
        const m = market(r.marketId);
        return m ? (
          <span className="text-[12.5px]">
            {m.name} <span className="text-[var(--text-3)]">{m.currency}</span>
          </span>
        ) : (
          <Mono className="text-[10.5px]">{r.marketId.slice(0, 8)}</Mono>
        );
      },
    },
    {
      key: "target",
      header: "Applies to",
      cell: (r) => {
        const t = rateTarget(r);
        return t.kind === "drop" ? (
          <span className="text-[12.5px]">
            <Badge tone="accent" className="mr-1 px-1 py-0 text-[10px]">Drop</Badge>
            {dropName(t.productId) ?? <Mono className="text-[10.5px]">{t.productId.slice(0, 8)}</Mono>}
          </span>
        ) : t.kind === "category" ? (
          <span className="text-[12.5px]">
            <Badge tone="info" className="mr-1 px-1 py-0 text-[10px]">Category</Badge>
            {humanize(t.category)}
          </span>
        ) : (
          <span className="text-[12.5px] text-[var(--text-2)]">Every drop in the market</span>
        );
      },
    },
    {
      key: "warehouse",
      header: "Warehouse",
      cell: (r) => {
        const w = warehouse(r.warehouseId);
        return w ? <Mono className="text-[10.5px]">{w.code}</Mono> : <span className="text-[12px] text-[var(--text-3)]">Any</span>;
      },
    },
    { key: "provider", header: "Carrier", cell: (r) => <span className="text-[12.5px]">{r.providerName}</span> },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (r) => (
        <span className="text-[12.5px]">
          {Number(r.amount) === 0 ? (
            <Badge tone="positive" className="px-1.5 py-0 text-[10px]">Free</Badge>
          ) : (
            formatCurrency(r.amount, market(r.marketId)?.currency ?? "")
          )}
          <span className="ml-1 text-[11px] text-[var(--text-3)]">{r.perUnit ? "per unit" : "per line"}</span>
        </span>
      ),
    },
    { key: "priority", header: "Priority", numeric: true, cell: (r) => <span className="text-[12px]">{r.priority}</span> },
    {
      key: "state",
      header: "",
      cell: (r) =>
        canManage ? (
          <span className="flex items-center justify-end gap-1">
            <button
              type="button"
              role="switch"
              aria-checked={r.isActive}
              aria-label={r.isActive ? "Deactivate rate" : "Activate rate"}
              disabled={update.isPending && update.variables?.id === r.id}
              onClick={() =>
                update.mutate(
                  { id: r.id, body: { isActive: !r.isActive } },
                  {
                    onSuccess: () => toast.success(r.isActive ? "Rate deactivated" : "Rate activated"),
                    onError: (e) => onWriteError(e),
                  }
                )
              }
              className={cn(
                "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-60",
                r.isActive ? "bg-[var(--positive)]" : "bg-[var(--surface-3)]"
              )}
            >
              <span
                className={cn(
                  "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
                  r.isActive ? "translate-x-[18px]" : "translate-x-0.5"
                )}
              />
            </button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(r)} aria-label="Edit rate">
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setArchiving(r)} aria-label="Archive rate">
              <Archive className="h-3.5 w-3.5" />
            </Button>
          </span>
        ) : r.isActive ? (
          <Badge tone="positive" dot>Active</Badge>
        ) : (
          <Badge tone="neutral">Inactive</Badge>
        ),
    },
  ];

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Shipping rates"
        description="Most specific wins: a drop, then a category, then the whole market. No matching rate means free shipping."
        action={
          <span className="flex flex-wrap items-center gap-2">
            <select
              value={marketId}
              onChange={(e) => setMarketId(e.target.value)}
              aria-label="Filter by market"
              className="h-7 rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[12px] text-[var(--text-1)]"
            >
              <option value="">All markets</option>
              {(markets.data?.items ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.currency})
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Show inactive
            </label>
            {canManage ? (
              <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-3.5 w-3.5" />
                Rate
              </Button>
            ) : null}
          </span>
        }
      />
      <p className="flex items-start gap-2 border-b border-[var(--hairline)] bg-[var(--surface-2)] px-4 py-2 text-[11.5px] leading-relaxed text-[var(--text-3)]">
        <Info className="mt-[1px] h-3.5 w-3.5 shrink-0" aria-hidden />
        Shipping is added on top of the tax-inclusive price and is not taxed. Each order line keeps the rate it was
        placed with — changing or archiving a rate never alters orders already placed.
      </p>
      {list.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          getRowKey={(r) => r.id}
          dimmed={list.isFetching}
          rowClassName={(r) => (r.isActive ? undefined : "opacity-60")}
          emptyState={
            <EmptyState
              title="No shipping rates"
              description={marketId ? "No rate in this market — its orders ship free." : "With no rates every line ships free."}
            />
          }
        />
      )}

      {editing ? <RateDialog rate={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!archiving}
        title="Archive this rate?"
        body="New orders stop using it (the next most specific rate applies, or free shipping). Orders already placed keep what they were charged."
        confirmLabel="Archive"
        busy={archive.isPending}
        onCancel={() => setArchiving(null)}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success("Rate archived");
              setArchiving(null);
            },
            onError: (e) => onWriteError(e),
          })
        }
      />
    </Panel>
  );
}

function RateDialog({ rate, onClose }: { rate: ShippingRate | null; onClose: () => void }) {
  const create = useCreateShippingRate();
  const update = useUpdateShippingRate();
  const markets = useAdminMarkets({ limit: 100 });
  const warehouses = useWarehouses();
  const initial = rate ? rateTarget(rate) : { kind: "market" as const };
  const [form, setForm] = React.useState<RateForm & { isActive: boolean }>({
    marketId: rate?.marketId ?? "",
    warehouseId: rate?.warehouseId ?? "",
    providerName: rate?.providerName ?? "",
    target: initial.kind,
    productId: rate?.productId ?? "",
    category: rate?.category ?? "",
    amount: rate?.amount ?? "",
    perUnit: rate?.perUnit ?? false,
    priority: rate ? String(rate.priority) : "0",
    isActive: rate?.isActive ?? true,
  });
  const [errors, setErrors] = React.useState<FieldErrors<string>>({});
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const busy = create.isPending || update.isPending;
  const currency = markets.data?.items.find((m) => m.id === form.marketId)?.currency ?? "";
  const fixed = !!rate; // A rate can't be retargeted.

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const built = buildRateCreate(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    if (rate) {
      const b = built.body;
      const body: Record<string, unknown> = {};
      if (b.providerName !== rate.providerName) body.providerName = b.providerName;
      if (b.amount !== Number(rate.amount).toFixed(2)) body.amount = b.amount;
      if (b.perUnit !== rate.perUnit) body.perUnit = b.perUnit;
      if (b.priority !== rate.priority) body.priority = b.priority;
      if (form.isActive !== rate.isActive) body.isActive = form.isActive;
      if (!Object.keys(body).length) return onClose();
      update.mutate(
        { id: rate.id, body },
        { onSuccess: () => (toast.success("Rate saved"), onClose()), onError: (err) => onWriteError(err, setErrors) }
      );
    } else {
      create.mutate(built.body, {
        onSuccess: () => (toast.success("Rate created"), onClose()),
        onError: (err) => onWriteError(err, setErrors),
      });
    }
  };

  return (
    <FormDialog title={rate ? "Edit shipping rate" : "New shipping rate"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 px-4 py-4">
        {fixed ? (
          <p className="rounded-[8px] bg-[var(--surface-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-3)]">
            A rate can&rsquo;t be retargeted. To change its market, drop, category or warehouse, archive it and create a
            new one.
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Market" htmlFor="rt-market" required error={errors.marketId} hint="The rate is in its currency.">
            <select id="rt-market" value={form.marketId} disabled={fixed} onChange={(e) => set("marketId", e.target.value)} className={selectCls}>
              <option value="">Choose…</option>
              {(markets.data?.items ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.currency})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Warehouse" htmlFor="rt-wh" error={errors.warehouseId} hint="Any: whichever the line ships from.">
            <select id="rt-wh" value={form.warehouseId} disabled={fixed} onChange={(e) => set("warehouseId", e.target.value)} className={selectCls}>
              <option value="">Any warehouse</option>
              {(warehouses.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Applies to" required error={errors.productId ?? errors.category}>
          <div className="space-y-2">
            <div role="radiogroup" aria-label="Applies to" className="flex flex-wrap gap-1">
              {(
                [
                  ["market", "Whole market"],
                  ["category", "A category"],
                  ["drop", "One drop"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={form.target === k}
                  disabled={fixed}
                  onClick={() => set("target", k)}
                  className={cn(
                    "pressable h-7 rounded-[6px] border px-2.5 text-[12px] transition-colors disabled:opacity-60",
                    form.target === k
                      ? "border-[var(--accent)] bg-[var(--accent-dim)] font-medium text-[var(--text-1)]"
                      : "border-[var(--hairline)] text-[var(--text-3)] hover:text-[var(--text-2)]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {form.target === "drop" ? (
              fixed ? (
                <Input value={form.productId} disabled />
              ) : (
                <DropPicker value={form.productId || undefined} onChange={(v) => set("productId", v ?? "")} invalid={!!errors.productId} />
              )
            ) : form.target === "category" ? (
              <>
                <Input
                  list="rt-categories"
                  value={form.category}
                  disabled={fixed}
                  invalid={!!errors.category}
                  onChange={(e) => set("category", e.target.value)}
                  placeholder="POSTER"
                />
                <datalist id="rt-categories">
                  {VENDOR_TYPES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            ) : null}
          </div>
        </Field>

        <Field label="Carrier or service" htmlFor="rt-provider" required error={errors.providerName} hint="Shown on the order.">
          <Input id="rt-provider" value={form.providerName} onChange={(e) => set("providerName", e.target.value)} placeholder="Delhivery" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label={`Amount${currency ? ` (${currency})` : ""}`}
            htmlFor="rt-amount"
            required
            error={errors.amount}
            hint="Tax included. 0 = free."
          >
            <Input
              id="rt-amount"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="60.00"
            />
          </Field>
          <Field label="Priority" htmlFor="rt-priority" error={errors.priority} hint="Breaks ties; higher wins.">
            <Input
              id="rt-priority"
              inputMode="numeric"
              value={form.priority}
              onChange={(e) => set("priority", e.target.value.replace(/[^\d-]/g, ""))}
            />
          </Field>
        </div>

        <Check
          checked={form.perUnit}
          onChange={(v) => set("perUnit", v)}
          label="Charge per unit"
          help={form.perUnit ? "Amount × the line's quantity." : "Once per order line, whatever its quantity."}
        />
        {rate ? (
          <Check checked={form.isActive} onChange={(v) => set("isActive", v)} label="Active" help="An inactive rate isn't matched for new orders." />
        ) : null}

        <DialogButtons busy={busy} label={rate ? "Save" : "Create rate"} onCancel={onClose} />
      </form>
    </FormDialog>
  );
}

/* ------------------------------------------------------------------ */
/* Bits                                                                */
/* ------------------------------------------------------------------ */

function FormDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="rx-overlay fixed inset-0 z-[60] bg-[rgba(0,0,0,0.5)]" />
        <Dialog.Content className="rx-content rx-anchored fixed left-1/2 top-1/2 z-[60] flex max-h-[min(90dvh,760px)] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--surface-1)] shadow-[var(--shadow-3)]">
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

function Check({
  checked,
  onChange,
  label,
  help,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  help: string;
}) {
  return (
    <label className="flex items-start gap-2.5 rounded-[8px] border border-[var(--hairline)] bg-[var(--surface-2)] px-3 py-2.5">
      <input
        type="checkbox"
        checked={checked}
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

function DialogButtons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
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
