"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, ArrowRight, Image as ImageIcon, Info } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useAdminMarkets, useCreateBox } from "@/lib/api/hooks";
import {
  BOX_MIXED_ORGS_COPY,
  mixedOrganizations,
  partProblemsById,
  validateParts,
  type PartDraft,
} from "@/lib/boxes";
import { Button, Panel } from "@/components/ui/primitives";
import {
  PriceRows,
  mapServerPriceErrors,
  newPriceDraft,
  toPriceInputs,
  validatePriceDrafts,
  type PriceDraft,
} from "./price-rows";
import {
  EMPTY_DETAILS,
  ProductDetailsFields,
  detailsToInput,
  validateDetails,
  type ProductDetailsDraft,
} from "./product-details-fields";
import { BoxPartsPicker } from "./box-parts-picker";
import type { BoxCreateInput } from "@/lib/types";

/**
 * New box — a drop made of other drops (group-drops.md), sold as one product.
 *
 *   Contents → Box information → Pricing → Save
 *
 * One request: POST /admin/products/groups writes the box, its prices and
 * its parts together. No `skus`, `dropType`, `collectionId`, `artistId` or
 * `organizationId` — a box has no units of its own and takes its owner from
 * its parts.
 *
 * Gallery images are attached on the box's page straight after this saves,
 * exactly as for a drop: an upload needs the box's id first.
 */

type Step = "contents" | "details" | "pricing";

const STEPS: { key: Step; label: string }[] = [
  { key: "contents", label: "Contents" },
  { key: "details", label: "Box information" },
  { key: "pricing", label: "Pricing" },
];

