/**
 * Drop sales visibility (hitbox-backend docs/authorization/drop-sales-visibility.md).
 *
 * Server-renders the REAL pages with sample API responses for each role: one
 * with the sales keys missing (Drop Manager, Content Manager), one with them
 * present as 0 (System Admin). Missing must render nothing; 0 must render.
 *
 *   npm run verify:drop-sales
 */
import "./stub-assets";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AuthzProvider } from "../src/components/layout/authz-provider";
import { ProductDetailView } from "../src/components/products/product-detail-view";
import { ReviewDetailView } from "../src/components/releases/review-detail-view";
import DashboardPage from "../src/app/(app)/dashboard/page";
import DemandPage from "../src/app/(app)/demand/page";
import VendorsPage from "../src/app/(app)/supply/vendors/page";
import { Permissions, visibleNav } from "../src/lib/authz";
import { boxCountTiles, dropSalesParts, inventoryColumns } from "../src/lib/drop-sales";
import { decisionBlockReasons } from "../src/lib/release-reasons";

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

/* ---------------------------------------------------------------- roles */

const BUYER = ["order:read:own", "drop:read:public"]; // every account's default role
const GRANTS = {
  dropManager: [
    "drop:manage:global",
    "release-approval:read:global",
    "collectible-instance:manage:global",
    "assets-documents-upload:manage:global",
    "general-location:read:masked",
    "search-discover:manage:global",
    "reports-dashboards:read:global",
    ...BUYER,
  ],
  systemAdmin: [
    "drop:manage:global",
    "order:manage:global",
    "payment-royalty:manage:global",
    "collectible-instance:manage:global",
    "release-approval:manage:global",
    "release-approval:override:global",
    "nfc-tag-claim:manage:global",
    "reports-dashboards:read:global",
  ],
  brandAdmin: [
    "drop:manage:organization",
    "release-approval:read:organization",
    "release-approval:approve:organization",
    "release-approval:reject:organization",
  ],
  contentManager: ["content-unlock:manage:global", "drop:read:masked", "assets-documents-upload:manage:global"],
};
type Role = keyof typeof GRANTS;

/* ------------------------------------------------------------- responses */

const NOW = "2026-12-30T00:00:00.000Z";
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, limit: 20, totalPages: 1, hasNextPage: false });

const STOCK = { skuTotal: 10, claimed: 4, unclaimed: 6 };
const ZERO_SALES = {
  orders: 0,
  ordersByStatus: { PAID: 0 },
  revenue: { USD: "0.00" },
  reservedHeld: 0,
  reservedCommitted: 0,
  resaleActive: 0,
  wishlists: 0,
};

function drop(role: Role, box: boolean) {
  const sales = role === "systemAdmin";
  const base = {
    id: "p1", groupCode: "1234", name: "Black Card", description: null, vertical: null, category: null,
    rarity: null, status: "ACTIVE", totalSupply: 20, releaseStart: null, releaseEnd: null, publishedAt: NOW,
    isAgeSpecific: false, minimumAge: null, isActive: true, archivedAt: null, createdAt: NOW, updatedAt: NOW,
    collectionId: null, artistId: null, organizationId: null, images: [], dropType: null, variants: [],
    skuUnits: page([]), rewardPoints: 0, kind: box ? "GROUP" : "PRODUCT", parts: [],
    performance: sales ? { ...STOCK, ...ZERO_SALES } : STOCK,
  };
  if (role === "contentManager") return base;
  return {
    ...base,
    complianceStatus: "CLEARED", purchaseLimit: null, oddsDisclosureRef: null,
    price: { amount: "10.00", currency: "USD", isFree: false },
    ...(box ? { boxes: sales ? { sold: 0, held: 0, remaining: 20 } : { remaining: 20 } } : {}),
  };
}

function dashboard(role: Role) {
  const sales = role === "systemAdmin";
  const row = { productId: "p1", name: "Black Card", totalSupply: 20, available: 16 };
  const zero = { USD: "0.00" };
  return {
    period: { key: "month", from: NOW, to: NOW },
    summary: { totalProducts: 3 },
    products: {
      total: 3, new: 1, draft: 1, submitted: 0, inReview: 0, approved: 0, rejected: 0, published: 0, active: 2,
      ended: 0, archived: 0,
      inventory: [sales ? { ...row, sold: 0, reserved: 0, committed: 0, claimed: 0 } : row],
    },
    ...(role === "dropManager"
      ? { provenance: { claimed: { CLAIMED: 4 }, lifecycle: {}, resaleBlocked: 0, tampered: 0, cases: {} } }
      : {}),
    ...(sales
      ? {
          finance: {
            grossRevenue: zero, collectedRevenue: zero, refundedAmount: zero, netRevenue: zero,
            costOfGoods: zero, gatewayFees: zero, royalties: zero, profit: zero,
          },
        }
      : {}),
  };
}

