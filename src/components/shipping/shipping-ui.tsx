"use client";

import * as React from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { AlertTriangle, Archive, Info, Pencil, Plus, Star, Trash2, X } from "lucide-react";
import {
  useAdminMarkets,
  useAdminOrganizations,
  useArchiveShippingRate,
  useArchiveWarehouse,
  useCreateShippingRate,
  useCreateWarehouse,
  useDeleteShippingRate,
  useProducts,
  useShippingRates,
  useUpdateShippingRate,
  useUpdateWarehouse,
  useWarehouses,
} from "@/lib/api/hooks";
import { humanize } from "@/lib/format";
import { cn } from "@/lib/cn";
import {
  DELETE_IDLE,
  IGNORED_RATE_MESSAGE,
  buildRateCreate,
  buildRateUpdate,
  buildWarehouseCreate,
  buildWarehouseUpdate,
  compareRates,
  deleteFlow,
  formatAmount,
  isFreeAmount,
  rateIgnoredAtCheckout,
  rateTarget,
  ratesForWarehouseHref,
  reconcileWarehouse,
  shippingFailure,
  warehouseChoice,
  type FieldErrors,
  type RateForm,
  type ShippingFailure,
  type WarehouseForm,
} from "@/lib/shipping";
import { usePermissions } from "@/components/layout/authz-provider";
import { DropPicker, OrganizationPicker } from "@/components/finance/entity-pickers";
import { Badge, Button, Field, Input, Mono, Panel, PanelHeader, Tooltip } from "@/components/ui/primitives";
import { DataTable, type Column } from "@/components/ui/table";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/ui/states";
import { COUNTRY_CODES, countryFlag, countryLabel, countryName } from "@/lib/countries";
import { VENDOR_TYPES, type ShippingRate, type Warehouse } from "@/lib/types";

/**
 * Shipping setup (hitbox-backend docs/orders/shipping-rates.md): where orders
 * ship from, and what shipping costs per market. Reads take order:read at
 * GLOBAL scope, writes order:manage at GLOBAL scope — a rate decides what
 * every buyer pays, so a brand's staff never reach these.
 *
 * A rate is frozen onto each order line at checkout: editing, archiving or
 * deleting one never changes an order already placed. Every change is
 * audited server-side; each mutation re-reads the list when it settles.
 */

export function useCanManageShipping() {
  return usePermissions().can("order", "manage", "global");
}

const READ_ONLY_HINT = "Needs order:manage (platform-wide).";

const selectCls =
  "h-8 w-full rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[13px] text-[var(--text-1)] disabled:opacity-60";
const filterSelectCls =
  "h-7 rounded-[6px] border border-[var(--hairline)] bg-[var(--surface-2)] px-2 text-[12px] text-[var(--text-1)]";

/**
 * Shows a failure the way its code asks: field errors next to the fields,
 * the rest as a toast. 404s re-read the list (the hooks do that on settle).
 */
function report(err: unknown, setErrors?: (e: Record<string, string>) => void): ShippingFailure {
  const f = shippingFailure(err);
  if (f.kind === "fields" && setErrors && Object.keys(f.errors).length) setErrors(f.errors);
  if (f.kind === "codeTaken" && setErrors) setErrors({ code: f.message });
  toast.error(f.message);
  return f;
}

