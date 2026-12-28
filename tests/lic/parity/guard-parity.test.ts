// T-150 guard parity (US-009, ARCHITECTURE P2.8.2).
//
// For EVERY exported handler of EVERY app/api route that is wrapped in withAuth, the roles and permission it declares are
// recorded (withAuth is replaced by a recorder while the route modules load). Then the pre-R1 guard (oldWithAuth, a verbatim
// copy of lib/handlers/api-handler.ts at 11ac843) and the current guard are both run, against the same real database, for
//   route x method x {every role variant} x {legacy-basic, legacy-advanced} x {no expiry, future expiry, in grace}
//   x {lazy Legacy (no entitlements field), migrated Legacy (plan + entitlements written)}
// and must give the same decision (HTTP status + error text, and whether the handler ran).
// With ENTITLEMENTS_ENFORCEMENT=shadow the same must hold AND no "would-deny" or "unmapped route" line may be logged.
//
// Needs the local test MongoDB replica set (WS_TEST_MONGODB_URI, port 27019 here, database name ending in _test).

import path from "node:path";
import { readdirSync, statSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted(() => ({ calls: [] as { roles: string[]; permission: unknown; options: unknown }[] }));

vi.mock("@/lib/handlers/api-handler", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/handlers/api-handler")>();
    return {
        ...actual,
        withAuth: (handler: unknown, roles: string[], permission?: unknown, options?: unknown) => {
            const recorder = (..._args: unknown[]) => NextResponse.json({ recorder: true });
            Object.assign(recorder, { __guard: { roles, permission, options } });
            recorded.calls.push({ roles, permission, options });
            return recorder;
        },
    };
});

import { withAuth as newWithAuth } from "@/lib/handlers/api-handler";
import { oldWithAuth } from "./old-with-auth";
import { ALL_EMPLOYEE_PERMISSION_KEYS } from "@/lib/permissions";
import { matchRoute } from "@/lib/modules/routes";
import { isNewSingleFirmOnlyRoute, isOptInRoute } from "./pre-r1";
import { applyTemplateToFirm } from "@/lib/services/plan.service";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getDb, resetAll } from "../../ws/helpers";

// ---- the real guards under test (the mock above replaced withAuth for route modules only) -------------------------------
let realNewWithAuth: typeof import("@/lib/handlers/api-handler").withAuth;
beforeAll(async () => {
    realNewWithAuth = (await vi.importActual<typeof import("@/lib/handlers/api-handler")>("@/lib/handlers/api-handler")).withAuth;
});
void newWithAuth;

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Method = (typeof METHODS)[number];
interface Guarded {
    file: string;
    pathname: string;
    method: Method;
    roles: string[];
    permission: unknown;
    options: unknown;
}

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : name === "route.ts" ? [full] : [];
    });
}

const IMPORT_FAILURES: string[] = [];
const NO_GUARD: string[] = [];
const guarded: Guarded[] = [];

const ctx = { actor: { id: new ObjectId().toString(), name: "parity", role: "masterAdmin" }, requestIp: null, source: "script" as const };

type Variant = { key: string; role: string; permissions?: string[]; withBranch?: boolean };
const VARIANTS: Variant[] = [
    { key: "firmAdmin", role: "firmAdmin" },
    { key: "employee-legacy", role: "employee" },
    { key: "employee-all", role: "employee", permissions: ALL_EMPLOYEE_PERMISSION_KEYS },
    { key: "employee-none", role: "employee", permissions: [] },
    { key: "engineer", role: "engineer" },
    { key: "branchManager", role: "branchManager", withBranch: true },
    { key: "masterAdmin", role: "masterAdmin" },
    { key: "customer", role: "customer" },
    { key: "service-center", role: "service-center" },
];

interface Scenario {
    label: string;
    firmId: ObjectId;
    tokens: Map<string, string>; // variant key -> JWT
}
const scenarios: Scenario[] = [];
const secret = () => new TextEncoder().encode(process.env.JWT_SECRET_KEY);
async function sign(payload: Record<string, unknown>): Promise<string> {
    return new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(secret());
}

const DAY = 86_400_000;
const EXPIRIES: { key: string; value: Date | null }[] = [
    { key: "no-expiry", value: null },
    { key: "future", value: new Date(Date.now() + 40 * DAY) },
    { key: "grace", value: new Date(Date.now() - 2 * DAY) },
];

