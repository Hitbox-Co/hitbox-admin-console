/**
 * Which scopes a role may be held at, by persona family (`Role.entityGroup`).
 *
 * Mirrors hitbox-backend `packages/access-control/src/domain/persona-scope.ts`
 * (`allowedScopesFor` / `defaultScopeFor`), which both direct assignment and
 * invitations enforce with 400 ACCESS_CONTROL_SCOPE_NOT_ALLOWED. The console
 * uses it only to OFFER the right choices; the server remains the authority.
 *
 * | Family              | Allowed       | Default      |
 * |---------------------|---------------|--------------|
 * | `brand_artist`      | ORGANIZATION  | ORGANIZATION | (OWN is corrected server-side; GLOBAL refused)
 * | `end_user`          | OWN           | OWN          |
 * | `vendor`            | OWN           | OWN          |
 * | anything else       | any           | GLOBAL       | (HitBox staff)
 *
 * Pure: no React, so `scripts/verify-role-scope.ts` runs it.
 */
import type { ScopeType } from "@/lib/types";

const ANY_SCOPE: readonly ScopeType[] = ["GLOBAL", "ORGANIZATION", "OWN"];

const ALLOWED: Readonly<Record<string, readonly ScopeType[]>> = {
  brand_artist: ["ORGANIZATION"],
  end_user: ["OWN"],
  vendor: ["OWN"],
};

export function allowedScopesFor(entityGroup: string): readonly ScopeType[] {
  return ALLOWED[entityGroup] ?? ANY_SCOPE;
}

export function defaultScopeFor(entityGroup: string): ScopeType {
  switch (entityGroup) {
    case "brand_artist":
      return "ORGANIZATION";
    case "end_user":
    case "vendor":
      return "OWN";
    default:
      return "GLOBAL";
  }
}

export function isScopeAllowed(entityGroup: string, scope: ScopeType): boolean {
  return allowedScopesFor(entityGroup).includes(scope);
}

/**
 * Brand and artist roles. With no organization picked, the server files the
 * person under a one-person ARTIST_INDIVIDUAL organization (created or
 * reused), so the organization is optional for them — and only for them.
 */
export const isArtistFamily = (entityGroup: string) => entityGroup === "brand_artist";

export const SCOPE_LABEL: Record<ScopeType, string> = {
  GLOBAL: "Global",
  ORGANIZATION: "Organization",
  OWN: "Own records",
};

/**
 * The explicit choices to offer beside "Default". A family with a single
 * allowed scope gets none: Default already is that scope.
 */
export function explicitScopeOptions(entityGroup: string): ScopeType[] {
  const allowed = allowedScopesFor(entityGroup);
  return allowed.length > 1 ? [...allowed] : [];
}

/** One line under the Scope field saying what the role accepts. */
export function scopeHint(entityGroup: string): string {
  switch (entityGroup) {
    case "brand_artist":
      return "Brand and artist roles are always organization-scoped.";
    case "end_user":
    case "vendor":
      return "This role only ever reaches the person's own records.";
    default:
      return `Leave as default to use this role's natural scope (${SCOPE_LABEL[defaultScopeFor(entityGroup)]}).`;
  }
}

/** A live assignment the server would no longer accept (granted before the rule). */
export function isLegacyScope(entityGroup: string | undefined, scope: ScopeType): boolean {
  return entityGroup !== undefined && !isScopeAllowed(entityGroup, scope);
}