/** Disabled with a reason for read-only staff. */
function Gated({ allowed, children }: { allowed: boolean; children: React.ReactElement }) {
  if (allowed) return children;
  return (
    <Tooltip content={READ_ONLY_HINT}>
      <span className="inline-flex">{children}</span>
    </Tooltip>
  );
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
  const [archiving, setArchiving] = React.useState<{ w: Warehouse; blocked: ShippingFailure | null } | null>(null);

  const orgName = (id: string | null) => (id ? orgs.data?.find((o) => o.id === id)?.name ?? null : null);

  const patch = (w: Warehouse, body: { isActive?: boolean; isDefault?: boolean }, done: string) =>
    update.mutate({ id: w.id, body }, { onSuccess: () => toast.success(done), onError: (e) => report(e) });

  const columns: Column<Warehouse>[] = [
    {
      key: "name",
      header: "Warehouse",
      cell: (w) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-1)]">
            {w.name}
            {w.isDefault ? (
              <Tooltip content="New orders ship from here unless the organization has its own default.">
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
    {
      key: "country",
      header: "Country",
      cell: (w) => <span className="whitespace-nowrap text-[12.5px]">{countryLabel(w.countryCode)}</span>,
    },
    {
      key: "owner",
      header: "Belongs to",
      cell: (w) =>
        w.organizationId ? (
          <span className="text-[12.5px]">
            {orgName(w.organizationId) ?? <Mono className="text-[10.5px]">{w.organizationId.slice(0, 8)}</Mono>}
          </span>
        ) : (
          <span className="text-[12.5px] text-[var(--text-3)]">Platform (any organization)</span>
        ),
    },
    {
      key: "active",
      header: "Active",
      cell: (w) => (
        <Gated allowed={canManage}>
          <ActiveSwitch
            on={w.isActive}
            label={w.isActive ? `Deactivate ${w.name}` : `Activate ${w.name}`}
            disabled={!canManage || (update.isPending && update.variables?.id === w.id)}
            onToggle={() =>
              patch(
                w,
                { isActive: !w.isActive },
                w.isActive
                  ? w.isDefault
                    ? `${w.name} deactivated — it is no longer the default`
                    : `${w.name} deactivated`
                  : `${w.name} activated`
              )
            }
          />
        </Gated>
      ),
    },
    {
      key: "actions",
      header: "",
      cell: (w) => (
        <span className="flex justify-end gap-1">
          {!w.isDefault && w.isActive ? (
            <Gated allowed={canManage}>
              <Button
                variant="ghost"
                size="sm"
                disabled={!canManage}
                loading={update.isPending && update.variables?.id === w.id}
                onClick={() => patch(w, { isDefault: true }, `${w.name} is now the default`)}
              >
                Make default
              </Button>
            </Gated>
          ) : null}
          <Gated allowed={canManage}>
            <Button variant="ghost" size="sm" disabled={!canManage} onClick={() => setEditing(w)} aria-label={`Edit ${w.name}`}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          </Gated>
          <Gated allowed={canManage}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canManage}
              onClick={() => setArchiving({ w, blocked: null })}
              aria-label={`Archive ${w.name}`}
            >
              <Archive className="h-3.5 w-3.5" />
            </Button>
          </Gated>
        </span>
      ),
    },
  ];

  const a = archiving;
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Warehouses"
        description="Where order lines ship from. A warehouse only ships for markets that cover its country. One default per organization, and one for the platform."
        action={
          <span className="flex items-center gap-2">
            <Toggle checked={includeInactive} onChange={setIncludeInactive} label="Include inactive" />
            <Gated allowed={canManage}>
              <Button variant="primary" size="sm" disabled={!canManage} onClick={() => setEditing("new")}>
                <Plus className="h-3.5 w-3.5" />
                Warehouse
              </Button>
            </Gated>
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
              description="Without one, order lines carry no warehouse and only rates for any warehouse apply."
            />
          }
        />
      )}

      {editing ? <WarehouseDialog warehouse={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}

      <ActionDialog
        open={!!a}
        title={`Archive ${a?.w.name ?? "warehouse"}?`}
        body={
          a?.blocked?.kind === "hasRates" ? (
            <div className="flex items-start gap-2 rounded-[8px] border border-[rgba(204,92,92,0.25)] bg-[var(--danger-dim)] px-3 py-2.5 text-[12.5px] text-[var(--text-1)]">
              <AlertTriangle className="mt-[1px] h-3.5 w-3.5 shrink-0 text-[var(--danger)]" aria-hidden />
              <span>
                Active shipping rates are tied to this warehouse and would never apply once it is archived.{" "}
                {a.blocked.message}{" "}
                <Link
                  href={ratesForWarehouseHref(a.w.id)}
                  onClick={() => setArchiving(null)}
                  className="font-medium text-[var(--accent)] underline underline-offset-2"
                >
                  Show its rates
                </Link>
              </span>
            </div>
          ) : (
            <>
              New orders stop shipping from it; orders already placed keep it. Its code{" "}
              <span className="font-mono">{a?.w.code}</span> can never be reused. There is no undo — to use it again,
              create a new warehouse with a new code.
            </>
          )
        }
        confirmLabel={a?.blocked ? null : "Archive"}
        busy={archive.isPending}
        onCancel={() => setArchiving(null)}
        onConfirm={() =>
          a &&
          archive.mutate(a.w.id, {
            onSuccess: () => {
              toast.success(`${a.w.name} archived`);
              setArchiving(null);
            },
            onError: (e) => {
              const f = shippingFailure(e);
              if (f.kind === "hasRates") return setArchiving({ w: a.w, blocked: f });
              report(e);
              setArchiving(null);
            },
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
  const markets = useAdminMarkets({ limit: 100 });
  const marketCountries = (markets.data?.items ?? []).flatMap((m) => m.countryCodes);
  // A refused move to another country (409 ORDERS_WAREHOUSE_COUNTRY_MISMATCH).
  const [moveBlocked, setMoveBlocked] = React.useState<Extract<ShippingFailure, { kind: "countryMismatch" }> | null>(null);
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

  const onError = (err: unknown) => {
    const failure = shippingFailure(err);
    if (failure.kind === "countryMismatch") {
      setMoveBlocked(failure);
      setErrors({ countryCode: "Rates in a market without this country are tied to this warehouse." });
      return;
    }
    const f = report(err, setErrors);
    if (f.kind === "gone") onClose();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setMoveBlocked(null);
    if (warehouse) {
      const built = buildWarehouseUpdate(warehouse, form);
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      if (!built.body) return onClose();
      update.mutate({ id: warehouse.id, body: built.body }, { onSuccess: () => (toast.success("Warehouse saved"), onClose()), onError });
    } else {
      const built = buildWarehouseCreate(form);
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      create.mutate(built.body, { onSuccess: (w) => (toast.success(`Warehouse ${w.code} created`), onClose()), onError });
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
            hint={warehouse ? "Fixed once created." : "Letters, digits, - and _. Stored upper-case; never reusable."}
          >
            <Input
              id="wh-code"
              value={form.code}
              readOnly={!!warehouse}
              disabled={!!warehouse}
              onChange={(e) => set("code", e.target.value.toUpperCase())}
              placeholder="BLR-01"
              className="font-mono"
            />
          </Field>
          <Field
            label="Country"
            htmlFor="wh-cc"
            required
            error={errors.countryCode}
            hint="It ships only for markets that cover this country."
          >
            <CountrySelect
              id="wh-cc"
              value={form.countryCode}
              first={marketCountries}
              invalid={!!errors.countryCode}
              onChange={(v) => {
                set("countryCode", v);
                setMoveBlocked(null);
              }}
            />
          </Field>
        </div>
        {warehouse && moveBlocked ? (
          <Banner>
            {moveBlocked.message}{" "}
            <Link
              href={ratesForWarehouseHref(warehouse.id, moveBlocked.marketId)}
              onClick={onClose}
              className="font-medium text-[var(--accent)] underline underline-offset-2"
            >
              Show the rates tied to {warehouse.code}
            </Link>
          </Banner>
        ) : warehouse && form.countryCode && form.countryCode !== warehouse.countryCode ? (
          <p className="text-[11.5px] leading-relaxed text-[var(--text-3)]">
            Moving it to {countryLabel(form.countryCode)} is refused while live rates in a market without that country
            are tied to it.
          </p>
        ) : null}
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
            <Input id="wh-org" value={form.organizationId || "Platform"} disabled readOnly />
          )}
        </Field>
        <Check
          checked={form.isDefault && form.isActive}
          disabled={!form.isActive}
          onChange={(v) => set("isDefault", v)}
          label="Default warehouse"
          help={
            form.isActive
              ? "Clears the default on the organization's (or the platform's) other warehouses."
              : "An inactive warehouse can't be the default."
          }
        />
        {warehouse ? (
          <Check
            checked={form.isActive}
            onChange={(v) => setForm((f) => ({ ...f, isActive: v, isDefault: v ? f.isDefault : false }))}
            label="Active"
            help={
              warehouse.isDefault && !form.isActive
                ? "Deactivating it also clears its default flag."
                : "An inactive warehouse isn't chosen for new orders."
            }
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

export interface RateFilters {
  marketId?: string;
  warehouseId?: string;
  productId?: string;
  includeInactive?: boolean;
}

export function RatesPanel({ initial = {} }: { initial?: RateFilters }) {
  const canManage = useCanManageShipping();
  const [marketId, setMarketId] = React.useState(initial.marketId ?? "");
  const [warehouseId, setWarehouseId] = React.useState(initial.warehouseId ?? "");
  const [productId, setProductId] = React.useState(initial.productId ?? "");
  const [includeInactive, setIncludeInactive] = React.useState(initial.includeInactive ?? false);
  const list = useShippingRates({
    marketId: marketId || undefined,
    warehouseId: warehouseId || undefined,
    productId: productId || undefined,
    includeInactive,
  });
  const markets = useAdminMarkets({ limit: 100 });
  const warehouses = useWarehouses({ includeInactive: true });
  const drops = useProducts({ page: 1, limit: 100 });
  const update = useUpdateShippingRate();
  const archive = useArchiveShippingRate();
  const remove = useDeleteShippingRate();
  const [editing, setEditing] = React.useState<ShippingRate | "new" | null>(null);
  const [archiving, setArchiving] = React.useState<ShippingRate | null>(null);
  const [flow, dispatch] = React.useReducer(deleteFlow, DELETE_IDLE);

  const market = (id: string) => markets.data?.items.find((m) => m.id === id);
  const warehouse = (id: string | null) => (id ? warehouses.data?.find((w) => w.id === id) : null);
  const dropName = (id: string) => drops.data?.items.find((d) => d.id === id)?.name;
  const rateById = (id: string) => list.data?.find((r) => r.id === id) ?? null;

  // Grouped by market, then in the order the server matches them.
  const rows = React.useMemo(() => {
    const code = (id: string) => markets.data?.items.find((m) => m.id === id)?.code ?? id;
    return [...(list.data ?? [])].sort((a, b) => code(a.marketId).localeCompare(code(b.marketId)) || compareRates(a, b));
  }, [list.data, markets.data]);

  const filtered = !!(marketId || warehouseId || productId);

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
      key: "warehouse",
      header: "Warehouse",
      cell: (r) => {
        if (!r.warehouseId) return <span className="text-[12px] text-[var(--text-3)]">Any</span>;
        const w = warehouse(r.warehouseId);
        const ignored = rateIgnoredAtCheckout(r, w, market(r.marketId));
        return (
          <span className="flex flex-col items-start gap-0.5">
            <span className="flex items-center gap-1.5">
              <Mono className="text-[10.5px]">{w?.code ?? r.warehouseId.slice(0, 8)}</Mono>
              {w ? <CountryTag code={w.countryCode} /> : null}
            </span>
            {ignored ? (
              <Tooltip content={IGNORED_RATE_MESSAGE}>
                <span>
                  <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                    <AlertTriangle className="h-2.5 w-2.5" /> Outside market · ignored
                  </Badge>
                </span>
              </Tooltip>
            ) : null}
          </span>
        );
      },
    },
    { key: "provider", header: "Provider", cell: (r) => <span className="text-[12.5px]">{r.providerName}</span> },
    {
      key: "target",
      header: "Target",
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
          <span className="text-[12.5px] text-[var(--text-2)]">Whole market</span>
        );
      },
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (r) => (
        <span className="text-[12.5px] tabular-nums">
          {isFreeAmount(r.amount) ? (
            <Badge tone="positive" className="px-1.5 py-0 text-[10px]">Free</Badge>
          ) : (
            formatAmount(r.amount, market(r.marketId)?.currency ?? "")
          )}
          <span className="ml-1 text-[11px] text-[var(--text-3)]">{r.perUnit ? "per unit" : "per line"}</span>
        </span>
      ),
    },
    { key: "priority", header: "Priority", numeric: true, cell: (r) => <span className="text-[12px] tabular-nums">{r.priority}</span> },
    {
      key: "active",
      header: "Active",
      cell: (r) => (
        <Gated allowed={canManage}>
          <ActiveSwitch
            on={r.isActive}
            label={r.isActive ? "Deactivate rate" : "Activate rate"}
            disabled={!canManage || (update.isPending && update.variables?.id === r.id)}
            onToggle={() =>
              update.mutate(
                { id: r.id, body: { isActive: !r.isActive } },
                { onSuccess: () => toast.success(r.isActive ? "Rate deactivated" : "Rate activated"), onError: (e) => report(e) }
              )
            }
          />
        </Gated>
      ),
    },
    {
      key: "actions",
      header: "",
      cell: (r) => (
        <span className="flex justify-end gap-1">
          <Gated allowed={canManage}>
            <Button variant="ghost" size="sm" disabled={!canManage} onClick={() => setEditing(r)} aria-label="Edit rate">
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          </Gated>
          <Gated allowed={canManage}>
            <Button variant="ghost" size="sm" disabled={!canManage} onClick={() => setArchiving(r)} aria-label="Archive rate">
              <Archive className="h-3.5 w-3.5" />
            </Button>
          </Gated>
          <Gated allowed={canManage}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canManage}
              onClick={() => dispatch({ type: "open", rateId: r.id })}
              aria-label="Delete rate permanently"
              className="text-[var(--danger)] hover:text-[var(--danger)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </Gated>
        </span>
      ),
    },
  ];

  const target = flow.step === "idle" ? null : rateById(flow.rateId);
  const targetLabel = target
    ? `${target.providerName} · ${isFreeAmount(target.amount) ? "free" : formatAmount(target.amount, market(target.marketId)?.currency ?? "")}`
    : "this rate";

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Shipping rates"
        description="What shipping costs per order line, in each market's currency, tax included."
        action={
          <Gated allowed={canManage}>
            <Button variant="primary" size="sm" disabled={!canManage} onClick={() => setEditing("new")}>
              <Plus className="h-3.5 w-3.5" />
              Rate
            </Button>
          </Gated>
        }
      />
      <RuleExplainer />
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--hairline)] px-4 py-2.5">
        <select value={marketId} onChange={(e) => setMarketId(e.target.value)} aria-label="Filter by market" className={filterSelectCls}>
          <option value="">All markets</option>
          {(markets.data?.items ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} ({m.currency})
            </option>
          ))}
        </select>
        <select
          value={warehouseId}
          onChange={(e) => setWarehouseId(e.target.value)}
          aria-label="Filter by warehouse"
          className={filterSelectCls}
        >
          <option value="">All warehouses</option>
          {(warehouses.data ?? []).map((w) => (
            <option key={w.id} value={w.id}>
              {warehouseOption(w)}
            </option>
          ))}
          {/* Arrived by link for a warehouse not in the list (archived meanwhile). */}
          {warehouseId && warehouses.data && !warehouses.data.some((w) => w.id === warehouseId) ? (
            <option value={warehouseId}>{warehouseId.slice(0, 8)}</option>
          ) : null}
        </select>
        <div className="w-[220px]">
          <DropPicker
            size="sm"
            value={productId || undefined}
            onChange={(v) => setProductId(v ?? "")}
            placeholder="All drops"
            aria-label="Filter by drop"
          />
        </div>
        <Toggle checked={includeInactive} onChange={setIncludeInactive} label="Include inactive" />
        {filtered ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setMarketId("");
              setWarehouseId("");
              setProductId("");
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
      {list.isLoading ? (
        <TableSkeleton rows={4} cols={8} />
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
              description={
                filtered
                  ? "No rate matches these filters."
                  : "With no rates every line ships free."
              }
            />
          }
        />
      )}

      {editing ? <RateDialog rate={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}

      {/* Archive: reversible only by creating a new rate. */}
      <ActionDialog
        open={!!archiving}
        title="Archive this rate?"
        body={
          <>
            New orders stop using it: the next most specific rate applies, or free shipping. Orders already placed keep
            what they were charged, and its history is kept. Archiving can&rsquo;t be undone — to bring it back, create
            a new rate with the same settings.
          </>
        }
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
            onError: (e) => {
              report(e);
              setArchiving(null);
            },
          })
        }
      />

      {/* Permanent delete: red, separate from archive, falls back to archive on 409. */}
      <ActionDialog
        open={flow.step === "confirm" || flow.step === "deleting"}
        tone="danger"
        title="Delete this rate permanently?"
        body={
          <>
            <span className="font-medium text-[var(--text-1)]">{targetLabel}</span> will be deleted for good.{" "}
            <span className="font-medium text-[var(--danger)]">This cannot be undone.</span> It only works for a rate that
            has never been used on an order; a rate that has can only be archived.
          </>
        }
        confirmLabel="Delete permanently"
        busy={flow.step === "deleting"}
        onCancel={() => dispatch({ type: "cancel" })}
        onConfirm={() => {
          if (flow.step !== "confirm") return;
          const id = flow.rateId;
          dispatch({ type: "confirm" });
          remove.mutate(id, {
            onSuccess: () => {
              toast.success("Rate deleted permanently");
              dispatch({ type: "deleted" });
            },
            onError: (e) => {
              const f = shippingFailure(e);
              if (f.kind !== "inUse") report(e);
              dispatch({ type: "failed", failure: f });
            },
          });
        }}
      />
      <ActionDialog
        open={flow.step === "inUse" || flow.step === "archiving"}
        title="This rate can only be archived"
        body={
          <>
            This rate has been used on an order, so it can only be archived. Archiving stops it applying to new orders
            and keeps its history; orders already placed are not changed. It can&rsquo;t be undone — to bring it back,
            create a new rate.
          </>
        }
        confirmLabel="Archive instead"
        busy={flow.step === "archiving"}
        onCancel={() => dispatch({ type: "cancel" })}
        onConfirm={() => {
          if (flow.step !== "inUse") return;
          const id = flow.rateId;
          dispatch({ type: "archive" });
          archive.mutate(id, {
            onSuccess: () => {
              toast.success("Rate archived");
              dispatch({ type: "archived" });
            },
            onError: (e) => {
              report(e);
              dispatch({ type: "failed", failure: shippingFailure(e) });
            },
          });
        }}
      />
    </Panel>
  );
}

