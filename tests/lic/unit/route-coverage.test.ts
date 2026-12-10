import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";
import { ROUTE_TABLE, RULES_FOR_FUTURE_ROUTES, matchRoute, matchesPattern, type HttpMethod } from "@/lib/modules/routes";

const API_DIR = path.join(process.cwd(), "app", "api");
const METHODS: HttpMethod[] = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];

interface ApiRoute {
    file: string;
    /** Concrete pathname: dynamic segments replaced by a sample value. */
    pathname: string;
    methods: HttpMethod[];
}

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : name === "route.ts" ? [full] : [];
    });
}

function exportedMethods(source: string): HttpMethod[] {
    const found = new Set<HttpMethod>();
    for (const method of METHODS) {
        const declared = new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b|export\\s+(?:const|let|var)\\s+${method}\\b`);
        if (declared.test(source)) found.add(method);
    }
    for (const block of source.matchAll(/export\s*\{([^}]*)\}/g)) {
        for (const name of block[1].split(",")) {
            const exported = name.trim().split(/\s+as\s+/).pop() as HttpMethod;
            if (METHODS.includes(exported)) found.add(exported);
        }
    }
    return [...found];
}

const routes: ApiRoute[] = walk(API_DIR)
    .sort()
    .map((file) => {
        const relative = path.relative(path.join(process.cwd(), "app"), path.dirname(file)).split(path.sep);
        return {
            file: path.relative(process.cwd(), file),
            pathname: "/" + relative.map((segment) => (/^\[.+\]$/.test(segment) ? "sample" : segment)).join("/"),
            methods: exportedMethods(readFileSync(file, "utf8")),
        };
    });

/** The reviewed list of non-GET calls that still work in read-only access. Changing it needs a decision. */
const READ_ONLY_SAFE_CALLS = [
    "POST /api/auth/forgot-password/lookup",
    "POST /api/auth/forgot-password/reset",
    "POST /api/auth/forgot-password/send-otp",
    "POST /api/auth/login",
    "POST /api/auth/login-otp/send",
    "POST /api/auth/login-otp/verify",
    "POST /api/auth/logout",
    "POST /api/auth/register",
    "POST /api/auth/send-otp",
    "PATCH /api/firm-admin/notifications",
    "PATCH /api/notifications/sample/read",
    "POST /api/notifications/read-all",
    "POST /api/profile/phone-otp",
    "PUT /api/profile/update",
];

describe("route table coverage", () => {
    it("finds the API routes (about 161 today)", () => {
        expect(routes.length).toBeGreaterThanOrEqual(150);
        expect(routes.every((route) => route.methods.length > 0)).toBe(true);
    });

    it("maps every app/api route and method to a rule", () => {
        const unmapped = routes.flatMap((route) =>
            route.methods.filter((method) => !matchRoute(route.pathname, method)).map((method) => `${method} ${route.pathname} (${route.file})`),
        );
        expect(unmapped).toEqual([]);
    });

    it("classifies every non-GET export for read-only access", () => {
        const safe = routes
            .flatMap((route) => route.methods.filter((method) => method !== "GET").map((method) => ({ method, pathname: route.pathname })))
            .filter(({ method, pathname }) => {
                const found = matchRoute(pathname, method);
                expect(typeof found?.readOnlySafe).toBe("boolean");
                return found!.readOnlySafe;
            })
            .map(({ method, pathname }) => `${method} ${pathname}`);
        expect(safe.sort()).toEqual([...READ_ONLY_SAFE_CALLS].sort());
    });

    it("only references modules that exist", () => {
        for (const entry of ROUTE_TABLE) {
            if (entry.module === null) continue;
            const keys: string[] = typeof entry.module === "string" ? [entry.module] : entry.module.anyOf;
            for (const key of keys) expect(MODULE_KEYS).toContain(key as ModuleKey);
        }
    });

    it("has no rule that no route reaches (dead or shadowed), except rules for routes added later", () => {
        const reached = new Set(
            routes.flatMap((route) => route.methods.map((method) => matchRoute(route.pathname, method))).filter((found) => found),
        );
        const dead = ROUTE_TABLE.filter((entry) => !reached.has(entry) && !RULES_FOR_FUTURE_ROUTES.includes(entry.pattern)).map((entry) => entry.pattern);
        expect(dead).toEqual([]);
    });

    it("uses every module in at least one rule", () => {
        const used = new Set<string>();
        for (const entry of ROUTE_TABLE) {
            if (entry.module === null) continue;
            for (const key of typeof entry.module === "string" ? [entry.module] : entry.module.anyOf) used.add(key);
        }
        const notRouted = MODULE_KEYS.filter((key) => !used.has(key));
        // Modules that gate behaviour rather than a route folder.
        expect(notRouted.sort()).toEqual(["mobile-app", "public-tracking", "whatsapp-notifications"]);
    });

    it("applies the examples of P2.3.2", () => {
        const needs = (p: string, m = "GET") => matchRoute(p, m)?.module;
        expect(needs("/api/firm-admin/transport-challans/abc/status", "PUT")).toBe("transport-challans");
        expect(needs("/api/firm-admin/service-requests/installation-lineage")).toEqual({ anyOf: ["installation", "service-requests"] });
        expect(needs("/api/firm-admin/service-requests/abc", "DELETE")).toBe("service-requests");
        expect(needs("/api/firm-admin/pre-service-requests/ABC")).toBe("customer-portal");
        expect(needs("/api/on-site/requests/abc/branch", "POST")).toBe("branches");
        expect(needs("/api/on-site/requests/abc/close", "POST")).toBe("on-site");
        expect(needs("/api/on-site/transfers/firm-stock")).toBe("branches");
        expect(needs("/api/employee/service-requests")).toEqual({ anyOf: ["service-requests", "transport-challans", "stock"] });
        expect(needs("/api/employee/service-requests", "POST")).toBe("service-requests");
        expect(needs("/api/auth/login", "POST")).toBeNull();
        expect(matchRoute("/api/firm-admin/transactions", "GET")?.editions).toEqual(["saas"]);
        expect(matchRoute("/api/master-admin/firms", "GET")?.editions).toEqual(["saas"]);
        expect(matchRoute("/api/cron/reset-monthly-counts", "GET")?.editions).toEqual(["saas"]);
    });

    it("returns undefined for an unmapped path", () => {
        expect(matchRoute("/api/something-new", "GET")).toBeUndefined();
    });
});

describe("matchesPattern", () => {
    it("treats * as one segment and /** as the prefix and everything below", () => {
        expect(matchesPattern("/api/a/*/b", "/api/a/x/b")).toBe(true);
        expect(matchesPattern("/api/a/*/b", "/api/a/x/y/b")).toBe(false);
        expect(matchesPattern("/api/a/**", "/api/a")).toBe(true);
        expect(matchesPattern("/api/a/**", "/api/a/b/c")).toBe(true);
        expect(matchesPattern("/api/a/**", "/api/ab")).toBe(false);
        expect(matchesPattern("/api/a", "/api/a/")).toBe(true);
    });
});