beforeAll(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    const db = await getDb();
    await resetAll();
    invalidateAll();

    // 1. Collect the guard metadata of every route (the recorder runs at import time).
    const apiDir = path.join(process.cwd(), "app", "api");
    for (const file of walk(apiDir).sort()) {
        const relative = path.relative(path.join(process.cwd(), "app"), path.dirname(file)).split(path.sep);
        const pathname = "/" + relative.map((segment) => (/^\[.+\]$/.test(segment) ? "sample" : segment)).join("/");
        let mod: Record<string, unknown>;
        try {
            mod = await import(/* @vite-ignore */ file);
        } catch (error) {
            IMPORT_FAILURES.push(`${path.relative(process.cwd(), file)}: ${(error as Error).message.split("\n")[0]}`);
            continue;
        }
        let any = false;
        for (const method of METHODS) {
            const exported = mod[method] as (((...a: never[]) => unknown) & { __guard?: { roles: string[]; permission: unknown; options: unknown } }) | undefined;
            if (typeof exported !== "function") continue;
            if (!exported.__guard) continue;
            any = true;
            // Routes that are new in R2 and single-firm only (404 in SaaS) have no pre-R1 behaviour to compare with. A pre-R1 route is never skipped.
            if (isNewSingleFirmOnlyRoute(path.relative(process.cwd(), file), pathname, method) || isOptInRoute(pathname, method)) continue;
            guarded.push({ file: path.relative(process.cwd(), file), pathname, method, ...exported.__guard });
        }
        if (!any) NO_GUARD.push(path.relative(process.cwd(), file));
    }

    // 2. Firms and users.
    for (const tier of ["basic", "advanced"] as const) {
        for (const expiry of EXPIRIES) {
            for (const storage of ["lazy", "migrated"] as const) {
                const firmId = new ObjectId();
                await db.collection("firms").insertOne({
                    _id: firmId,
                    name: `Parity ${tier} ${expiry.key} ${storage}`,
                    type: "distributor",
                    subscriptionTier: tier,
                    enableWhatsApp: tier === "advanced",
                    ...(expiry.value ? { subscriptionExpiryDate: expiry.value, subscriptionStatus: "active" } : {}),
                });
                if (storage === "migrated") {
                    await applyTemplateToFirm(firmId.toString(), { templateKey: tier === "advanced" ? "legacy-advanced" : "legacy-basic", clearOverrides: true }, ctx);
                }
                const tokens = new Map<string, string>();
                for (const variant of VARIANTS) {
                    const _id = new ObjectId();
                    const firmBound = !["masterAdmin", "customer", "service-center"].includes(variant.role);
                    await db.collection("users").insertOne({
                        _id,
                        role: variant.role,
                        name: `${variant.key} ${firmId}`,
                        email: `${variant.key}-${_id}@parity.test`,
                        phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
                        status: "active",
                        firmId: firmBound ? firmId : null,
                        ...(variant.permissions ? { permissions: variant.permissions } : {}),
                        ...(variant.withBranch ? { branchId: new ObjectId() } : {}),
                    });
                    tokens.set(variant.key, await sign({ id: String(_id), role: variant.role, name: variant.key }));
                }
                scenarios.push({ label: `${tier}/${expiry.key}/${storage}`, firmId, tokens });
            }
        }
    }
}, 120_000);

afterAll(async () => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
});

const stub = () => NextResponse.json({ ok: true });

async function decide(guard: ReturnType<typeof oldWithAuth>, token: string, g: Guarded): Promise<string> {
    const request = new NextRequest(`http://localhost${g.pathname}`, { method: g.method, headers: { cookie: `token=${token}` } });
    const response = await guard(request, { params: Promise.resolve({}) });
    const body = await response.clone().json().catch(() => ({}));
    return `${response.status}|${body.error ?? (body.ok ? "handler-ran" : "")}`;
}

