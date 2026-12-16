/**
 * Verifies the console's role-scope rule matches the backend's
 * (hitbox-backend packages/access-control/src/domain/persona-scope.ts):
 *
 *   npm run verify:role-scope
 */
import {
  allowedScopesFor,
  defaultScopeFor,
  explicitScopeOptions,
  isArtistFamily,
  isLegacyScope,
  isScopeAllowed,
} from "../src/lib/role-scope";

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

console.log("\nAllowed scopes (same table as the backend)\n");
check("brand_artist → ORGANIZATION only", allowedScopesFor("brand_artist"), ["ORGANIZATION"]);
check("end_user → OWN only", allowedScopesFor("end_user"), ["OWN"]);
check("vendor → OWN only", allowedScopesFor("vendor"), ["OWN"]);
check("hitbox_seller_org → any", allowedScopesFor("hitbox_seller_org"), ["GLOBAL", "ORGANIZATION", "OWN"]);
check("unknown family → any", allowedScopesFor("something_new"), ["GLOBAL", "ORGANIZATION", "OWN"]);

console.log("\nDefaults\n");
check("brand_artist default ORGANIZATION", defaultScopeFor("brand_artist"), "ORGANIZATION");
check("end_user default OWN", defaultScopeFor("end_user"), "OWN");
check("vendor default OWN (was GLOBAL in the old console label)", defaultScopeFor("vendor"), "OWN");
check("staff default GLOBAL", defaultScopeFor("hitbox_seller_org"), "GLOBAL");

console.log("\nWhat the Scope dropdown offers besides Default\n");
check("artist: nothing (Default is Organization)", explicitScopeOptions("brand_artist"), []);
check("end_user: nothing", explicitScopeOptions("end_user"), []);
check("vendor: nothing", explicitScopeOptions("vendor"), []);
check("staff: all three", explicitScopeOptions("hitbox_seller_org"), ["GLOBAL", "ORGANIZATION", "OWN"]);
check("artist never offered GLOBAL", isScopeAllowed("brand_artist", "GLOBAL"), false);
check("artist never offered OWN", isScopeAllowed("brand_artist", "OWN"), false);

console.log("\nOrganization optional only for brand/artist roles\n");
check("brand_artist", isArtistFamily("brand_artist"), true);
check("hitbox_seller_org", isArtistFamily("hitbox_seller_org"), false);

console.log("\nOld assignments flagged\n");
check("artist at OWN is flagged", isLegacyScope("brand_artist", "OWN"), true);
check("artist at GLOBAL is flagged", isLegacyScope("brand_artist", "GLOBAL"), true);
check("artist at ORGANIZATION is fine", isLegacyScope("brand_artist", "ORGANIZATION"), false);
check("staff at OWN is fine", isLegacyScope("hitbox_seller_org", "OWN"), false);
check("unknown role (not loaded) is not flagged", isLegacyScope(undefined, "GLOBAL"), false);

console.log(failures ? `\n${failures} check(s) FAILED.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
