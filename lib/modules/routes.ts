// lib/modules/routes.ts
// Route table (docs/ARCHITECTURE.md P2.3.2): which module a route needs, whether it still works in read-only
// access, and in which editions it exists. The first matching rule wins, so specific rules come first.
// tests/lic/unit/route-coverage.test.ts fails when an app/api route has no rule.
//
// Pattern syntax (segments split on "/"): a literal, "*" = exactly one segment, a trailing "/**" = the prefix itself
// and everything below it. Dynamic segments such as [id] are matched by "*".

import type { Edition, ModuleKey, Requirement } from "./registry";

export type HttpMethod = "GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RouteRule {
    pattern: string;
    /** Absent = every method. */
    methods?: HttpMethod[];
    /** `null` = core, always on. */
    module: Requirement | null;
    /** A second module the route needs as well (both must be on). */
    alsoRequires?: ModuleKey;
    /** Non-GET calls that still work in read-only access (they only read, or are needed to leave/secure the account). */
    readOnlySafe: boolean;
    editions: Edition[];
    /** Never refused for module, lifecycle or mobile-app reasons: a blocked or read-only firm must still read its own state. */
    exempt: boolean;
}

const BOTH: Edition[] = ["saas", "single-firm"];
const SAAS: Edition[] = ["saas"];
const SINGLE_FIRM: Edition[] = ["single-firm"];

interface RuleOptions {
    methods?: HttpMethod[];
    safe?: boolean;
    editions?: Edition[];
    exempt?: boolean;
    also?: ModuleKey;
}

function rule(pattern: string, module: Requirement | null, options: RuleOptions = {}): RouteRule {
    return { pattern, methods: options.methods, module, ...(options.also ? { alsoRequires: options.also } : {}), readOnlySafe: options.safe ?? false, editions: options.editions ?? BOTH, exempt: options.exempt ?? false };
}

export const ROUTE_TABLE: RouteRule[] = [
    // Platform (SaaS only)
    rule("/api/master-admin/**", null, { editions: SAAS }),
    rule("/api/cron/**", null, { editions: SAAS }),
    rule("/api/firm-admin/transactions", null, { editions: SAAS }),
    rule("/api/firm-admin/plan-history", null, { editions: SAAS }),
    rule("/api/licenses/**", null, { editions: SAAS }),
    rule("/api/directory/**", null, { editions: SAAS }),

    // Single-firm only (P2.9.2, API.md L4). The setup wizard and the license page stay reachable whatever the license says.
    rule("/api/setup/**", null, { editions: SINGLE_FIRM, exempt: true }),
    rule("/api/license/**", null, { editions: SINGLE_FIRM, exempt: true, safe: true }),
    rule("/api/owner/**", null, { editions: SINGLE_FIRM }),
    rule("/api/firm-admin/service-center-accounts", "service-centers", { editions: SINGLE_FIRM }),
    rule("/api/firm-admin/inquiries/**", "public-tracking", { editions: SINGLE_FIRM }),
    rule("/api/firm-admin/whatsapp/**", "whatsapp-notifications", { editions: SINGLE_FIRM }),

    // Both editions: what a client reads before it signs in
    rule("/api/instance", null, { safe: true, exempt: true }),
    rule("/api/health", null, { safe: true, exempt: true }),

    // Core: sign-in, profile, notifications, uploads, the firm's own entitlements and exports
    rule("/api/auth/**", null, { safe: true }),
    rule("/api/profile/update", null, { methods: ["PUT"], safe: true }),
    rule("/api/profile/phone-otp", null, { methods: ["POST"], safe: true }),
    // Deleting one's own account is a right (App Store 5.1.1(v), DPDP): it works in read-only and blocked access too.
    rule("/api/profile/delete-account", null, { methods: ["POST"], safe: true, exempt: true }),
    rule("/api/notifications/*/read", null, { methods: ["PATCH"], safe: true }),
    rule("/api/notifications/read-all", null, { methods: ["POST"], safe: true }),
    rule("/api/notifications/**", null),
    rule("/api/firm-admin/notifications", null, { methods: ["PATCH"], safe: true }),
    rule("/api/firm-admin/notifications", null),
    rule("/api/upload", null),
    rule("/api/firms/*", null),
    rule("/api/me/**", null, { safe: true, exempt: true }),
    rule("/api/meta/**", null, { safe: true, exempt: true }),
    rule("/api/firm-admin/exports/**", null, { safe: true }),
    rule("/api/firm-admin/connect-qr", null, { safe: true }),

    // Other tenants: no firm module at route level, per-record checks live in the services (P2.3.5)
    rule("/api/customer/**", null),
    rule("/api/service-center/**", null),
    rule("/api/public/**", null),
    // "Check warranty" in every dashboard: a firm checks any brand, with or without the Brand Warranty module.
    rule("/api/warranty/**", null),
    rule("/api/whatsapp/**", null),

    // Service requests. The list and detail reads are shared with the challan and stock screens.
    rule("/api/firm-admin/service-requests/installation-lineage", { anyOf: ["installation", "service-requests"] }),
    rule("/api/firm-admin/service-requests/**", "service-requests"),
    rule("/api/employee/service-requests", { anyOf: ["service-requests", "transport-challans", "stock"] }, { methods: ["GET"] }),
    rule("/api/employee/service-requests/*", { anyOf: ["service-requests", "transport-challans", "stock"] }, { methods: ["GET"] }),
    rule("/api/employee/service-requests/**", "service-requests"),
    rule("/api/firm-admin/products-with-company", "service-requests"),
    rule("/api/firm-admin/companies/*/common-details", "service-requests"),
    rule("/api/firm-admin/pre-service-requests/**", "customer-portal"),

    // Master data
    rule("/api/firm-admin/contacts/**", "contacts"),
    rule("/api/firm-admin/products/**", "products"),
    rule("/api/firm-admin/companies/**", "companies"),

    // People
    rule("/api/firm-admin/engineers/**", "engineers"),
    rule("/api/firm-admin/employees/**", "employees"),

    // Stock, challans, service centers
    rule("/api/stock", "stock"),
    rule("/api/firm-admin/replacement-stock/**", "stock"),
    rule("/api/firm-admin/direct-stock-bills/**", "stock"),
    rule("/api/firm-admin/transport-challans/**", "transport-challans"),
    rule("/api/firm-admin/service-contacts/**", "service-centers"),

    // Reports, logs, billing, anchors
    rule("/api/firm-admin/reports/**", "reports"),
    rule("/api/firm-admin/deleted-logs/**", "deleted-logs"),
    rule("/api/tally/**", "tally-billing"),
    // The Tally Connector's own endpoints: authenticated by its token, not by a session (lib/tally/connector-http.ts).
    rule("/api/integrations/tally/**", "tally-billing"),
    // Brand Warranty: the brand's own screens. The public lookup is under /api/public/warranty (module checked per brand there).
    rule("/api/firm-admin/brand-warranty/**", "brand-warranty"),
    rule("/api/serial-anchors/**", "serial-anchors"),
    rule("/api/firm-admin/serial-anchors/**", "serial-anchors"),

    // Installation and on-site (branch rules before the general on-site rule)
    rule("/api/installation/**", "installation"),
    rule("/api/on-site/requests/*/branch", "branches"),
    rule("/api/on-site/branches/**", "branches"),
    rule("/api/on-site/branch-stock/**", "branches"),
    rule("/api/on-site/transfers/firm-stock", "branches", { also: "stock" }),
    rule("/api/on-site/transfers/**", "branches"),
    rule("/api/on-site/**", "on-site"),
];

