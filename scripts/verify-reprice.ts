/**
 * Verifies the console's re-price rules and arithmetic
 * (hitbox-backend docs/finance/api-reference.md "Re-pricing a sale"):
 *
 *   npm run verify:reprice
 */
import {
  REPRICE_ERRORS,
  canRepriceEntry,
  changeSentences,
  changesByCurrency,
  repricedBy,
  sumDecimal,
  termsLabel,
  touchesPayout,
} from "../src/lib/reprice";
import type { RepriceLine } from "../src/lib/types";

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

const line = (p: Partial<RepriceLine>): RepriceLine => ({
  entryId: "e",
  ruleId: "r",
  payeeType: "ARTIST",
  payeeId: "a",
  basis: "GROSS_REVENUE",
  percentage: "45.000",
  amount: "135.00",
  currency: "USD",
  status: "ACCRUED",
  ...p,
});
const fmt = (a: string, c: string) => (c === "USD" ? `$${a}` : `${a} ${c}`);

console.log("\nWho sees Re-price\n");
check("ORIGINAL + ACCRUED + override", canRepriceEntry({ entryType: "ORIGINAL", status: "ACCRUED" }, true), true);
check("PENDING_PAYOUT", canRepriceEntry({ entryType: "ORIGINAL", status: "PENDING_PAYOUT" }, true), true);
check("PAID", canRepriceEntry({ entryType: "ORIGINAL", status: "PAID" }, true), true);
check("REVERSED is hidden", canRepriceEntry({ entryType: "ORIGINAL", status: "REVERSED" }, true), false);
check("ADJUSTMENT is hidden", canRepriceEntry({ entryType: "ADJUSTMENT", status: "ACCRUED" }, true), false);
check("no override grant is hidden", canRepriceEntry({ entryType: "ORIGINAL", status: "ACCRUED" }, false), false);

console.log("\nMoney\n");
check("exact sum", sumDecimal(["0.10", "0.20"]), "0.30");
check("negative sum", sumDecimal(["70.00", "-135.00"]), "-65.00");
check("mixed scale", sumDecimal(["1.5", "2.25"]), "3.75");
check("zero-decimal currency", sumDecimal(["100", "250"]), "350");

console.log("\nBefore and after\n");
const from = [line({})];
const to = [line({ basis: "NET_PROFIT", percentage: "35.000", amount: "70.00" })];
check(
  "the spec's example sentence",
  changeSentences(from, to, fmt),
  ["Artist share changes from $135.00 to $70.00 (−$65.00)."]
);
check(
  "split rows sum per currency",
  changesByCurrency(
    [line({ amount: "60.00" }), line({ payeeType: "ORGANIZATION", amount: "40.00" }), line({ amount: "500", currency: "INR" })],
    [line({ amount: "50.00" }), line({ payeeType: "ORGANIZATION", amount: "30.00" }), line({ amount: "800", currency: "INR" })]
  ),
  [
    { currency: "USD", from: "100.00", to: "80.00", diff: "-20.00" },
    { currency: "INR", from: "500", to: "800", diff: "300" },
  ]
);
check(
  "mixed payee types say Royalty, rise shows +",
  changeSentences([line({ amount: "10.00" }), line({ payeeType: "ORGANIZATION", amount: "5.00" })], [line({ amount: "20.00" })], fmt),
  ["Royalty changes from $15.00 to $20.00 (+$5.00)."]
);
check("terms", termsLabel({ percentage: "45.000", basis: "GROSS_REVENUE" }), "45% of Gross revenue");
check("terms net", termsLabel({ percentage: "35.000", basis: "NET_PROFIT" }), "35% of Net profit");

console.log("\nPaid warning\n");
check("ACCRUED → no warning", touchesPayout([{ status: "ACCRUED" }]), false);
check("PAID → warning", touchesPayout([{ status: "ACCRUED" }, { status: "PAID" }]), true);
check("PENDING_PAYOUT → warning", touchesPayout([{ status: "PENDING_PAYOUT" }]), true);

console.log("\nErrors\n");
for (const code of [
  "FINANCE_REPRICE_UNCHANGED",
  "FINANCE_ALREADY_REVERSED",
  "FINANCE_INVALID_TRANSITION",
  "FINANCE_NOT_ACCRUABLE",
  "FINANCE_NO_RULE",
  "FINANCE_FORBIDDEN",
]) {
  check(`${code} has a message`, typeof REPRICE_ERRORS[code]?.message, "string");
}
check("UNCHANGED locks Re-price", REPRICE_ERRORS.FINANCE_REPRICE_UNCHANGED.locks, true);
check("NO_RULE links to Rules", REPRICE_ERRORS.FINANCE_NO_RULE.rules, true);

console.log("\nHistory\n");
check(
  "RULE_CORRECTION marks a re-price",
  repricedBy([{ reasonCode: "REFUND_REVERSAL" }, { reasonCode: "RULE_CORRECTION" }])?.reasonCode,
  "RULE_CORRECTION"
);
check("other reasons don't", repricedBy([{ reasonCode: "CALCULATION_ERROR" }]), undefined);

console.log(failures ? `\n${failures} check(s) failed\n` : "\nAll re-price checks passed\n");
process.exit(failures ? 1 : 0);
