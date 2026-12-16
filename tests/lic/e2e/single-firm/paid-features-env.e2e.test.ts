// T-205 BUG-001: the enforcement switches are runtime environment variables, and a lifetime firm owns its .env.
// These tests FAIL today (see docs/QA_REPORT_LIC_R2.md BUG-001). They pass once a single-firm build forces module and limit enforcement on.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../ws/helpers";
import { as, auditActions, envBegin, envEnd, installDoc, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

let stock: RouteModule;
let employees: RouteModule;
let products: RouteModule;
let licenseRoute: RouteModule;
let meEnt: RouteModule;
beforeAll(async () => {
    stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
    employees = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    licenseRoute = (await import("@/app/api/license/route")) as unknown as RouteModule;
    meEnt = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
});

// Licensed: a small set WITHOUT stock, 2 employees.
const SMALL = ["service-requests", "contacts", "products", "companies", "employees"];
let w: Install;
beforeEach(async () => {
    envBegin();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    w = await seedInstall({ modules: SMALL, limits: { employees: 2, products: 3 } });
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());
const newEmployee = (n: number) => ({ name: "Emp", email: `emp-${n}-${Date.now()}@acme.test`, phone: "9800000000", password: "Aa1!tester-xyz-long" });
const stockGet = () => as(stock, w.admin, "GET", "/api/stock");

describe("PAID FEATURES STAY PAID with the install's DEFAULT and TAMPERED enforcement environment", () => {
    // A single-firm install gets whatever ENTITLEMENTS_ENFORCEMENT / LIMITS_ENFORCEMENT its own .env says. .env.example ships
    // `ENTITLEMENTS_ENFORCEMENT=shadow`, the code default is shadow, and the firm owns the file.
    it("DEFAULT env (nothing set): a module that is not licensed must still be refused", async () => {
        const r = await stockGet();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
    });

    it("ENTITLEMENTS_ENFORCEMENT=shadow (the .env.example value): a module that is not licensed must still be refused", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        const r = await stockGet();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
    });

    it("ENTITLEMENTS_ENFORCEMENT=off (a firm edits its own .env): a module that is not licensed must still be refused", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        const r = await stockGet();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
    });

    it("LIMITS_ENFORCEMENT=off: the licensed employees limit must still hold", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        process.env.LIMITS_ENFORCEMENT = "off";
        expect((await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(10) })).status).toBe(201);
        const over = await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(11) });
        expect({ status: over.status, code: over.body?.code }).toEqual({ status: 403, code: "LIMIT_REACHED" });
    });

    it("both switches off (the documented kill switch): nothing may be unlocked", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        process.env.LIMITS_ENFORCEMENT = "off";
        const r = await stockGet();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
    });
});
