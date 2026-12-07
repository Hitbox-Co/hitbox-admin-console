"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { useCreateDiscount, useUpdateDiscount } from "@/lib/api/hooks";
import { cn } from "@/lib/cn";
import {
  EMPTY_DISCOUNT_FORM,
  FIXED_CURRENCIES,
  STATUS_HELP,
  TARGET_KIND_LABEL,
  buildDiscountBody,
  buildDiscountUpdate,
  formFromDiscount,
  type DiscountFailure,
  type DiscountForm,
  type FieldErrors,
} from "@/lib/discounts";
import type { Discount, DiscountScope, DiscountTargetKind, DiscountType } from "@/lib/types";
import { Button, Field, Input, Textarea } from "@/components/ui/primitives";
import { Banner, Check, DialogButtons, FormDialog } from "@/components/ui/dialogs";
import { TargetRefInput, reportDiscountError, selectCls, useMarketInfo } from "./discount-shared";

/**
 * Create (POST /) or edit (PATCH /:id) a discount. Money is typed in major
 * units and sent as integer minor units; the percent is typed with two
 * decimals and sent as basis points. On edit only changed fields are sent,
 * and targets / markets go whole (they replace the list) only when changed.
 */
export function DiscountFormDialog({
  discount,
  onClose,
  onCreated,
}: {
  discount: Discount | null;
  onClose: () => void;
  onCreated?: (d: Discount) => void;
}) {
  const editing = !!discount;
  const [form, setForm] = React.useState<DiscountForm>(() => (discount ? formFromDiscount(discount) : EMPTY_DISCOUNT_FORM));
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [failure, setFailure] = React.useState<DiscountFailure | null>(null);
  const { markets, label: marketLabel, isLoading: marketsLoading, isError: marketsError } = useMarketInfo();
  // A market already on the discount but missing from the list keeps its stored currency.
  const marketInfo = React.useMemo(
    () => [
      ...markets,
      ...(discount?.markets ?? [])
        .filter((m) => !markets.some((x) => x.id === m.marketId))
        .map((m) => ({ id: m.marketId, currency: m.currency ?? "", label: marketLabel(m.marketId) })),
    ],
    [markets, discount, marketLabel]
  );
  const create = useCreateDiscount();
  const update = useUpdateDiscount();
  const busy = create.isPending || update.isPending;

  const set = <K extends keyof DiscountForm>(k: K, v: DiscountForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const onFail = (err: unknown) => {
    const f = reportDiscountError(err);
    setFailure(f);
    if (Object.keys(f.fields).length) setErrors(f.fields);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (discount) {
      const built = buildDiscountUpdate(form, discount, marketInfo);
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      if (!built.body) {
        toast.message("Nothing changed.");
        return onClose();
      }
      update.mutate(
        { id: discount.id, body: built.body },
        { onSuccess: () => (toast.success("Discount saved."), onClose()), onError: onFail }
      );
    } else {
      const built = buildDiscountBody(form, marketInfo);
      if (!built.ok) return setErrors(built.errors);
      setErrors({});
      create.mutate(built.body, {
        onSuccess: (d) => {
          toast.success("Discount created. Add codes to it next.");
          onCreated?.(d);
          onClose();
        },
        onError: onFail,
      });
    }
  };

  const selected = new Set(form.markets.map((m) => m.marketId));
  const toggleMarket = (id: string, on: boolean) =>
    set("markets", on ? [...form.markets, { marketId: id, fixed: "" }] : form.markets.filter((m) => m.marketId !== id));
  // Markets already on the discount that the list doesn't show (archived, or the list is unreadable).
  const unknownMarkets = form.markets.filter((m) => !markets.some((x) => x.id === m.marketId));
  const fieldErrorCount = Object.keys(errors).length;

  return (
    <FormDialog title={editing ? `Edit ${discount.name}` : "New discount"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-5 px-4 py-4" noValidate>
        {failure && !Object.keys(failure.fields).length ? (
          <Banner>
            {failure.message} <code className="ml-1 font-mono text-[11px] text-[var(--text-3)]">{failure.code}</code>
          </Banner>
        ) : fieldErrorCount ? (
          <Banner tone="warning">
            {fieldErrorCount === 1 ? "One field needs" : `${fieldErrorCount} fields need`} attention.
            {failure ? <code className="ml-1 font-mono text-[11px] text-[var(--text-3)]">{failure.code}</code> : null}
          </Banner>
        ) : null}

        <Section title="Basics">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required error={errors.name}>
              <Input value={form.name} invalid={!!errors.name} onChange={(e) => set("name", e.target.value)} placeholder="Diwali 10 % off" />
            </Field>
            <Field
              label="Campaign key"
              required={!editing}
              error={errors.campaignKey}
              hint={editing ? "Fixed once the discount is created." : "Unique. Letters, digits, - and _. Can't be changed later."}
            >
              <Input
                value={form.campaignKey}
                disabled={editing}
                invalid={!!errors.campaignKey}
                onChange={(e) => set("campaignKey", e.target.value)}
                placeholder="diwali-2026"
                className="font-mono"
              />
            </Field>
          </div>
          <Field label="Description" error={errors.description} hint="For staff only.">
            <Textarea rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <Field label="Status" error={errors.status} hint={STATUS_HELP[form.status]}>
            <select className={selectCls} value={form.status} onChange={(e) => set("status", e.target.value as DiscountForm["status"])}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
            </select>
          </Field>
        </Section>

        <Section title="What it takes off">
          <Choice<DiscountType>
            label="Type"
            value={form.type}
            onChange={(v) => set("type", v)}
            options={[
              ["PERCENTAGE", "Percentage"],
              ["FIXED_AMOUNT", "Fixed amount"],
              ["FREE_SHIPPING", "Free shipping"],
            ]}
          />
          <div className="grid gap-3 sm:grid-cols-3">
            {form.type === "PERCENTAGE" ? (
              <>
                <Field label="Percent off" required error={errors.percent} hint="0.01 to 100, two decimals.">
                  <Suffixed suffix="%">
                    <Input inputMode="decimal" value={form.percent} invalid={!!errors.percent} onChange={(e) => set("percent", e.target.value)} placeholder="10.00" />
                  </Suffixed>
                </Field>
                <Field label="Most it can take off" error={errors.maxDiscount} hint="Empty: no cap.">
                  <Input inputMode="decimal" value={form.maxDiscount} invalid={!!errors.maxDiscount} onChange={(e) => set("maxDiscount", e.target.value)} placeholder="500.00" />
                </Field>
              </>
            ) : form.type === "FIXED_AMOUNT" ? (
              <p className="text-[12px] leading-relaxed text-[var(--text-3)] sm:col-span-2">
                Set the amount off for each market below, in that market&rsquo;s currency ({FIXED_CURRENCIES.join(" or ")}). There
                is no conversion between currencies.
              </p>
            ) : (
              <p className="text-[12px] leading-relaxed text-[var(--text-3)] sm:col-span-2">
                Waives the shipping of the eligible items. Prices and tax are unchanged.
              </p>
            )}
            <Field label="Minimum order" error={errors.minOrder} hint="Before discount, shipping excluded. Empty: none.">
              <Input inputMode="decimal" value={form.minOrder} invalid={!!errors.minOrder} onChange={(e) => set("minOrder", e.target.value)} placeholder="1000.00" />
            </Field>
          </div>
          {form.type === "PERCENTAGE" || form.minOrder.trim() ? (
            <p className="text-[11.5px] leading-relaxed text-[var(--text-3)]">
              The cap and the minimum are one number used in the order&rsquo;s own currency: 500.00 means ₹500 on an INR
              order and $500 on a USD order. Limit the markets below if that matters.
            </p>
          ) : null}
        </Section>

        <Section title="What it applies to">
          <Choice<DiscountScope>
            label="Scope"
            value={form.scope}
            onChange={(v) => set("scope", v)}
            options={[
              ["ORDER", "Whole order"],
              ["PRODUCT", "Specific items"],
            ]}
          />
          <p className="text-[11.5px] leading-relaxed text-[var(--text-3)]">
            {form.scope === "ORDER"
              ? "Whole order: every item counts. An EXCLUDE target makes the code unusable while that item is in the cart."
              : "Specific items: only the INCLUDE targets are discounted. An EXCLUDE target just isn't discounted; the rest of the order still is."}
          </p>
          {errors.targets ? <p className="text-[11px] text-[var(--danger)]">{errors.targets}</p> : null}
          <div className="space-y-2">
            {form.targets.map((t, i) => (
              <div key={i} className="space-y-1">
                <div className="grid grid-cols-[110px_120px_1fr_auto] items-center gap-2">
                  <select
                    aria-label="Mode"
                    className={selectCls}
                    value={t.mode}
                    onChange={(e) =>
                      set("targets", form.targets.map((x, j) => (j === i ? { ...x, mode: e.target.value as typeof t.mode } : x)))
                    }
                  >
                    <option value="INCLUDE">Include</option>
                    <option value="EXCLUDE">Exclude</option>
                  </select>
                  <select
                    aria-label="Kind"
                    className={selectCls}
                    value={t.kind}
                    onChange={(e) =>
                      set(
                        "targets",
                        form.targets.map((x, j) => (j === i ? { ...x, kind: e.target.value as DiscountTargetKind, targetRef: "" } : x))
                      )
                    }
                  >
                    {(Object.keys(TARGET_KIND_LABEL) as DiscountTargetKind[]).map((k) => (
                      <option key={k} value={k}>
                        {TARGET_KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                  <TargetRefInput
                    kind={t.kind}
                    value={t.targetRef}
                    invalid={!!errors[`target.${i}`]}
                    listId={`dt-cat-${i}`}
                    onChange={(v) => set("targets", form.targets.map((x, j) => (j === i ? { ...x, targetRef: v } : x)))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove target"
                    onClick={() => set("targets", form.targets.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {errors[`target.${i}`] ? <p className="text-[11px] text-[var(--danger)]">{errors[`target.${i}`]}</p> : null}
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => set("targets", [...form.targets, { kind: "PRODUCT", mode: "INCLUDE", targetRef: "" }])}
            >
              <Plus className="h-3.5 w-3.5" />
              Add target
            </Button>
          </div>
        </Section>

        <Section title="Markets">
          <p className="text-[11.5px] leading-relaxed text-[var(--text-3)]">
            {form.type === "FIXED_AMOUNT"
              ? "Pick each market the discount works in, with its amount off."
              : "None selected: every market. Otherwise only the ones selected."}
          </p>
          {errors.markets ? <p className="text-[11px] text-[var(--danger)]">{errors.markets}</p> : null}
          {marketsLoading ? (
            <p className="text-[12px] text-[var(--text-3)]">Loading markets…</p>
          ) : marketsError ? (
            <Banner tone="warning">The market list can&rsquo;t be read with your permissions, so markets can&rsquo;t be changed here.</Banner>
          ) : (
            <div className="space-y-1.5">
              {markets.map((m) => {
                const row = form.markets.find((x) => x.marketId === m.id);
                const err = errors[`market.${m.id}`];
                return (
                  <div key={m.id} className="space-y-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex min-w-[240px] items-center gap-2 text-[13px] text-[var(--text-1)]">
                        <input
                          type="checkbox"
                          checked={selected.has(m.id)}
                          onChange={(e) => toggleMarket(m.id, e.target.checked)}
                          className="h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                        {m.label}
                      </label>
                      {row && form.type === "FIXED_AMOUNT" ? (
                        <Suffixed suffix={m.currency} className="w-[180px]">
                          <Input
                            aria-label={`Amount off in ${m.currency}`}
                            inputMode="decimal"
                            value={row.fixed}
                            invalid={!!err}
                            placeholder="200.00"
                            onChange={(e) =>
                              set("markets", form.markets.map((x) => (x.marketId === m.id ? { ...x, fixed: e.target.value } : x)))
                            }
                          />
                        </Suffixed>
                      ) : null}
                    </div>
                    {err ? <p className="text-[11px] text-[var(--danger)]">{err}</p> : null}
                  </div>
                );
              })}
              {unknownMarkets.map((m) => (
                <p key={m.marketId} className="text-[12px] text-[var(--text-3)]">
                  Also on this discount: {marketLabel(m.marketId)} (not in the market list).{" "}
                  <button type="button" className="underline" onClick={() => toggleMarket(m.marketId, false)}>
                    Remove
                  </button>
                </p>
              ))}
            </div>
          )}
        </Section>

        <Section title="When">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts" error={errors.startsAt} hint="Your local time. Empty: as soon as it is active.">
              <Input type="datetime-local" value={form.startsAt} invalid={!!errors.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
            </Field>
            <Field label="Ends" error={errors.endsAt} hint="Must be after the start. Empty: no end.">
              <Input type="datetime-local" value={form.endsAt} invalid={!!errors.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
            </Field>
          </div>
        </Section>

        <Section title="Who and how">
          <div className="grid gap-2 sm:grid-cols-2">
            <Check
              checked={form.isAutomatic}
              onChange={(v) => set("isAutomatic", v)}
              label="Automatic"
              help="Applies with no code to every order that qualifies."
            />
            <Check
              checked={form.combinable}
              onChange={(v) => set("combinable", v)}
              label="Combinable"
              help="Stacks with other combinable automatic offers. Off: it stands alone."
            />
            <Check
              checked={form.firstOrderOnly}
              onChange={(v) => set("firstOrderOnly", v)}
              label="First order only"
              help="Only for a buyer with no earlier paid order."
            />
            <Check
              checked={form.newUserOnly}
              onChange={(v) => set("newUserOnly", v)}
              label="New customers only"
              help="Account created within the window below, and no paid order."
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            {form.newUserOnly ? (
              <Field label="New-customer window (days)" error={errors.newUserWindowDays}>
                <Input inputMode="numeric" value={form.newUserWindowDays} invalid={!!errors.newUserWindowDays} onChange={(e) => set("newUserWindowDays", e.target.value)} />
              </Field>
            ) : null}
            <Field label="Priority" error={errors.priority} hint="Higher applies first.">
              <Input inputMode="numeric" value={form.priority} invalid={!!errors.priority} onChange={(e) => set("priority", e.target.value)} />
            </Field>
            <Field label="Uses in total" error={errors.maxRedemptions} hint="All codes together. Empty: no limit.">
              <Input inputMode="numeric" value={form.maxRedemptions} invalid={!!errors.maxRedemptions} onChange={(e) => set("maxRedemptions", e.target.value)} />
            </Field>
            <Field label="Uses per buyer" error={errors.maxPerUser} hint="Empty: no limit.">
              <Input inputMode="numeric" value={form.maxPerUser} invalid={!!errors.maxPerUser} onChange={(e) => set("maxPerUser", e.target.value)} />
            </Field>
          </div>
        </Section>

        <DialogButtons busy={busy} label={editing ? "Save changes" : "Create discount"} onCancel={onClose} />
      </form>
    </FormDialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-3)]">{title}</legend>
      {children}
    </fieldset>
  );
}

function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(([k, text]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={cn(
            "pressable h-7 rounded-[6px] border px-2.5 text-[12px] transition-colors",
            value === k
              ? "border-[var(--accent)] bg-[var(--accent-dim)] font-medium text-[var(--text-1)]"
              : "border-[var(--hairline)] text-[var(--text-3)] hover:text-[var(--text-2)]"
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Suffixed({ suffix, children, className }: { suffix: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      {children}
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-[var(--text-3)]">{suffix}</span>
    </div>
  );
}
