/**
 * Verifies the royalty-view logic (hitbox-backend docs/finance/royalty-lifecycle.md):
 *
 *   npm run verify:earnings
 *
 * - which view to draw is decided from ABSENT fields, never a role name;
 * - artist status labels ("Payable from <date>" while the window is open);
 * - no negative figure ever reaches an artist screen;
 * - staff deductions are labelled;
 * - quarters (UTC): the picker offers ended quarters only; payouts grouped by period.
 */
import {
  ARTIST_EARNINGS_COPY,
  ARTIST_STATUS_FILTER,
  NO_PERIOD,
  artistEntryStatus,
  artistView,
  isArtistBalance,
  isArtistEntry,
  isDeduction,
  noNegative,
  pastQuarters,
  periodsIn,
  previousQuarter,
  quarterOf,
  quarterStart,
  waitingByPeriod,
} from "../src/lib/earnings";
import type { RoyaltyBalance, RoyaltyEntry } from "../src/lib/types";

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

const staffBalance = { payeeType: "ARTIST", payeeId: "a", payeeName: null, currency: "USD", accrued: "-20.00", pendingPayout: "0.00", paid: "100.00", reversed: "20.00", outstanding: "-20.00", entryCount: 3, threshold: "500.00", thresholdMet: false } as RoyaltyBalance;
const artistBalance = { payeeType: "ARTIST", payeeId: "a", payeeName: null, currency: "USD", accrued: "0.00", pendingPayout: "0.00", paid: "100.00", outstanding: "0.00", entryCount: 3, returns: 1, threshold: "500.00", thresholdMet: false } as RoyaltyBalance;
const staffEntry = { id: "1", skuId: null, claimId: null, entryType: "ORIGINAL", amount: "11.25", status: "ACCRUED" } as unknown as RoyaltyEntry;
const artistEntry = { id: "2", entryType: "ORIGINAL", amount: "11.25", status: "RETURNED", payableFrom: null } as unknown as RoyaltyEntry;

console.log("\nWhich response is this (by absent fields)\n");
check("balance with reversed → staff", isArtistBalance(staffBalance), false);
check("balance without reversed → artist", isArtistBalance(artistBalance), true);
check("entry with skuId: null → staff (present, even null)", isArtistEntry(staffEntry), false);
check("entry without skuId → artist", isArtistEntry(artistEntry), true);
check("rows decide over scope (artist rows, staff scope)", artistView([artistBalance], isArtistBalance, false), true);
check("rows decide over scope (staff rows, own scope)", artistView([staffBalance], isArtistBalance, true), false);
check("no rows → scope decides (own)", artistView([], isArtistBalance, true), true);
check("no rows → scope decides (global)", artistView(undefined, isArtistBalance, false), false);

console.log("\nArtist status labels\n");
const fmt = (iso: string) => iso.slice(0, 10);
const now = Date.parse("2026-12-11T00:00:00Z");
check("ACCRUED, window open → Payable from", artistEntryStatus({ status: "ACCRUED", payableFrom: "2026-12-20T00:00:00Z" }, fmt, now).label, "Payable from 2026-12-20");
check("ACCRUED, window closed → Earned", artistEntryStatus({ status: "ACCRUED", payableFrom: "2026-11-01T00:00:00Z" }, fmt, now).label, "Earned");
check("ACCRUED, no payableFrom → Earned", artistEntryStatus({ status: "ACCRUED", payableFrom: null }, fmt, now).label, "Earned");
check("PENDING_PAYOUT → In payout", artistEntryStatus({ status: "PENDING_PAYOUT" }, fmt, now).label, "In payout");
check("PAID → Paid", artistEntryStatus({ status: "PAID" }, fmt, now).label, "Paid");
check("RETURNED → Returned", artistEntryStatus({ status: "RETURNED" }, fmt, now).label, "Returned");
check("Returned filter sends REVERSED (the server's filter value)", ARTIST_STATUS_FILTER.find((o) => o.label === "Returned")?.value, "REVERSED");
check("copy names the 30-day window and quarterly payment", /30-day return window/.test(ARTIST_EARNINGS_COPY) && /every quarter/.test(ARTIST_EARNINGS_COPY), true);
check("copy never mentions claims", /claim/i.test(ARTIST_EARNINGS_COPY), false);

console.log("\nNo negative money for an artist; deductions for staff\n");
check("-20.00 → 0.00", noNegative("-20.00"), "0.00");
check("-0.00 → 0.00", noNegative("-0.00"), "0.00");
check("12.50 kept", noNegative("12.50"), "12.50");
check("negative ADJUSTMENT is a deduction", isDeduction({ entryType: "ADJUSTMENT", amount: "-11.25" }), true);
check("positive ADJUSTMENT is not", isDeduction({ entryType: "ADJUSTMENT", amount: "3.00" }), false);
check("ORIGINAL is not", isDeduction({ entryType: "ORIGINAL", amount: "-1.00" }), false);

console.log("\nQuarters (UTC)\n");
check("Dec 11 → Q4", quarterOf(now), "2026-Q4");
check("Jan 1 00:00 UTC → Q1", quarterOf(Date.parse("2027-01-01T00:00:00Z")), "2027-Q1");
check("Mar 31 23:59 UTC → Q1", quarterOf(Date.parse("2026-03-31T23:59:59Z")), "2026-Q1");
check("Q1 → previous year's Q4", previousQuarter("2026-Q1"), "2025-Q4");
check("start of Q3", quarterStart("2026-Q3").toISOString(), "2026-07-01T00:00:00.000Z");
check("picker: ended quarters only, newest first", pastQuarters(now, 4), ["2026-Q3", "2026-Q2", "2026-Q1", "2025-Q4"]);
check("picker never offers the running quarter", pastQuarters(now).includes("2026-Q4"), false);

console.log("\nPayouts by period\n");
const payouts = [
  { periodLabel: "2026-Q2", status: "PAID" },
  { periodLabel: "2026-Q3", status: "SCHEDULED" },
  { periodLabel: null, status: "SCHEDULED" },
  { periodLabel: "2026-Q3", status: "SCHEDULED" },
  { periodLabel: "2026-Q3", status: "APPROVED" },
];
check("periods newest first, pre-quarterly last", periodsIn(payouts), ["2026-Q3", "2026-Q2", NO_PERIOD]);
check("waiting for approval, per period", waitingByPeriod(payouts), [["2026-Q3", 2], [NO_PERIOD, 1]]);

console.log(failures ? `\n${failures} check(s) FAILED.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