const BLOCKED = "Only the brand that owns this drop can approve it.";
function review(canDecide: boolean) {
  return {
    id: "r1", productId: "p1", status: "PENDING", version: 1, comment: null, complianceStatus: "PENDING",
    oddsDisclosureRef: null, decidedAt: null, createdAt: NOW, updatedAt: NOW, authority: "ORGANIZATION",
    requiredArtistName: null, requiredOrganizationName: "Acme", approverId: null, approverName: null,
    approverEmail: null, checkedById: null, legalComplianceAccepted: false,
    product: { id: "p1", name: "Black Card", groupCode: "1234", isAgeSpecific: false, minimumAge: null, status: "SUBMITTED" },
    history: [], canApprove: canDecide, canReject: canDecide, canDecide,
    approveBlockedReason: canDecide ? null : BLOCKED, blockedReason: canDecide ? null : BLOCKED,
    canReopen: false, legalComplianceStatement: "I accept.", legalComplianceVersionRequired: "1",
  };
}

/* ---------------------------------------------------------------- render */

const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

function render(role: Role, node: React.ReactElement, opts: { box?: boolean; canDecide?: boolean } = {}): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["authz", "me"], { userId: "u1", permissions: GRANTS[role], roles: [] });

  const answer = (key: readonly unknown[]): unknown => {
    const k = JSON.stringify(key);
    if (key[0] === "dashboard") return dashboard(role);
    if (key[0] === "demand-signals") return [{ productId: "p1", name: "Black Card", follows: 3, wishlists: 1 }];
    if (key[0] === "releases") return null; // latest review: none
    if (key[0] === "release") return review(opts.canDecide ?? false);
    if (key[0] === "admin-product") return drop(role, !!opts.box);
    if (/summary/i.test(k)) return { total: 10, byStatus: {}, byClaimStatus: { CLAIMED: 4, UNCLAIMED: 6 } };
    if (/vendors/.test(k)) return page([]);
    return undefined;
  };

  const tree = (
    <AppRouterContext.Provider value={router as never}>
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <AuthzProvider>{node}</AuthzProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </AppRouterContext.Provider>
  );
  // Each pass registers the queries the page asks for; answer them, go again.
  let html = "";
  for (let i = 0; i < 4; i++) {
    html = renderToStaticMarkup(tree);
    for (const q of qc.getQueryCache().getAll()) {
      if (q.state.data !== undefined) continue;
      const data = answer(q.queryKey);
      if (data !== undefined) qc.setQueryData(q.queryKey, data);

    }
  }
  qc.clear();
  return html
    .replace(/<[^>]+>/g, "|")
    .replace(/&#x27;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\|+/g, "|");
}

