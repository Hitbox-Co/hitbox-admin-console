/**
 * Verifies the console's box rules against the backend's
 * (hitbox-backend docs/products/group-drops.md, product.dto.ts `groupParts`,
 * product.service.ts `checkParts` / `assertGroupPublishable`):
 *
 *   npm run verify:boxes
 */
import {
  boxPublishBlock,
  groupOrderLines,
  isBox,
  mixedOrganizations,
  moveItem,
  partProblemsById,
  partSizes,
  partsEditable,
  validateParts,
} from "../src/lib/boxes";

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

console.log("\nWhat is a box\n");
check("kind GROUP is a box", isBox({ kind: "GROUP" }), true);
check("kind SINGLE is not", isBox({ kind: "SINGLE" }), false);
check("absent kind is not guessed", isBox({}), false);

console.log("\nParts rules (same as the API)\n");
check("two parts × 1 is valid", validateParts([{ dropId: "a", quantity: 1 }, { dropId: "b", quantity: 1 }]), null);
check("one part × 2 is valid", validateParts([{ dropId: "a", quantity: 2 }]), null);
check("one part × 1 is refused", validateParts([{ dropId: "a", quantity: 1 }]) !== null, true);
check("no parts is refused", validateParts([]) !== null, true);
check("same drop twice is refused", validateParts([{ dropId: "a", quantity: 1 }, { dropId: "a", quantity: 1 }]) !== null, true);
check("quantity 6 is refused", validateParts([{ dropId: "a", quantity: 6 }]) !== null, true);
check("quantity 0 is refused", validateParts([{ dropId: "a", quantity: 0 }, { dropId: "b", quantity: 2 }]) !== null, true);
check(
  "11 parts is refused",
  validateParts(Array.from({ length: 11 }, (_, i) => ({ dropId: `d${i}`, quantity: 1 }))) !== null,
  true
);
check("DRAFT is editable", partsEditable("DRAFT"), true);
check("REJECTED is editable", partsEditable("REJECTED"), true);
check("SUBMITTED is locked", partsEditable("SUBMITTED"), false);
check("APPROVED is locked", partsEditable("APPROVED"), false);

console.log("\nOrganizations\n");
check(
  "one org is fine",
  mixedOrganizations([
    { dropId: "a", quantity: 1, name: "A", organizationId: "o1" },
    { dropId: "b", quantity: 1, name: "B", organizationId: "o1" },
  ]),
  false
);
check(
  "two orgs are mixed",
  mixedOrganizations([
    { dropId: "a", quantity: 1, name: "A", organizationId: "o1" },
    { dropId: "b", quantity: 1, name: "B", organizationId: "o2" },
  ]),
  true
);
check(
  "an org and no org are mixed (the API compares the column)",
  mixedOrganizations([
    { dropId: "a", quantity: 1, name: "A", organizationId: "o1" },
    { dropId: "b", quantity: 1, name: "B", organizationId: null },
  ]),
  true
);
check(
  "unknown orgs are not guessed",
  mixedOrganizations([
    { dropId: "a", quantity: 1, name: "A", organizationId: "o1" },
    { dropId: "b", quantity: 1, name: "B" },
  ]),
  false
);

console.log("\nError details\n");
const probs = partProblemsById({
  problems: [
    { dropId: "a", problem: "ARCHIVED" },
    { dropId: "b", problem: "IS_A_BOX" },
    { dropId: "c", problem: "SELF" },
    { dropId: "d", problem: "NOT_FOUND" },
    { bad: true },
  ],
});
check("each problem keyed by part", [...probs.keys()], ["a", "b", "c", "d"]);
check("IS_A_BOX copy", probs.get("b"), "This is a box — a box can't hold another box.");
check("garbage details → none", partProblemsById(null).size, 0);

check("publish: totalSupply", boxPublishBlock({ field: "totalSupply" }), { message: "Set the number of boxes.", parts: [] });
check("publish: parts, no problems", boxPublishBlock({ field: "parts" }), { message: "Add parts first.", parts: [] });
check(
  "publish: parts with problems names each",
  boxPublishBlock({
    field: "parts",
    problems: [
      { dropId: "t", name: "Tee", problem: "NO_UNITS" },
      { dropId: "k", name: "Key-chain", problem: "ARCHIVED" },
    ],
  }),
  {
    message: "Fix these parts before publishing:",
    parts: [
      { dropId: "t", name: "Tee", message: "Mint units on this drop first." },
      { dropId: "k", name: "Key-chain", message: "This part is archived." },
    ],
  }
);
check("publish: a drop field is not a box block", boxPublishBlock({ field: "prices" }), null);

console.log("\nOrder lines\n");
const g = (key: string) => ({ dropId: "box", name: "Starter box", key, quantity: 1 });
const grouped = groupOrderLines([
  { id: "1", group: null },
  { id: "2", group: g("k1") },
  { id: "3", group: g("k1") },
  { id: "4", group: g("k2") },
  { id: "5" },
]);
check(
  "box lines share one row, in order",
  grouped.map((r) => (r.type === "box" ? `box:${r.key}[${r.lines.map((l) => l.id).join(",")}]` : r.line.id)),
  ["1", "box:k1[2,3]", "box:k2[4]", "5"]
);

console.log("\nSmall helpers\n");
check("move down", moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
check("move out of range is a no-op", moveItem(["a", "b"], 0, 5), ["a", "b"]);
check("sizes", partSizes([{ label: "M" }, { label: "L" }]), "Sizes: M, L");
check("no sizes", partSizes([]), null);

console.log(failures ? `\n${failures} check(s) failed\n` : "\nAll box checks passed\n");
process.exit(failures ? 1 : 0);