function RuleExplainer() {
  return (
    <div className="flex items-start gap-2 border-b border-[var(--hairline)] bg-[var(--surface-2)] px-4 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-3)]">
      <Info className="mt-[2px] h-3.5 w-3.5 shrink-0" aria-hidden />
      <div className="space-y-1">
        <p>
          <span className="font-medium text-[var(--text-2)]">Which warehouse a line ships from:</span> the
          organization&rsquo;s default active warehouse, else the platform&rsquo;s — but only among warehouses in one of
          the order market&rsquo;s countries. If the market has none, rates tied to a warehouse don&rsquo;t apply; only
          rates for any warehouse do.
        </p>
        <p>
          <span className="font-medium text-[var(--text-2)]">Which rate applies to a line:</span> the most specific one —
          a drop, then a category, then the whole market. At the same level, a rate tied to the line&rsquo;s warehouse
          beats one for any warehouse, then the higher priority wins. A rate tied to a different warehouse never applies.{" "}
          <span className="font-medium text-[var(--text-2)]">No matching rate means free shipping.</span>
        </p>
        <p>
          Shipping is added on top of the tax-inclusive price and isn&rsquo;t taxed. Editing a rate never changes orders
          already placed: each order line keeps the shipping it was charged.
        </p>
      </div>
    </div>
  );
}