/** A whole text node, so "Orders" does not match "Orders by status". */
const shows = (html: string, text: string) => html.includes(`|${text}|`);
const mentions = (html: string, text: string) => html.includes(text);
const clean = (html: string) =>
  !/NaN|undefined|not visible to your role|withheld|\[object/.test(html) &&
  !/[a-z]+(-[a-z]+)*:(read|manage|approve|override)/.test(html);

/* ----------------------------------------------------------------- logic */

console.log("\nPresence, not truthiness\n");
const none = { orders: false, revenue: false, ordersByStatus: false, reserved: false, resale: false, commerce: false };
const all = { orders: true, revenue: true, ordersByStatus: true, reserved: true, resale: true, commerce: true };
check("keys missing → nothing", dropSalesParts(STOCK as never), none);
check("keys present as 0 → everything", dropSalesParts({ ...STOCK, ...ZERO_SALES } as never), all);
check("revenue alone withheld (Brand Employee)", dropSalesParts({ ...STOCK, ...ZERO_SALES, revenue: undefined } as never), { ...all, revenue: false });
check("box: only Left", boxCountTiles({ remaining: 0 }).map((t) => t[0]), ["Left"]);
check("box: zeros still show", boxCountTiles({ sold: 0, held: 0, remaining: 0 }).length, 3);
check("inventory without sales", inventoryColumns([{ productId: "a", name: "a", totalSupply: 1, available: 1 }]), { sold: false, reserved: false });
check("inventory with zeros", inventoryColumns([{ productId: "a", name: "a", totalSupply: 1, available: 1, sold: 0, reserved: 0 }]), { sold: true, reserved: true });
const block = { canApprove: false, canReject: false, approveReason: BLOCKED };
check("same reason said once", decisionBlockReasons({ ...block, blockedReason: BLOCKED }), [BLOCKED]);
check("different reasons both said", decisionBlockReasons({ ...block, blockedReason: "Other." }), [BLOCKED, "Other."]);
check("nothing blocked, nothing said", decisionBlockReasons({ canApprove: true, canReject: true, approveReason: "x", blockedReason: null }), []);

console.log("\nA buyer's own order grant opens no staff page\n");
const nav = visibleNav(new Permissions(GRANTS.dropManager)).map((n) => n.href);
for (const href of ["/orders", "/resale", "/packing", "/markets"]) check(`drop manager does not get ${href}`, nav.includes(href), false);
for (const href of ["/dashboard", "/products", "/demand", "/supply/vendors", "/release-approvals", "/media"]) check(`drop manager keeps ${href}`, nav.includes(href), true);

/* ----------------------------------------------------------------- pages */

const SALES_TEXT = ["Orders", "Revenue", "Reserved", "Listed for resale", "Held", "Committed", "Resale live", "Wishlists"];

console.log("\nDrop page\n");
for (const role of ["dropManager", "contentManager"] as const) {
  const html = render(role, <ProductDetailView productId="p1" />);
  check(`${role}: page rendered`, [shows(html, "Minted"), shows(html, "Claimed")], [true, true]);
  check(`${role}: no sales figures`, SALES_TEXT.filter((t) => shows(html, t)), []);
  check(`${role}: no NaN, undefined, lock or permission key`, clean(html), true);
}
{
  const html = render("dropManager", <ProductDetailView productId="p1" />);
  check("dropManager: stock charts kept", [mentions(html, "Minted against declared supply"), mentions(html, "Allotment by claim status")], [true, true]);
  const admin = render("systemAdmin", <ProductDetailView productId="p1" />);
  check("systemAdmin: every figure shows, at 0", SALES_TEXT.filter((t) => !shows(admin, t)), []);
  check("systemAdmin: clean", clean(admin), true);
  const box = render("dropManager", <ProductDetailView productId="p1" />, { box: true });
  check("dropManager box: only Left", ["Sold", "On hold", "Left"].filter((t) => shows(box, t)), ["Left"]);
  check("dropManager box: clean", clean(box), true);
  const adminBox = render("systemAdmin", <ProductDetailView productId="p1" />, { box: true });
  check("systemAdmin box: all three", ["Sold", "On hold", "Left"].filter((t) => shows(adminBox, t)), ["Sold", "On hold", "Left"]);
}

console.log("\nDashboard\n");
{
  const dm = render("dropManager", <DashboardPage />);
  const cols = ["Drop", "Supply", "Units sold", "Reserved", "Available"];
  check("dropManager: stock columns only", cols.filter((t) => shows(dm, t)), ["Drop", "Supply", "Available"]);
  check("dropManager: no Finance box", shows(dm, "Finance"), false);
  check("dropManager: Provenance kept", shows(dm, "Provenance"), true);
  check("dropManager: clean", clean(dm), true);
  const admin = render("systemAdmin", <DashboardPage />);
  check("systemAdmin: every column", cols.filter((t) => shows(admin, t)), cols);
  check("systemAdmin: Finance shows", shows(admin, "Finance"), true);
  check("systemAdmin: clean (no withheld list)", clean(admin), true);
}

console.log("\nReview page\n");
{
  const dm = render("dropManager", <ReviewDetailView approvalId="r1" />);
  check("dropManager: page rendered without the decision box", [shows(dm, "Who decides"), shows(dm, "Your decision"), mentions(dm, BLOCKED)], [true, false, false]);
  const other = render("brandAdmin", <ReviewDetailView approvalId="r1" />);
  check("approver on someone else's drop keeps the box", [shows(other, "Your decision"), shows(other, "Approve")], [true, true]);
  check("the reason shows once", other.split(BLOCKED).length - 1, 1);
  const own = render("brandAdmin", <ReviewDetailView approvalId="r1" />, { canDecide: true });
  check("approver on their own drop: no reason", [shows(own, "Approve"), mentions(own, BLOCKED)], [true, false]);
}

console.log("\nPlain wording\n");
{
  const demand = render("dropManager", <DemandPage />);
  check("demand note", mentions(demand, "Followers are counted for the artist, not for each drop."), true);
  check("demand clean", clean(demand) && !/endpoint|API/.test(demand), true);
  const vendors = render("dropManager", <VendorsPage />);
  check("vendors read-only", [shows(vendors, "Read-only"), clean(vendors)], [true, true]);
}

console.log(failures ? `\n${failures} check(s) failed\n` : "\nAll drop sales checks passed\n");
process.exit(failures ? 1 : 0);
