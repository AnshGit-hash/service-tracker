// lib/handlers/owner-open-paths.ts
// What the OWNER can still reach in a single-firm install while the license is missing, invalid or locked out (API.md L4,
// P2.10.5): the license page, sign-in, and the full data export (PRD Q11: the owner can always take their data). Everything else stays blocked.

export const OWNER_OPEN_WHEN_LOCKED = ["/api/license", "/api/auth", "/api/firm-admin/exports"];

export const isUnderPath = (route: string, prefixes: readonly string[]): boolean => prefixes.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));

export const ownerMayUseWhenLocked = (role: string, route: string): boolean => role === "owner" && isUnderPath(route, OWNER_OPEN_WHEN_LOCKED);