/** Rules that exist for routes a later task adds; the coverage test allows them to match no route yet. */
export const RULES_FOR_FUTURE_ROUTES: readonly string[] = [
    "/api/firm-admin/plan-history",
    "/api/firm-admin/exports/**",
    "/api/licenses/**",
    "/api/setup/**",
    "/api/license/**",
    "/api/firm-admin/service-center-accounts",
    "/api/firm-admin/inquiries/**",
    "/api/firm-admin/whatsapp/**",
    "/api/instance",
    "/api/health",
];

function decodeSegment(segment: string): string {
    try {
        const decoded = decodeURIComponent(segment);
        return decoded.includes("/") || decoded.includes("\\") ? segment : decoded;
    } catch {
        return segment;
    }
}

/**
 * The path the route table matches: each segment percent-decoded (`/api/firm-admin/%65mployees` is
 * `/api/firm-admin/employees`), double and trailing slashes removed, `.` and `..` resolved. A segment that is not valid
 * percent-encoding, or decodes to a slash, is kept as written and so matches no literal rule.
 */
export function normalizePath(pathname: string): string {
    const out: string[] = [];
    for (const raw of pathname.split("/")) {
        const segment = decodeSegment(raw);
        if (segment === "" || segment === ".") continue;
        if (segment === "..") out.pop();
        else out.push(segment);
    }
    return `/${out.join("/")}`;
}

function segmentsOf(path: string): string[] {
    return path.split("/").filter(Boolean);
}

export function matchesPattern(pattern: string, pathname: string): boolean {
    const patternSegments = segmentsOf(pattern);
    const pathSegments = segmentsOf(pathname);
    const prefixOnly = patternSegments[patternSegments.length - 1] === "**";
    const fixed = prefixOnly ? patternSegments.slice(0, -1) : patternSegments;
    if (prefixOnly ? pathSegments.length < fixed.length : pathSegments.length !== fixed.length) return false;
    return fixed.every((segment, index) => segment === "*" || segment === pathSegments[index]);
}

/** The first rule that matches the path and method, or `undefined` for an unmapped path (the guard treats that as core and logs it). */
export function matchRoute(pathname: string, method: string): RouteRule | undefined {
    const upper = method.toUpperCase();
    const path = normalizePath(pathname);
    return ROUTE_TABLE.find((entry) => matchesPattern(entry.pattern, path) && (!entry.methods || (entry.methods as string[]).includes(upper)));
}
