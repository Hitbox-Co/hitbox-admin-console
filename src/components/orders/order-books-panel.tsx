"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useFinanceLedger } from "@/lib/api/hooks";
import {
  NO_COST_HINT,
  NO_FEE_HINT,
  categoryLabel,
  orderBooks,
  orderWasPaid,
  signedAmount,
  type BookRow,
} from "@/lib/books";
import { formatDateTime } from "@/lib/format";
import { usePermissions } from "@/components/layout/authz-provider";
import { Panel, PanelHeader, Skeleton } from "@/components/ui/primitives";
import { Amount } from "@/components/ui/money";
import { ErrorState } from "@/components/ui/states";
import type { AdminOrderDetail } from "@/lib/types";

/**
 * The order's books (finance-revenue-ledger.md "What one settled sale
 * books"): sale, cost of goods, Stripe fee and royalty, read from
 * GET /admin/finance/ledger?orderId=, and the margin they leave.
 *
 * Margin = credits − debits, in the order's currency. A re-price's royalty
 * lines (−135, +135, −70) net into one Royalty row; "show entries" lists them.
 * A paid order missing its cost or fee says so instead of showing $0.
 */
export function OrderBooksPanel({ order }: { order: AdminOrderDetail }) {
  const perms = usePermissions();
  const canRead = perms.canOpen("/finance/ledger");
  if (!canRead) return null;
  return <Books order={order} />;
}

function Books({ order }: { order: AdminOrderDetail }) {
  const perms = usePermissions();
  const canOpenDrop = perms.canOpen("/products/detail");
  const query = useFinanceLedger({ orderId: order.id, page: 1, limit: 100 });
  const currency = order.currency ?? order.market?.currency ?? query.data?.items[0]?.currency ?? "";
  const books = React.useMemo(() => orderBooks(query.data?.items ?? [], currency), [query.data, currency]);
  const paid = orderWasPaid(order);

  // The drops whose prices decide the cost: each line's product (a box's
  // parts are its lines), or the order's one product.
  const drops = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const l of order.lines ?? []) map.set(l.product.id, l.product.name);
    if (!map.size && order.productId) map.set(order.productId, order.productName);
    return [...map];
  }, [order]);

  const truncated = (query.data?.total ?? 0) > (query.data?.items.length ?? 0);

  return (
    <Panel>
      <PanelHeader title="Money" description="What this order booked, and the margin it leaves." />
      {query.isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-5 w-full" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !books.rows.length && !paid ? (
        <p className="px-4 py-4 text-[12px] text-[var(--text-3)]">Nothing is booked until the order is paid.</p>
      ) : (
        <div className="divide-y divide-[var(--hairline)] text-[12.5px]">
          {books.rows.map((row) => (
            <BookLine key={row.category} row={row} currency={currency} />
          ))}
          {paid && !books.hasCostOfGoods ? (
            <MissingLine label="Cost of goods">
              {NO_COST_HINT}
              {canOpenDrop && drops.length ? (
                <span className="mt-0.5 block">
                  {drops.map(([id, name], i) => (
                    <React.Fragment key={id}>
                      {i ? ", " : ""}
                      <Link href={`/products/${id}#pricing`} className="text-[var(--accent-text)] hover:underline">
                        {drops.length > 1 ? `${name} prices` : "Open the drop's prices"}
                      </Link>
                    </React.Fragment>
                  ))}
                </span>
              ) : null}
            </MissingLine>
          ) : null}
          {paid && !books.hasStripeFee ? <MissingLine label="Stripe fee">{NO_FEE_HINT}</MissingLine> : null}
          {books.rows.length ? (
            <div className="flex items-baseline justify-between gap-3 bg-[var(--surface-2)] px-4 py-2.5">
              <span className="font-semibold text-[var(--text-1)]">Margin</span>
              <Amount amount={books.margin} currency={currency} className="text-[14px] font-semibold" />
            </div>
          ) : null}
          {books.otherCurrency.length ? (
            <p className="px-4 py-2 text-[11px] text-[var(--text-3)]">
              {books.otherCurrency.length} line{books.otherCurrency.length === 1 ? " is" : "s are"} in another
              currency and {books.otherCurrency.length === 1 ? "isn't" : "aren't"} counted in the margin.
            </p>
          ) : null}
          {truncated ? (
            <p className="px-4 py-2 text-[11px] text-[var(--warning)]">
              Only the first {query.data?.items.length} lines are shown — open the ledger filtered to this order for
              all of them.
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function BookLine({ row, currency }: { row: BookRow; currency: string }) {
  const [open, setOpen] = React.useState(false);
  const many = row.lines.length > 1;
  return (
    <div className="px-4 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[var(--text-2)]">
          {row.label}
          {many ? (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="inline-flex items-center gap-0.5 text-[10.5px] text-[var(--text-3)] hover:text-[var(--text-1)]"
            >
              {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {open ? "hide entries" : `show ${row.lines.length} entries`}
            </button>
          ) : null}
        </span>
        <Amount amount={row.total} currency={currency} signed={row.category === "SALE_REVENUE"} className="font-medium" />
      </div>
      {!many && row.lines[0]?.description ? (
        <p className="mt-0.5 truncate text-[11px] text-[var(--text-3)]" title={row.lines[0].description}>
          {row.lines[0].description}
        </p>
      ) : null}
      {open ? (
        <ul className="mt-1.5 space-y-1 border-l border-[var(--hairline-strong)] pl-3">
          {row.lines.map((l) => (
            <li key={l.id} className="text-[11.5px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[var(--text-3)]">
                  {categoryLabel(l.category)} · {formatDateTime(l.createdAt)}
                </span>
                <Amount amount={signedAmount(l.direction, l.amount)} currency={l.currency} signed />
              </div>
              {l.description ? (
                <p className="truncate text-[10.5px] text-[var(--text-3)]" title={l.description}>
                  {l.description}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function MissingLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[var(--text-2)]">{label}</span>
        <span className="text-[var(--text-3)]">—</span>
      </div>
      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-3)]">{children}</p>
    </div>
  );
}
