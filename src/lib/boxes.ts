/**
 * Boxes (group drops) — docs/products/group-drops.md.
 *
 * A box is a drop made of other drops (1 T-shirt + 1 key-chain), sold as one
 * product. These helpers are pure so `scripts/verify-boxes.ts` can check them.
 */
import type { OrderLine, ProductKind } from "./types";

/** The API's limits on a box's contents (product.dto.ts `groupParts`). */
export const BOX_MAX_PARTS = 10;
export const BOX_PART_MAX_QUANTITY = 5;
export const BOX_MIN_UNITS = 2;

/** Contents change only while the box is DRAFT or REJECTED (409 otherwise). */
export const BOX_PARTS_EDITABLE = new Set(["DRAFT", "REJECTED"]);

export const BOX_PARTS_LOCKED_COPY = "Contents are locked once the box is in review.";
export const BOX_NO_CONTENT_COPY = "A box has no content of its own; add content to its parts.";
export const BOX_MIXED_ORGS_COPY = "All parts must belong to the same organization.";

/** Only `kind === "GROUP"` is a box. Absent `kind` is "not known", never a box. */
export function isBox(p: { kind?: ProductKind | null } | null | undefined): boolean {
  return p?.kind === "GROUP";
}

export function partsEditable(status: string): boolean {
  return BOX_PARTS_EDITABLE.has(status);
}

/** A part as the picker holds it: the API's input plus what the screen shows. */
export interface PartDraft {
  dropId: string;
  quantity: number;
  name: string;
  /** Null = the drop has no organization. Undefined = not known. */
  organizationId?: string | null;
  image?: string | null;
  code?: string;
}

/**
 * The same rules the API applies, so the operator hears them before saving.
 * Returns one message for the whole list, or null when it is valid.
 */
export function validateParts(parts: { dropId: string; quantity: number }[]): string | null {
  if (parts.length === 0) return "Add at least two units of other drops.";
  if (parts.length > BOX_MAX_PARTS) return `A box holds at most ${BOX_MAX_PARTS} different drops.`;
  if (new Set(parts.map((p) => p.dropId)).size !== parts.length) {
    return "Each drop can be added once — use its quantity for more.";
  }
  for (const p of parts) {
    if (!Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > BOX_PART_MAX_QUANTITY) {
      return `Each quantity is from 1 to ${BOX_PART_MAX_QUANTITY}.`;
    }
  }
  const units = parts.reduce((sum, p) => sum + p.quantity, 0);
  if (units < BOX_MIN_UNITS) {
    return `A box holds at least ${BOX_MIN_UNITS} units in total — add another drop, or raise the quantity to 2.`;
  }
  return null;
}

/**
 * True when the parts are known to span more than one organization. Parts
 * whose organization is unknown (undefined) are left out rather than guessed;
 * a drop with no organization (null) counts as its own value, because the API
 * compares the column as stored.
 */
export function mixedOrganizations(parts: PartDraft[]): boolean {
  const known = parts.filter((p) => p.organizationId !== undefined).map((p) => p.organizationId ?? "");
  return new Set(known).size > 1;
}

/** `PRODUCTS_GROUP_PART_INVALID` → `details.problems[].problem`. */
export const PART_PROBLEM_COPY: Record<string, string> = {
  NOT_FOUND: "This drop no longer exists.",
  ARCHIVED: "This drop is archived or switched off.",
  IS_A_BOX: "This is a box — a box can't hold another box.",
  SELF: "A box can't contain itself.",
};

/** `PRODUCTS_PUBLISH_BLOCKED` with `field: "parts"` → `problems[].problem`. */
export const PUBLISH_PART_PROBLEM_COPY: Record<string, string> = {
  NO_UNITS: "Mint units on this drop first.",
  ARCHIVED: "This part is archived.",
};

export function partProblemCopy(problem: string, table: Record<string, string>): string {
  return table[problem] ?? `Can't be used (${problem}).`;
}

/** `details.problems` → dropId → message. Anything malformed is ignored. */
export function partProblemsById(details: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const problems = (details as { problems?: unknown } | null)?.problems;
  if (!Array.isArray(problems)) return out;
  for (const p of problems) {
    const row = p as { dropId?: unknown; problem?: unknown };
    if (typeof row?.dropId === "string" && typeof row?.problem === "string") {
      out.set(row.dropId, partProblemCopy(row.problem, PART_PROBLEM_COPY));
    }
  }
  return out;
}

export interface PublishBlock {
  /** One headline sentence. */
  message: string;
  /** Box parts to fix, each linked to its own drop. */
  parts: { dropId: string; name: string; message: string }[];
}

/**
 * A box's `PRODUCTS_PUBLISH_BLOCKED` details, or null when the details are
 * not about a box (the drop rules handle those: minimumAge, prices, skus).
 */
export function boxPublishBlock(details: unknown): PublishBlock | null {
  const d = (details ?? {}) as { field?: unknown; problems?: unknown };
  if (d.field === "totalSupply") return { message: "Set the number of boxes.", parts: [] };
  if (d.field !== "parts") return null;
  const problems = Array.isArray(d.problems) ? d.problems : [];
  const parts = problems
    .map((p) => p as { dropId?: unknown; name?: unknown; problem?: unknown })
    .filter((p) => typeof p.dropId === "string")
    .map((p) => ({
      dropId: p.dropId as string,
      name: typeof p.name === "string" ? p.name : "A part",
      message: partProblemCopy(String(p.problem ?? ""), PUBLISH_PART_PROBLEM_COPY),
    }));
  if (parts.length === 0) return { message: "Add parts first.", parts: [] };
  return { message: "Fix these parts before publishing:", parts };
}

/** One row of an order's lines: a normal line, or a box entry with its part lines. */
export type LineGroup<L> =
  | { type: "line"; line: L }
  | { type: "box"; key: string; dropId: string; name: string; quantity: number; lines: L[] };

/**
 * Groups the part lines of a box (same `group.key`) under one row, at the
 * position of its first line. Lines with no `group` stay as they are. The
 * input order is kept.
 */
export function groupOrderLines<L extends Pick<OrderLine, "id" | "group">>(lines: L[]): LineGroup<L>[] {
  const out: LineGroup<L>[] = [];
  const boxes = new Map<string, Extract<LineGroup<L>, { type: "box" }>>();
  for (const line of lines) {
    const g = line.group;
    if (!g) {
      out.push({ type: "line", line });
      continue;
    }
    const existing = boxes.get(g.key);
    if (existing) {
      existing.lines.push(line);
      continue;
    }
    const row = { type: "box" as const, key: g.key, dropId: g.dropId, name: g.name, quantity: g.quantity, lines: [line] };
    boxes.set(g.key, row);
    out.push(row);
  }
  return out;
}

/** Moves the item at `from` to `to` (drag-to-reorder). Out-of-range is a no-op. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}

/** "Sizes: M, L" from a part's variants, or null when it has none. */
export function partSizes(variants: { label: string }[] | undefined): string | null {
  const labels = (variants ?? []).map((v) => v.label).filter(Boolean);
  return labels.length ? `Sizes: ${labels.join(", ")}` : null;
}
