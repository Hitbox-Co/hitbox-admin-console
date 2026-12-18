/**
 * Verifies the console's books arithmetic against the backend's worked
 * example (hitbox-backend docs/finance/finance-revenue-ledger.md "What one
 * settled sale books"): $305.00 sale, $100.00 cost, $9.15 Stripe fee,
 * $70.00 royalty → margin $125.85.
 *
 *   npm run verify:books
 */
import { categoryLabel, marginPercent, orderBooks, orderWasPaid, signedAmount, type LedgerLine } from "../src/lib/books";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`);
  }
}

let n = 0;
const line = (category: string, direction: string, amount: string, currency = "USD"): LedgerLine => ({
  id: `l${++n}`,
  category,
  direction,
  amount,
  currency,
  description: null,
  createdAt: "2026-12-18T00:00:00Z",
});

console.log("\nLabels and signs\n");
check("GATEWAY_FEE reads Stripe fee", categoryLabel("GATEWAY_FEE"), "Stripe fee");
check("COST_OF_GOODS reads Cost of goods", categoryLabel("COST_OF_GOODS"), "Cost of goods");
check("unknown category is still readable", categoryLabel("FX_GAIN"), "Fx gain");
check("CREDIT is +", signedAmount("CREDIT", "305.00"), "305.00");
check("DEBIT is −", signedAmount("DEBIT", "9.15"), "-9.15");

console.log("\nThe worked example\n");
const example = [
  line("SALE_REVENUE", "CREDIT", "305.00"),
  line("COST_OF_GOODS", "DEBIT", "100.00"),
  line("GATEWAY_FEE", "DEBIT", "9.15"),
  line("ROYALTY_EXPENSE", "DEBIT", "70.00"),
];
const books = orderBooks(example, "USD");
check("rows in booking order", books.rows.map((r) => r.label), ["Sale", "Cost of goods", "Stripe fee", "Royalty"]);
check("margin is 125.85", books.margin, "125.85");
check("cost and fee present", [books.hasCostOfGoods, books.hasStripeFee], [true, true]);

console.log("\nA re-priced royalty nets into one row\n");
const repriced = orderBooks(
  [
    line("SALE_REVENUE", "CREDIT", "305.00"),
    line("ROYALTY_EXPENSE", "DEBIT", "135.00"),
    line("ROYALTY_EXPENSE", "CREDIT", "135.00"),
    line("ROYALTY_EXPENSE", "DEBIT", "70.00"),
  ],
  "USD"
);
const royalty = repriced.rows.find((r) => r.category === "ROYALTY_EXPENSE");
check("one Royalty row of −70.00", royalty?.total, "-70.00");
check("with its three entries", royalty?.lines.length, 3);
check("cost missing is flagged", repriced.hasCostOfGoods, false);
check("fee missing is flagged", repriced.hasStripeFee, false);
check("margin without cost/fee", repriced.margin, "235.00");

console.log("\nCurrencies are never mixed\n");
const mixed = orderBooks([line("SALE_REVENUE", "CREDIT", "305.00"), line("GATEWAY_FEE", "DEBIT", "700", "INR")], "USD");
check("other-currency line kept out of margin", mixed.margin, "305.00");
check("and listed separately", mixed.otherCurrency.length, 1);
check("no lines → margin 0", orderBooks([], "USD").margin, "0");

console.log("\nPaid orders and margin %\n");
check("PAID is paid", orderWasPaid({ status: "PAID" }), true);
check("REFUNDED was paid", orderWasPaid({ status: "REFUNDED" }), true);
check("PENDING_PAYMENT is not", orderWasPaid({ status: "PENDING_PAYMENT" }), false);
check("paidAt decides", orderWasPaid({ status: "CANCELLED", paidAt: "2026-12-01T00:00:00Z" }), true);
check("margin % to 1 dp", marginPercent("125.85", "305.00"), "41.3%");
check("hidden when net is 0", marginPercent("0", "0"), null);
check("hidden when net is absent", marginPercent("10", undefined), null);

console.log(failures ? `\n${failures} check(s) failed\n` : "\nAll books checks passed\n");
process.exit(failures ? 1 : 0);