function RateDialog({ rate, onClose }: { rate: ShippingRate | null; onClose: () => void }) {
  const create = useCreateShippingRate();
  const update = useUpdateShippingRate();
  const markets = useAdminMarkets({ limit: 100 });
  // Edit: every warehouse, to name the fixed one. Create: see `served` below.
  const allWarehouses = useWarehouses({ includeInactive: true }, !!rate);
  const drops = useProducts({ page: 1, limit: 100 });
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
  const chosenMarket = markets.data?.items.find((m) => m.id === form.marketId);
  const currency = chosenMarket?.currency ?? "";

  // Market first, then only the warehouses in that market's countries.
  const served = useWarehouses({ marketId: form.marketId || undefined }, !rate && !!form.marketId);
  // A failed load offers only "Any warehouse" rather than spinning forever.
  const choice = warehouseChoice(form.marketId, served.isSuccess ? served.data : served.isError ? [] : undefined);
  // Derived, not synced: a warehouse the new market's list no longer has is
  // dropped (shown and sent as "Any warehouse").
  const warehouseId = rate ? form.warehouseId : reconcileWarehouse(form.warehouseId, choice);

  const onError = (err: unknown) => {
    const failure = shippingFailure(err);
    if (failure.kind === "countryMismatch") {
      // The list was stale (a warehouse moved meanwhile): re-read it.
      setErrors({ warehouseId: failure.message });
      served.refetch();
      return;
    }
    const f = report(err, setErrors);
    if (f.kind === "gone") onClose();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (rate) {
      const built = buildRateUpdate(rate, form);
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      if (!built.body) return onClose();
      update.mutate({ id: rate.id, body: built.body }, { onSuccess: () => (toast.success("Rate saved"), onClose()), onError });
    } else {
      const built = buildRateCreate({ ...form, warehouseId });
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      create.mutate(built.body, { onSuccess: () => (toast.success("Rate created"), onClose()), onError });
    }
  };

  return (
    <FormDialog title={rate ? "Edit shipping rate" : "New shipping rate"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 px-4 py-4">
        {rate ? (
          <>
            <p className="rounded-[8px] bg-[var(--surface-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-3)]">
              A rate can&rsquo;t be retargeted. To change its market, warehouse, drop or category, create a new rate and
              archive this one.
            </p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-[8px] border border-[var(--hairline)] px-3 py-2.5 text-[12px]">
              <ReadOnly label="Market">
                {(() => {
                  const m = markets.data?.items.find((x) => x.id === rate.marketId);
                  return m ? `${m.name} (${m.currency})` : rate.marketId.slice(0, 8);
                })()}
              </ReadOnly>
              <ReadOnly label="Warehouse">
                {(() => {
                  if (!rate.warehouseId) return "Any";
                  const w = allWarehouses.data?.find((x) => x.id === rate.warehouseId);
                  return w ? `${w.code} (${countryFlag(w.countryCode)} ${w.countryCode})` : rate.warehouseId.slice(0, 8);
                })()}
              </ReadOnly>
              <ReadOnly label="Target">
                {initial.kind === "drop"
                  ? `Drop: ${drops.data?.items.find((d) => d.id === rate.productId)?.name ?? rate.productId?.slice(0, 8)}`
                  : initial.kind === "category"
                    ? `Category: ${humanize(rate.category ?? "")}`
                    : "Whole market"}
              </ReadOnly>
            </dl>
            {rateIgnoredAtCheckout(
              rate,
              allWarehouses.data?.find((w) => w.id === rate.warehouseId),
              markets.data?.items.find((m) => m.id === rate.marketId)
            ) ? (
              <Banner tone="warning">{IGNORED_RATE_MESSAGE}</Banner>
            ) : null}
          </>
        ) : (
          <>
            <Field
              label="1. Market"
              htmlFor="rt-market"
              required
              error={errors.marketId}
              hint={
                chosenMarket
                  ? `In ${chosenMarket.currency}. Countries: ${chosenMarket.countryCodes.join(", ") || "none"}.`
                  : "Pick the market first: the rate is in its currency, and it decides which warehouses can be used."
              }
            >
              <select
                id="rt-market"
                value={form.marketId}
                onChange={(e) => {
                  set("marketId", e.target.value);
                  setErrors((er) => ({ ...er, marketId: undefined, warehouseId: undefined }));
                }}
                className={selectCls}
              >
                <option value="">Choose…</option>
                {(markets.data?.items ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.currency})
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="2. Warehouse"
              htmlFor="rt-wh"
              error={errors.warehouseId}
              hint={
                choice.state === "pickMarket"
                  ? "Choose a market first."
                  : choice.state === "loading"
                    ? "Loading the warehouses in this market's countries…"
                    : served.isError
                      ? "Couldn't load this market's warehouses, so only Any warehouse is offered."
                      : choice.state === "none"
                      ? "This market has no warehouse in its countries, so only Any warehouse is possible."
                      : "Only warehouses in this market's countries. Any: whichever the line ships from."
              }
            >
              <select
                id="rt-wh"
                value={warehouseId}
                disabled={choice.state !== "some"}
                onChange={(e) => {
                  set("warehouseId", e.target.value);
                  setErrors((er) => ({ ...er, warehouseId: undefined }));
                }}
                className={selectCls}
              >
                <option value="">Any warehouse</option>
                {choice.state === "some"
                  ? choice.options.map((w) => (
                      <option key={w.id} value={w.id}>
                        {warehouseOption(w)}
                      </option>
                    ))
                  : null}
              </select>
            </Field>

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
                      onClick={() => set("target", k)}
                      className={cn(
                        "pressable h-7 rounded-[6px] border px-2.5 text-[12px] transition-colors",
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
                  <DropPicker value={form.productId || undefined} onChange={(v) => set("productId", v ?? "")} invalid={!!errors.productId} />
                ) : form.target === "category" ? (
                  <>
                    <Input
                      list="rt-categories"
                      value={form.category}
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
          </>
        )}

        <Field label="Provider" htmlFor="rt-provider" required error={errors.providerName} hint="Carrier or service, shown on the order.">
          <Input id="rt-provider" value={form.providerName} onChange={(e) => set("providerName", e.target.value)} placeholder="Delhivery" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label={`Amount${currency ? ` (${currency})` : ""}`}
            htmlFor="rt-amount"
            required
            error={errors.amount}
            hint="Tax included, at most 2 decimals. 0.00 = free."
          >
            <Input
              id="rt-amount"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="60.00"
            />
          </Field>
          <Field label="Priority" htmlFor="rt-priority" error={errors.priority} hint="-1000 to 1000; higher wins a tie.">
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

/** "BLR-01 — Bengaluru (🇮🇳 IN)" — every warehouse dropdown shows the country. */
function warehouseOption(w: Warehouse) {
  return `${w.code} — ${w.name} (${countryFlag(w.countryCode)} ${w.countryCode})${w.isActive ? "" : " · inactive"}`;
}

function CountryTag({ code }: { code: string }) {
  return (
    <Tooltip content={countryName(code)}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] text-[var(--text-2)]">
        <span aria-hidden>{countryFlag(code)}</span>
        <span className="font-mono text-[11px]">{code}</span>
      </span>
    </Tooltip>
  );
}

/**
 * ISO alpha-2 dropdown, upper-case values. `first` (e.g. the countries the
 * markets cover) are listed on top.
 */
function CountrySelect({
  id,
  value,
  onChange,
  first = [],
  invalid,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  first?: string[];
  invalid?: boolean;
}) {
  const top = [...new Set(first.map((c) => c.toUpperCase()))].filter((c) => COUNTRY_CODES.includes(c)).sort();
  const rest = COUNTRY_CODES.filter((c) => !top.includes(c));
  const byName = (a: string, b: string) => countryName(a).localeCompare(countryName(b));
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid || undefined}
      className={cn(selectCls, invalid && "border-[var(--danger)]")}
    >
      <option value="">Choose a country…</option>
      {value && !COUNTRY_CODES.includes(value) ? <option value={value}>{value}</option> : null}
      {top.length ? (
        <optgroup label="In your markets">
          {top.sort(byName).map((c) => (
            <option key={`m-${c}`} value={c}>
              {countryLabel(c)}
            </option>
          ))}
        </optgroup>
      ) : null}
      <optgroup label={top.length ? "All countries" : "Countries"}>
        {[...rest].sort(byName).map((c) => (
          <option key={c} value={c}>
            {countryLabel(c)}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

function Banner({ tone = "danger", children }: { tone?: "danger" | "warning"; children: React.ReactNode }) {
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

function ReadOnly({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] uppercase tracking-wide text-[var(--text-3)]">{label}</dt>
      <dd className="truncate text-[var(--text-1)]">{children}</dd>
    </div>
  );
}

function ActiveSwitch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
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

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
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
function ActionDialog({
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
