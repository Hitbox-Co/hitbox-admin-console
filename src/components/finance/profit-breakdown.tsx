"use client";

import * as React from "react";
import { COST_OF_GOODS_TIP, STRIPE_FEES_TIP, marginPercent } from "@/lib/books";
import { cn } from "@/lib/cn";
import { formatCurrency } from "@/lib/format";
import { Tooltip } from "@/components/ui/primitives";
import { currenciesIn } from "@/components/ui/money";
import type { Money } from "@/lib/types";

/**
 * Net revenue → − Cost of goods → − Stripe fees → − Royalties → = Profit,
 * then margin %, one column per currency. Currencies are never added.
 */
export interface ProfitFigures {
  netRevenue: Money;
  costOfGoods: Money;
  gatewayFees: Money;
  royalties: Money;
  profit: Money;
}

type Row = {
  label: string;
  sign?: "−" | "=";
  money: Money;
  tip?: string;
  note?: string;
  strong?: boolean;
};

export function ProfitBreakdown({
  figures,
  before = [],
  netNote = "Collected less refunded",
  className,
}: {
  /** Under "Net revenue". Empty hides it. */
  netNote?: string;
  figures: ProfitFigures;
  /** Lines shown above the breakdown (gross, collected, refunded). */
  before?: { label: string; money: Money; note?: string }[];
  className?: string;
}) {
  const currencies = currenciesIn(
    ...before.map((b) => b.money),
    figures.netRevenue,
    figures.costOfGoods,
    figures.gatewayFees,
    figures.royalties,
    figures.profit
  );
  if (!currencies.length) {
    return <p className={cn("px-4 py-6 text-[13px] text-[var(--text-3)]", className)}>No money in this window.</p>;
  }

  const rows: Row[] = [
    ...before.map((b) => ({ label: b.label, money: b.money, note: b.note })),
    { label: "Net revenue", money: figures.netRevenue, note: netNote || undefined },
    { label: "Cost of goods", sign: "−", money: figures.costOfGoods, tip: COST_OF_GOODS_TIP },
    { label: "Stripe fees", sign: "−", money: figures.gatewayFees, tip: STRIPE_FEES_TIP },
    { label: "Royalties", sign: "−", money: figures.royalties },
    { label: "Profit", sign: "=", money: figures.profit, strong: true },
  ];

  const cell = (money: Money, c: string, sign?: Row["sign"]) => {
    const raw = money[c];
    if (raw === undefined) return <span className="text-[var(--text-3)]">—</span>;
    const n = Number(raw);
    // A cost line is shown as taken away: "−$100.00", never "$100.00".
    if (sign === "−") return n === 0 ? formatCurrency("0", c) : `−${formatCurrency(raw.replace(/^-/, ""), c)}`;
    return n < 0 ? `−${formatCurrency(raw.replace(/^-/, ""), c)}` : formatCurrency(raw, c);
  };

  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full text-[12.5px]">
        {currencies.length > 1 ? (
          <thead>
            <tr className="border-b border-[var(--hairline)] text-[10.5px] uppercase tracking-[0.04em] text-[var(--text-3)]">
              <th className="px-4 py-2 text-left font-medium">Line</th>
              {currencies.map((c) => (
                <th key={c} className="px-4 py-2 text-right font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody className="divide-y divide-[var(--hairline)]">
          {rows.map((r) => (
            <tr key={r.label} className={r.strong ? "bg-[var(--surface-2)]" : undefined}>
              <td className="px-4 py-2">
                <p className={cn("text-[var(--text-2)]", r.strong && "font-semibold text-[var(--text-1)]")}>
                  {r.sign ? <span className="mr-1 inline-block w-3 text-[var(--text-3)]">{r.sign}</span> : null}
                  {r.tip ? (
                    <Tooltip content={r.tip}>
                      <span className="cursor-help underline decoration-dotted underline-offset-2">{r.label}</span>
                    </Tooltip>
                  ) : (
                    r.label
                  )}
                </p>
                {r.note ? <p className="text-[11px] text-[var(--text-3)]">{r.note}</p> : null}
              </td>
              {currencies.map((c) => (
                <td
                  key={c}
                  className={cn(
                    "tnum px-4 py-2 text-right text-[var(--text-2)]",
                    r.strong && "text-[13.5px] font-semibold text-[var(--text-1)]"
                  )}
                >
                  {cell(r.money, c, r.sign)}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td className="px-4 py-2 text-[11.5px] text-[var(--text-3)]">
              <Tooltip content="Profit ÷ net revenue, within each currency.">
                <span className="cursor-help underline decoration-dotted underline-offset-2">Margin</span>
              </Tooltip>
            </td>
            {currencies.map((c) => (
              <td key={c} className="tnum px-4 py-2 text-right text-[11.5px] text-[var(--text-3)]">
                {marginPercent(figures.profit[c], figures.netRevenue[c]) ?? "—"}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