describe("route inventory", () => {
    it("records the guard of (nearly) every route; import failures and unguarded routes are explicit", () => {
        const guardedFiles = new Set(guarded.map((g) => g.file));
        // eslint-disable-next-line no-console
        console.log(`[parity] routes with a recorded withAuth: ${guardedFiles.size}; method-handlers: ${guarded.length}; import failures: ${IMPORT_FAILURES.length}; no-withAuth files: ${NO_GUARD.length}`);
        expect(IMPORT_FAILURES, "route modules that could not be imported (their guard is NOT compared)").toEqual([]);
        // These are the files outside withAuth that the architecture lists (P2.3.3); anything else must be a bug in the recorder.
        expect(NO_GUARD.sort()).toEqual(
            [
                "app/api/auth/forgot-password/lookup/route.ts", "app/api/auth/forgot-password/reset/route.ts", "app/api/auth/forgot-password/send-otp/route.ts",
                "app/api/auth/login-otp/send/route.ts", "app/api/auth/login-otp/verify/route.ts", "app/api/auth/login/route.ts", "app/api/auth/logout/route.ts",
                "app/api/auth/register/route.ts", "app/api/auth/send-otp/route.ts", "app/api/cron/reset-monthly-counts/route.ts", "app/api/directory/[code]/route.ts", "app/api/health/route.ts", "app/api/instance/route.ts",
                // The Tally Connector signs in with its own token and is gated by guardPublic (docs/TALLY_CONNECTOR.md).
                "app/api/integrations/tally/push/route.ts", "app/api/integrations/tally/status/route.ts",
                "app/api/license/recover/route.ts", "app/api/licenses/status/route.ts",
                "app/api/public/firms/route.ts", "app/api/public/inquiries/route.ts", "app/api/public/service-requests/[rma]/route.ts",
                "app/api/public/warranty/brands/route.ts", "app/api/public/warranty/lookup/route.ts",
                "app/api/setup/complete/route.ts", "app/api/setup/domain/route.ts", "app/api/setup/firm/route.ts", "app/api/setup/health/route.ts",
                "app/api/setup/integrations/[kind]/test/route.ts", "app/api/setup/integrations/email/route.ts", "app/api/setup/integrations/whatsapp/route.ts",
                "app/api/setup/license/route.ts", "app/api/setup/owner/route.ts", "app/api/setup/state/route.ts", "app/api/whatsapp/webhook/route.ts",
            ].sort(),
        );
        expect(guardedFiles.size).toBeGreaterThanOrEqual(145);
    });
});

describe.each(["on", "shadow"] as const)("guard parity, ENTITLEMENTS_ENFORCEMENT=%s", (mode) => {
    it("every route x method x role variant x firm scenario decides exactly as the pre-R1 withAuth", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = mode;
        invalidateAll();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const mismatches: string[] = [];
        let compared = 0;
        let allowed = 0;
        // Shadow mode compares the full matrix too: it is the mode production starts in.
        for (const g of guarded) {
            const oldGuard = oldWithAuth(stub as never, g.roles as never, g.permission as never);
            const newGuard = realNewWithAuth(stub as never, g.roles as never, g.permission as never, g.options as never);
            for (const scenario of scenarios) {
                for (const variant of VARIANTS) {
                    const token = scenario.tokens.get(variant.key)!;
                    const before = await decide(oldGuard, token, g);
                    const after = await decide(newGuard as never, token, g);
                    compared++;
                    if (before === `200|handler-ran`) allowed++;
                    if (before !== after) mismatches.push(`${g.method} ${g.pathname} as ${variant.key} on ${scenario.label}: old=${before} new=${after}`);
                }
            }
        }
        const lines = warn.mock.calls.map((c) => String(c[0]));
        warn.mockRestore();
        // eslint-disable-next-line no-console
        console.log(`[parity:${mode}] compared ${compared} decisions (${allowed} allowed by the old guard) over ${guarded.length} route-methods x ${scenarios.length} firm scenarios x ${VARIANTS.length} role variants`);
        expect(mismatches.slice(0, 40)).toEqual([]);
        expect(lines.filter((l) => l.includes("would-deny") || l.includes("unmapped route")).slice(0, 20)).toEqual([]);
        expect(allowed).toBeGreaterThan(1000);
    }, 580_000);
});

describe("parity sanity: the oracle can fail", () => {
    it("the old and new guard do differ once a Legacy firm is switched to a plan with a module off (proves the comparison is live)", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        const db = await getDb();
        const scenario = scenarios.find((s) => s.label === "basic/no-expiry/lazy")!;
        await db.collection("firms").updateOne({ _id: scenario.firmId }, { $set: { plan: { templateKey: "legacy-basic" }, entitlements: { modules: { stock: false } } } });
        invalidateAll();
        const g = guarded.find((x) => x.pathname === "/api/stock" && x.method === "GET")!;
        const before = await decide(oldWithAuth(stub as never, g.roles as never, g.permission as never), scenario.tokens.get("firmAdmin")!, g);
        const after = await decide(realNewWithAuth(stub as never, g.roles as never, g.permission as never, g.options as never) as never, scenario.tokens.get("firmAdmin")!, g);
        await db.collection("firms").updateOne({ _id: scenario.firmId }, { $unset: { plan: "", entitlements: "" } });
        invalidateAll();
        expect(before).toBe("200|handler-ran");
        expect(after.startsWith("403|")).toBe(true);
    });
});