export function BoxCreateForm() {
  const router = useRouter();
  const create = useCreateBox();
  const [step, setStep] = React.useState<Step>("contents");
  const [parts, setParts] = React.useState<PartDraft[]>([]);
  const [problems, setProblems] = React.useState<Map<string, string>>(new Map());
  const [details, setDetails] = React.useState<ProductDetailsDraft>(EMPTY_DETAILS);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const marketsQuery = useAdminMarkets({ isActive: true, limit: 100 });
  const markets = React.useMemo(() => marketsQuery.data?.items ?? [], [marketsQuery.data]);
  const [priceDraft, setPrices] = React.useState<PriceDraft[] | null>(null);
  const seededPrices = React.useMemo(() => {
    if (markets.length === 0) return [];
    const seed = markets.find((m) => m.isDefault) ?? markets[0];
    return [newPriceDraft(seed.code, seed.currency)];
  }, [markets]);
  const prices = priceDraft ?? seededPrices;

  const changeParts = (next: PartDraft[]) => {
    setParts(next);
    // A problem belongs to the part it named; one removed takes its message with it.
    setProblems((prev) => new Map([...prev].filter(([id]) => next.some((p) => p.dropId === id))));
    setErrors((e) => ({ ...e, parts: "" }));
  };

  const checkContents = (): boolean => {
    const msg = validateParts(parts) ?? (mixedOrganizations(parts) ? BOX_MIXED_ORGS_COPY : null);
    setErrors(msg ? { parts: msg } : {});
    return !msg;
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    if (step === "contents") {
      if (checkContents()) setStep("details");
      return;
    }
    if (step === "details") {
      const next = validateDetails(details, "create", true);
      setErrors(next);
      if (Object.keys(next).length === 0) setStep("pricing");
      return;
    }
    const priceErrors = validatePriceDrafts(prices);
    setErrors(priceErrors);
    if (Object.keys(priceErrors).length > 0) return;
    if (!checkContents()) {
      setStep("contents");
      return;
    }

    const { organizationId: _o, artistId: _a, ...fields } = detailsToInput(details);
    void _o;
    void _a;
    const payload: BoxCreateInput = {
      ...fields,
      groupCode: details.groupCode || undefined,
      prices: toPriceInputs(prices),
      parts: parts.map((p) => ({ dropId: p.dropId, quantity: p.quantity })),
    };

    create.mutate(payload, {
      onSuccess: (box) => {
        toast.success(`${box.name} created — add its images next, then submit it for review`);
        router.push(`/products/${box.id}`);
      },
      onError: (err) => {
        if (err instanceof ApiError && err.code === "PRODUCTS_GROUP_PART_INVALID") {
          setProblems(partProblemsById(err.details));
          setErrors({ parts: err.friendly });
          setStep("contents");
          return;
        }
        if (err instanceof ApiError && err.code === "PRODUCTS_GROUP_MIXED_ORGANIZATIONS") {
          setErrors({ parts: BOX_MIXED_ORGS_COPY });
          setStep("contents");
          return;
        }
        if (err instanceof ApiError && err.status === 422) {
          const fields = err.fieldErrors;
          setErrors({ ...fields, ...mapServerPriceErrors(fields, prices) });
          const keys = Object.keys(fields);
          if (keys.some((k) => k.startsWith("parts"))) {
            setErrors((x) => ({ ...x, parts: err.validationSummary ?? err.friendly }));
            setStep("contents");
          } else if (keys.some((k) => k.startsWith("prices"))) setStep("pricing");
          else if (keys.length) setStep("details");
          toast.error(err.validationSummary ?? err.friendly);
          return;
        }
        toast.error(err instanceof ApiError ? err.friendly : "Could not create the box.");
      },
    });
  };

  const at = STEPS.findIndex((s) => s.key === step);

  return (
    <Panel className="mx-auto max-w-3xl overflow-hidden">
      <ol className="flex flex-wrap items-center gap-2 border-b border-[var(--hairline)] px-4 py-2.5 sm:px-6">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2">
            <span
              className={[
                "flex h-4.5 w-4.5 items-center justify-center rounded-full text-[10px] font-medium",
                i === at
                  ? "bg-[var(--accent)] text-white"
                  : i < at
                    ? "bg-[var(--positive-dim)] text-[var(--positive)]"
                    : "bg-[var(--surface-3)] text-[var(--text-3)]",
              ].join(" ")}
            >
              {i + 1}
            </span>
            <span className={i === at ? "text-[12px] font-medium text-[var(--text-1)]" : "text-[12px] text-[var(--text-3)]"}>
              {s.label}
            </span>
            {i < STEPS.length - 1 ? <span className="mx-1 h-px w-5 bg-[var(--hairline-strong)]" aria-hidden /> : null}
          </li>
        ))}
      </ol>

      <form onSubmit={submit}>
        <div className="space-y-4 px-4 py-4 sm:px-6 sm:py-5">
          {step === "contents" ? (
            <BoxPartsPicker
              value={parts}
              onChange={changeParts}
              problems={problems}
              disabled={create.isPending}
              error={errors.parts || undefined}
            />
          ) : step === "details" ? (
            <>
              <ProductDetailsFields
                value={details}
                onChange={setDetails}
                errors={errors}
                mode="create"
                disabled={create.isPending}
                box
              />
              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-[var(--text-3)]">
                <Info className="mt-px h-3 w-3 shrink-0" aria-hidden />
                The box is created as a <strong>Draft</strong>. Its contents can change until it is
                submitted for review.
              </p>
            </>
          ) : marketsQuery.isLoading ? (
            <p className="text-[12px] text-[var(--text-3)]">Loading markets…</p>
          ) : markets.length === 0 ? (
            <p className="flex items-start gap-2 rounded-[8px] border border-[rgba(204,92,92,0.35)] bg-[var(--danger-dim)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-2)]">
              <AlertTriangle className="mt-[1px] h-3.5 w-3.5 shrink-0 text-[var(--danger)]" aria-hidden />
              {marketsQuery.isError
                ? "The market list couldn't be loaded, so this box can't be priced."
                : "No active market exists, so this box can't be priced. Create one under Markets first."}
            </p>
          ) : (
            <>
              <PriceRows
                drafts={prices}
                onChange={setPrices}
                markets={markets}
                errors={errors}
                disabled={create.isPending}
              />
              <p className="flex items-start gap-2 rounded-[8px] border border-[var(--hairline)] bg-[var(--surface-2)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-3)]">
                <Info className="mt-[1px] h-3.5 w-3.5 shrink-0" aria-hidden />
                The box has its own price per market — it isn&rsquo;t the sum of its parts. At checkout
                it is shared across the parts in proportion to their own prices.
              </p>
              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-[var(--text-3)]">
                <ImageIcon className="mt-[1px] h-3 w-3 shrink-0" aria-hidden />
                Gallery images are added on the box&rsquo;s page right after it&rsquo;s created.
              </p>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-[var(--hairline)] px-4 py-3 sm:px-6">
          {step !== "contents" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setStep(step === "pricing" ? "details" : "contents")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => router.push("/products")}>
              Cancel
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            size="sm"
            className="ml-auto"
            loading={create.isPending}
            disabled={step === "pricing" && markets.length === 0}
          >
            {step === "contents" ? "Next — box information" : step === "details" ? "Next — pricing" : "Create box"}
            {step !== "pricing" ? <ArrowRight className="h-3.5 w-3.5" /> : null}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
