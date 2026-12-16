// R3 wave A, QA: pre-RMA in single-firm (T-221/API) and the pre-setup reachability of /connect (T-225) through the real route and proxy.
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSetupCache } from "@/lib/services/setup.service";
import { getDb } from "../../../ws/helpers";
import * as preRma from "@/app/api/customer/pre-service-requests/route";
import { as, call, envBegin, envEnd, HOST, mkUser, seedInstall, type RouteModule } from "./world";

const products = [{ name: "Split AC", serialNumber: "SN-1" }];
afterAll(() => envEnd());

describe("R3 pre-RMA, single-firm", () => {
    beforeEach(() => { envEnd(); envBegin("single-firm"); });

    it("firmId optional; the install's own id accepted; any other id, object, array of foreign ids or number is 400 and stores nothing", async () => {
        const inst = await seedInstall();
        const db = await getDb();
        const customer = await mkUser("customer", null, "Cust-pass-12345");
        const r = (body: Record<string, unknown>) => as(preRma as RouteModule, customer, "POST", "/api/customer/pre-service-requests", { body });
        const none = await r({ servicedProducts: products });
        expect(none.status, JSON.stringify(none.body)).toBe(200);
        expect((await r({ firmId: String(inst.firmId), servicedProducts: products })).status).toBe(200);
        expect((await r({ firmId: null, servicedProducts: products })).status).toBe(200);
        expect((await r({ firmId: "", servicedProducts: products })).status).toBe(200);
        const stored = await db.collection("preServiceRequests").find({}).toArray();
        expect(stored).toHaveLength(4);
        expect(stored.every((s) => String(s.firmId) === String(inst.firmId))).toBe(true);
        for (const bad of [String(inst.otherFirmId), new ObjectId().toString(), { $ne: String(inst.firmId) }, [String(inst.otherFirmId)], 12345, "not-an-id"]) {
            const x = await r({ firmId: bad, servicedProducts: products });
            expect(x.status, JSON.stringify(bad)).toBe(400);
        }
        expect(await db.collection("preServiceRequests").countDocuments()).toBe(4);
        // products are still validated
        expect((await r({})).status).toBe(400);
        expect((await r({ servicedProducts: "x" })).status).toBe(400);
    });

    // BUG-R3-003 (fixed): a firmId that is not a string is a 400, not a TypeError 500.
    it("a firmId object that cannot be turned into text is a 400, not a 500", async () => {
        const inst = await seedInstall();
        const customer = await mkUser("customer", null, "Cust-pass-12345");
        const x = await as(preRma as RouteModule, customer, "POST", "/api/customer/pre-service-requests", { body: { firmId: { toString: "x" }, servicedProducts: products } });
        expect(x.status).toBe(400);
        expect(inst.firmId).toBeTruthy();
    });

    it("signed out is 401, and a staff account cannot file one", async () => {
        const inst = await seedInstall();
        expect((await as(preRma as RouteModule, null, "POST", "/api/customer/pre-service-requests", { body: { servicedProducts: products } })).status).toBe(401);
        const staff = await as(preRma as RouteModule, inst.admin, "POST", "/api/customer/pre-service-requests", { body: { servicedProducts: products } });
        expect([401, 403, 404]).toContain(staff.status);
    });

    it("SaaS: firmId is still required and a real firm still works", async () => {
        envEnd(); envBegin("saas");
        await seedInstall().catch(() => undefined); // creates two firms + users (setup completed)
        const db = await getDb();
        const firm = await db.collection("firms").findOne({ name: "Acme Electronics" });
        const customer = await mkUser("customer", null, "Cust-pass-12345");
        const r = (body: Record<string, unknown>) => call(preRma as RouteModule, "POST", "/api/customer/pre-service-requests", { token: customer.token, body });
        expect((await r({ servicedProducts: products })).status).toBe(400);
        expect((await r({ firmId: String(firm!._id), servicedProducts: products })).status).toBe(200);
    });
});

describe("R3 /connect before setup (proxy)", () => {
    beforeEach(() => { envEnd(); envBegin("single-firm"); });
    const hit = async (path: string) => (await (await import("@/proxy")).proxy(new NextRequest(`https://${HOST}${path}`))).headers.get("location");

    it("setup unfinished: /connect and /connect/* open with no login; /connection, /connectx, /dashboard, /login go to /setup", async () => {
        await seedInstall({ incomplete: true });
        resetSetupCache();
        for (const p of ["/connect", "/connect/", "/connect/anything", "/connect?s=https%3A%2F%2Ffirm.test&c=ACME7Q"]) expect(await hit(p), p).toBeNull();
        for (const p of ["/connection", "/connectx", "/connect-me", "/connect.html/../x", "/CONNECT", "/dashboard", "/login", "/", "/license", "/connectivity/connect"]) {
            // `/CONNECT` and friends are different paths in Next (case-sensitive routing): they must still be held back
            const loc = await hit(p);
            expect(loc, p).toBe(`https://${HOST}/setup`);
        }
    });

    it("setup complete: everything is served", async () => {
        await seedInstall();
        resetSetupCache();
        for (const p of ["/connect", "/connection", "/dashboard"]) expect(await hit(p), p).toBeNull();
    });

    it("SaaS: proxy never redirects", async () => {
        envEnd(); envBegin("saas");
        for (const p of ["/connect", "/connection", "/dashboard"]) expect(await hit(p), p).toBeNull();
    });

    it("the connect page is static: no fetch, no auth hooks, and does not echo the query", async () => {
        const { readFileSync } = await import("node:fs");
        const src = readFileSync("app/connect/page.tsx", "utf8");
        expect(src).not.toMatch(/fetch\(|useEffect|useAuth|searchParams|cookies\(|headers\(|dangerouslySetInnerHTML|"use client"/);
        vi.restoreAllMocks();
    });
});
