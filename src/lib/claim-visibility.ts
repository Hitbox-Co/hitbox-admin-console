import type { Permissions } from "./authz";

/**
 * Claim status (claimed/unclaimed counts, owners, claim filters, claim
 * badges) is never shown to an artist. The backend OMITS those fields for an
 * artist login — absent, not null — so the console decides from presence:
 *
 *  - once data is loaded, the data decides (`'claimedStatus' in row`,
 *    `perf.claimed !== undefined`, `summary.byClaimedStatus !== undefined`);
 *  - before any data exists (a filter rendering ahead of its rows), fall back
 *    to the permission shape: an artist is a caller whose widest
 *    `brand-artist-record` scope is `own` — the same test the artist
 *    workspace routes use. Never the role name.
 *
 * Never infer a missing claim value from other fields (e.g. sold − available).
 */
export function looksLikeArtist(perms: Permissions): boolean {
  return perms.widestScope("brand-artist-record") === "own";
}

/**
 * Should claim UI be shown?
 *
 * @param dataHasClaim `true`/`false` when loaded data says whether the claim
 *   field is present; `undefined` when there is no data yet to decide from.
 */
export function showClaimUi(
  perms: Permissions,
  dataHasClaim: boolean | undefined
): boolean {
  if (dataHasClaim !== undefined) return dataHasClaim;
  return !looksLikeArtist(perms);
}

/**
 * Whether a loaded list of rows carries `field`. `undefined` for an empty or
 * missing list — nothing to decide from.
 */
export function rowsHaveField<T extends object>(
  rows: readonly T[] | null | undefined,
  field: string
): boolean | undefined {
  if (!rows || rows.length === 0) return undefined;
  return rows.some((r) => field in r);
}
