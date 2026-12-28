// Brand Warranty (docs/BRAND_WARRANTY.md): the warranty rule, reading serial numbers, and the real route handlers against the
// local test MongoDB, including that no firm gets the module without it being switched on.
/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies of the routes under test */
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as batchRoute from "@/app/api/firm-admin/brand-warranty/batches/[id]/route";
import * as batchesRoute from "@/app/api/firm-admin/brand-warranty/batches/route";
import * as logoRoute from "@/app/api/firm-admin/brand-warranty/brands/[id]/logo/route";
import * as brandRoute from "@/app/api/firm-admin/brand-warranty/brands/[id]/route";
import * as brandsRoute from "@/app/api/firm-admin/brand-warranty/brands/route";
import * as missesRoute from "@/app/api/firm-admin/brand-warranty/misses/route";
import * as productRoute from "@/app/api/firm-admin/brand-warranty/products/[id]/route";
import * as productsRoute from "@/app/api/firm-admin/brand-warranty/products/route";
import * as serialRoute from "@/app/api/firm-admin/brand-warranty/serials/[id]/route";
import * as serialsRoute from "@/app/api/firm-admin/brand-warranty/serials/route";
import * as publicBrandsRoute from "@/app/api/public/warranty/brands/route";
import * as lookupRoute from "@/app/api/public/warranty/lookup/route";
import * as dashboardLookupRoute from "@/app/api/warranty/lookup/route";
import { LEGACY_ENTITLEMENTS, normalizeEntitlements } from "@/components/entitlements/legacy";
import { resolveWarranty, saleDateProblem, type WarrantyFacts } from "@/lib/brand-warranty/rule";
import { expandRange, looseKeyOf, parseSerialText, serialProblem } from "@/lib/brand-warranty/serials";
import { rowsFromSheet, sheetDay } from "@/lib/brand-warranty/sheet";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { dayString, istDay, parseIsoDay } from "@/lib/utils/serial-key";
import { NextRequest } from "next/server";
import { call, mkUser, seedWorld, type Person, type RouteModule, type World } from "../e2e/harness";

const R = Object.fromEntries(
    Object.entries({ batch: batchRoute, batches: batchesRoute, brand: brandRoute, brands: brandsRoute, misses: missesRoute, product: productRoute, products: productsRoute, serial: serialRoute, serials: serialsRoute, publicBrands: publicBrandsRoute, lookup: lookupRoute, dashboardLookup: dashboardLookupRoute })
        .map(([name, route]) => [name, route as unknown as RouteModule]),
) as Record<string, RouteModule>;
const BASE = "/api/firm-admin/brand-warranty";
const day = (value: string) => parseIsoDay(value)!;

describe("the warranty rule", () => {
    const facts = (over: Partial<WarrantyFacts> = {}): WarrantyFacts => ({ warrantyMonths: 12, startRule: "sale", extraMonths: 3, manufacturedOn: day("2026-01-10"), ...over });
    const at = (f: WarrantyFacts, today: string) => {
        const a = resolveWarranty(f, day(today));
        return { status: a.status, through: dayString(a.coveredThrough), extra: dayString(a.extraThrough), left: a.daysLeft };
    };
    it("starts on the sale date when it is known, without extra months", () => {
        const sold = facts({ saleDate: day("2026-03-05") });
        expect(at(sold, "2027-03-05")).toEqual({ status: "active", through: "2027-03-05", extra: null, left: 1 });
        expect(at(sold, "2027-03-06")).toEqual({ status: "expired", through: "2027-03-05", extra: null, left: 0 });
    });
    it("counts from manufacturing and adds the extra months until then", () => {
        expect(at(facts(), "2027-01-10")).toMatchObject({ status: "active", through: "2027-01-10", extra: "2027-04-10" });
        expect(at(facts(), "2027-01-11").status).toBe("extra");
        expect(at(facts(), "2027-04-10")).toMatchObject({ status: "extra", left: 1 });
        expect(at(facts(), "2027-04-11").status).toBe("expired");
    });
    it("a brand that counts from manufacturing ignores the sale date and the extra months", () => {
        expect(at(facts({ startRule: "manufacture", saleDate: day("2026-12-01") }), "2027-01-11")).toEqual({ status: "expired", through: "2027-01-10", extra: null, left: 0 });
    });
    it("month ends, no warranty and blocked", () => {
        expect(at(facts({ manufacturedOn: day("2026-01-31"), warrantyMonths: 1, extraMonths: 0 }), "2026-02-01").through).toBe("2026-02-28");
        expect(at(facts({ warrantyMonths: 0 }), "2026-02-01")).toEqual({ status: "none", through: null, extra: null, left: 0 });
        expect(at(facts({ blocked: true }), "2026-02-01")).toMatchObject({ status: "blocked", left: 0 });
    });
    it("refuses a sale before manufacturing or in the future", () => {
        expect(saleDateProblem(day("2026-01-09"), day("2026-01-10"), day("2026-06-01"))).toContain("before the manufacturing");
        expect(saleDateProblem(day("2026-06-02"), day("2026-01-10"), day("2026-06-01"))).toContain("future");
        expect(saleDateProblem(day("2026-01-10"), day("2026-01-10"), day("2026-06-01"))).toBeNull();
    });
});

describe("reading serial numbers", () => {
    it("expands a range and explains one that cannot be", () => {
        expect(expandRange("zi-008", "ZI-011")).toEqual({ ok: true, serials: ["ZI-008", "ZI-009", "ZI-010", "ZI-011"] });
        for (const [a, b] of [["ZI-1", "ZI-10"], ["ZI-5", "ZI-1"], ["AA-1", "BB-2"], ["ZI-A", "ZI-B"], ["ZI-00001", "ZI-90000"]]) expect(expandRange(a, b).ok, `${a} ${b}`).toBe(false);
    });
    it("reads a typed list with ranges in it", () => {
        expect(parseSerialText("A-100\r\n\n A-101 ,B7X\nC-01 to C-03").serials).toEqual(["A-100", "A-101", "B7X", "C-01", "C-02", "C-03"]);
        expect(parseSerialText("C-01 to D-03").errors).toHaveLength(1);
    });
    it("refuses what is not a serial", () => {
        for (const bad of ["", "AB", "N/A", "<b>x</b>", "-A12", "x".repeat(61)]) expect(serialProblem(bad), bad).not.toBeNull();
        for (const good of ["ZI-PS-00417", "8601 2345", "A/B.C_1"]) expect(serialProblem(good), good).toBeNull();
        expect(looseKeyOf("zi-ps 00417")).toBe("ZIPS00417");
    });
    it("reads a sheet: headings, leading zeros, dates, and numbers Excel has cut", () => {
        const s = (v: unknown, w?: string) => ({ v, w });
        const read = rowsFromSheet([
            [s("Zoel India stock")], [s("Model"), s("Serial No."), s("Sale Date")],
            [s("X"), s(123, "000123"), s(46_387)], [s("X"), s(860_123_456_789, "8.60123E+11"), s("05/03/2026")], [s("X"), s("ZI-9"), undefined],
            [s("X"), s(8.6e17)], [s("X"), s("ZI-10"), s("31/02/2026")], [undefined, undefined],
        ]);
        expect(read.entries).toEqual([{ serial: "000123", saleDate: "2026-12-31" }, { serial: "860123456789", saleDate: "2026-03-05" }, { serial: "ZI-9", saleDate: null }]);
        expect(read.errors.map((e) => e.slice(0, 6))).toEqual(["Row 6:", "Row 7:"]);
        expect(rowsFromSheet([[s("ZI-1")], [s("ZI-2")]]).entries.map((e) => e.serial)).toEqual(["ZI-1", "ZI-2"]);
        expect(sheetDay({ v: "2026-12-28" })).toBe("2026-12-28");
    });
});

describe("the module and its routes", () => {
    let world: World;
    let employee: Person;
    const mode = process.env.ENTITLEMENTS_ENFORCEMENT;
    const api = (route: string, method: string, path: string, body?: unknown, id?: string, who: Person = world.admin) =>
        call(R[route], method, `${BASE}${path}`, { token: who.token, body, params: id ? { id } : {} });
    const lookup = (brand: string, serial: string) => call(R.lookup, "GET", `/api/public/warranty/lookup?${new URLSearchParams({ brand, serial })}`);
    const switchOn = async (firmId = world.firmId, on = true) => {
        await world.db.collection("firms").updateOne({ _id: firmId }, { $set: { "entitlements.modules.brand-warranty": on } });
        invalidateAll();
    };
    /** A brand with one 12-month product. */
    const setUp = async (over: Record<string, unknown> = {}) => {
        const brand = (await api("brands", "POST", "/brands", { name: "Zoel India", supportPhone: "+91 98765 43210", ...over })).body.brand;
        const product = (await api("products", "POST", "/products", { brandId: brand.id, name: "Power Supply", modelNo: "ZI-PS-10", warrantyMonths: 12 })).body.product;
        return { brand, product };
    };
    const entry = (productId: string, over: Record<string, unknown>) => ({ productId, manufacturedOn: "2026-01-10", source: "list", ...over });

    beforeEach(async () => {
        world = await seedWorld();
        delete process.env.ENTITLEMENTS_ENFORCEMENT; // shadow, as in production
        await switchOn();
        employee = await mkUser(world.db, "employee", world.firmId, { permissions: ["contacts"] });
    });
    afterEach(() => {
        if (mode === undefined) delete process.env.ENTITLEMENTS_ENFORCEMENT;
        else process.env.ENTITLEMENTS_ENFORCEMENT = mode;
    });

    it("is off for every firm until it is switched on, even while module checks are in shadow", async () => {
        const other = world.otherFirm;
        const ent = await getEntitlements(String(other.firmId));
        expect(ent.modules["brand-warranty"]).toBe(false);
        expect(ent.modules["tally-billing"]).toBe(true);
        const refused = await api("brands", "GET", "/brands", undefined, undefined, other.admin);
        expect(refused.status).toBe(403);
        expect(refused.body.code).toBe("FEATURE_DISABLED");
        expect((await api("brands", "GET", "/brands")).status).toBe(200);
        expect(LEGACY_ENTITLEMENTS.modules["brand-warranty"]).toBe(false);
        expect(normalizeEntitlements({ modules: { "brand-warranty": true } }).modules["brand-warranty"]).toBe(true);
    });

    it("only the firm admin changes brands; an employee needs the permission; other firms see nothing", async () => {
        const { brand, product } = await setUp();
        expect((await api("brands", "POST", "/brands", { name: "Mine" }, undefined, world.employee)).status).toBe(403);
        expect((await api("brands", "GET", "/brands", undefined, undefined, world.employee)).status).toBe(200);
        expect((await api("products", "GET", `/products?brandId=${brand.id}`, undefined, undefined, world.engineer)).status).toBe(403);
        await switchOn(world.otherFirm.firmId);
        const stranger = world.otherFirm.admin;
        expect((await api("brand", "PATCH", `/brands/${brand.id}`, { name: "Taken" }, brand.id, stranger)).status).toBe(404);
        expect((await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-001"] }), undefined, stranger)).status).toBe(404);
        const again = await api("brands", "POST", "/brands", { name: "zoel  INDIA" }, undefined, stranger);
        expect(again.status).toBe(409);
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        expect((await api("brands", "GET", "/brands", undefined, undefined, employee)).status).toBe(403);
    });

    it("checks an entry before saving it, and never saves a serial twice", async () => {
        const { brand, product } = await setUp();
        const first = entry(product.id, { serials: ["ZI-001", "zi-001", "ZI-002"] });
        const preview = (await api("batches", "POST", "/batches", { ...first, preview: true })).body.preview;
        expect(preview).toMatchObject({ count: 2, repeatedCount: 1, existingCount: 0, invalidCount: 0, first: "ZI-001", last: "ZI-002", warranty: { coveredThrough: "2027-01-10", extraThrough: "2027-04-10" } });
        expect(await world.db.collection("warrantySerials").countDocuments()).toBe(0);
        const sold = entry(product.id, { source: "file", serials: [{ serial: "ZI-009", saleDate: "2026-03-05" }], preview: true });
        expect((await api("batches", "POST", "/batches", sold)).body.preview.warranty).toMatchObject({ coveredThrough: "2027-01-10", extraThrough: "2027-04-10" }); // without the sale date
        const saved = await api("batches", "POST", "/batches", first);
        expect(saved.body.batch).toMatchObject({ count: 2, firstSerial: "ZI-001" });

        const range = entry(product.id, { source: "range", from: "ZI-002", to: "ZI-004" });
        const refused = await api("batches", "POST", "/batches", range);
        expect(refused.status).toBe(409);
        expect(refused.body).toMatchObject({ code: "SERIALS_EXIST", existing: ["ZI-002"], existingCount: 1 });
        expect((await api("batches", "POST", "/batches", { ...range, skipExisting: true })).body).toMatchObject({ skipped: 1, batch: { count: 2 } });
        const list = (await api("serials", "GET", `/serials?brandId=${brand.id}&q=zi00`)).body;
        expect(list.total).toBe(4);
        expect(list.items[0]).toMatchObject({ serial: "ZI-001", warranty: { status: "active" } });

        const bad = await api("batches", "POST", "/batches", entry(product.id, { serials: ["OK-1", "??"] }));
        expect(bad.status).toBe(400);
        expect(await world.db.collection("warrantySerials").countDocuments()).toBe(4);
        expect((await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZZ-1"], manufacturedOn: "2999-01-01" }))).status).toBe(400);
    });

    it("two people entering the same serial at once: one wins, the other saves nothing", async () => {
        const { product } = await setUp();
        const both = await Promise.all([["A-1", "A-2", "A-3"], ["A-3", "A-4"]].map((serials) => api("batches", "POST", "/batches", entry(product.id, { serials }))));
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        const won = both.find((r) => r.status === 200)!.body.batch.count;
        expect(await world.db.collection("warrantySerials").countDocuments()).toBe(won);
        expect(await world.db.collection("warrantyBatches").countDocuments()).toBe(1);
    });

    it("numbers units itself, continuing after the last, with no number given twice", async () => {
        const { product } = await setUp();
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-PS-00041"] }));
        const make = { ...entry(product.id, { source: "generated", prefix: "zi-ps-", digits: 5, quantity: 10 }) };
        expect((await api("batches", "POST", "/batches", { ...make, preview: true })).body.preview).toMatchObject({ first: "ZI-PS-00042", count: 10 });
        const runs = await Promise.all([1, 2, 3].map(() => api("batches", "POST", "/batches", make)));
        expect(runs.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(runs.map((r) => r.body.batch.firstSerial).sort()).toEqual(["ZI-PS-00042", "ZI-PS-00052", "ZI-PS-00062"]);
        const listed = await api("batch", "GET", "/batches/x", undefined, runs[0].body.batch.id);
        expect(listed.body.serials).toHaveLength(10);
        expect(listed.body.serials[0]).toBe(runs[0].body.batch.firstSerial);
        expect((await api("batches", "POST", "/batches", { ...make, digits: 3, quantity: 1000 })).status).toBe(400);
        expect((await api("batches", "POST", "/batches", { ...make, prefix: "ZI1" })).status).toBe(400);
    });

    it("answers the public with the product and the dates only", async () => {
        const { brand, product } = await setUp({ startRule: "sale", extraMonths: 3 });
        const made = dayString(istDay())!;
        await api("batches", "POST", "/batches", entry(product.id, { source: "file", manufacturedOn: made, reference: "SECRET-BATCH", serials: [{ serial: "ZI-PS-1", saleDate: made }, { serial: "ZI-PS-2" }] }));
        expect((await call(R.publicBrands, "GET", "/api/public/warranty/brands")).body.brands).toEqual([
            { slug: "zoel-india", name: "Zoel India", logoUrl: null, website: null, supportPhone: "+91 98765 43210", supportEmail: null },
        ]);
        const sold = await lookup(brand.slug, " zi-ps-1 ");
        expect(sold.status).toBe(200);
        expect(sold.body).toMatchObject({ serial: "ZI-PS-1", product: { name: "Power Supply", modelNo: "ZI-PS-10" }, warranty: { status: "active", basis: "sale", startsOn: made, extraThrough: null } });
        expect(JSON.stringify(sold.body)).not.toMatch(/SECRET-BATCH|firmId|batch|QA Firm|createdBy/);
        expect((await lookup(brand.slug, "ZI PS 2")).body.warranty).toMatchObject({ basis: "manufacture", status: "active" }); // other dashes
        const unknown = await lookup(brand.slug, "ZI-PS-3");
        expect([unknown.status, unknown.body.code]).toEqual([404, "SERIAL_NOT_FOUND"]);
        await lookup(brand.slug, "zi-ps-3");
        expect((await api("misses", "GET", `/misses?brandId=${brand.id}`)).body.misses).toMatchObject([{ serial: "ZI-PS-3", count: 2 }]);
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-PS-3"] }));
        expect((await api("misses", "GET", `/misses?brandId=${brand.id}`)).body.misses).toEqual([]);
        expect((await lookup(brand.slug, "")).status).toBe(400);
        expect((await lookup("nobody", "ZI-PS-1")).body.code).toBe("BRAND_NOT_FOUND");
    });

    it("stops answering when the brand is hidden or the firm's module is off", async () => {
        const { brand, product } = await setUp();
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-001"] }));
        await api("brand", "PATCH", "/brands/x", { listed: false }, brand.id);
        expect((await lookup(brand.slug, "ZI-001")).status).toBe(404);
        await api("brand", "PATCH", "/brands/x", { listed: true }, brand.id);
        expect((await lookup(brand.slug, "ZI-001")).status).toBe(200);
        await switchOn(world.firmId, false);
        expect((await lookup(brand.slug, "ZI-001")).status).toBe(404);
        expect((await call(R.publicBrands, "GET", "/api/public/warranty/brands")).body.brands).toEqual([]);
    });

    it("limits how many serials one address can check", async () => {
        const { brand } = await setUp();
        const hit = () => call(R.lookup, "GET", `/api/public/warranty/lookup?brand=${brand.slug}&serial=ZI-001`, { headers: { "x-real-ip": "10.9.9.9" } });
        for (let i = 0; i < 60; i++) await hit();
        expect((await hit()).status).toBe(429);
    });

    it("everyone signed in can check any firm's brand from their dashboard, whatever their own firm has", async () => {
        const { brand, product } = await setUp();
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-001"], reference: "SECRET-BATCH" }));
        const check = (who?: Person, serial = "ZI-001") =>
            call(R.dashboardLookup, "GET", `/api/warranty/lookup?${new URLSearchParams({ brand: brand.slug, serial })}`, { token: who?.token });
        const other = world.otherFirm;
        expect((await getEntitlements(String(other.firmId))).modules["brand-warranty"]).toBe(false);
        const people = [other.admin, world.engineer, employee];
        for (const role of ["employee", "engineer", "branchManager"]) people.push(await mkUser(world.db, role, other.firmId, { permissions: [] }));
        for (const role of ["service-center", "customer", "masterAdmin"]) people.push(await mkUser(world.db, role, null));
        for (const mode of ["shadow", "on"]) {
            process.env.ENTITLEMENTS_ENFORCEMENT = mode;
            for (const who of people) {
                const answer = await check(who);
                expect(answer.status).toBe(200);
                expect(answer.body).toMatchObject({ brand: { name: "Zoel India" }, product: { name: "Power Supply" }, warranty: { status: "active" } });
                expect(JSON.stringify(answer.body)).not.toMatch(/SECRET-BATCH|firmId|batch|QA Firm|createdBy/);
            }
        }
        expect((await check()).status).toBe(401);
        const unknown = await check(other.admin, "ZI-404");
        expect([unknown.status, unknown.body.code]).toEqual([404, "SERIAL_NOT_FOUND"]);
        expect((await api("misses", "GET", `/misses?brandId=${brand.id}`)).body.misses).toMatchObject([{ serial: "ZI-404", count: 1 }]);
    });

    it("limits checks from a dashboard per person, not per office", async () => {
        const { brand } = await setUp();
        const check = (who: Person) => call(R.dashboardLookup, "GET", `/api/warranty/lookup?brand=${brand.slug}&serial=ZI-001`, { token: who.token, headers: { "x-real-ip": "10.8.8.8" } });
        for (let i = 0; i < 300; i += 25) await Promise.all(Array.from({ length: 25 }, () => check(world.admin)));
        expect((await check(world.admin)).status).toBe(429);
        expect((await check(employee)).status).toBe(404);
    });

    it("has the button in every dashboard", () => {
        const dir = "components/dashboards";
        const without = readdirSync(dir).filter((file) => !readFileSync(`${dir}/${file}`, "utf8").includes("<WarrantyCheckButton"));
        // The owner sees the firm admin's dashboard; the other only loads the master admin's.
        expect(without.sort()).toEqual(["master-admin-lazy.tsx", "owner-dashboard.tsx"]);
    });

    it("keeps what was promised when the product or the brand changes later", async () => {
        const { brand, product } = await setUp();
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["OLD-1"] }));
        await api("product", "PATCH", "/products/x", { warrantyMonths: 24 }, product.id);
        await api("brand", "PATCH", "/brands/x", { startRule: "manufacture" }, brand.id);
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["NEW-1"] }));
        expect((await lookup(brand.slug, "OLD-1")).body.warranty).toMatchObject({ coveredThrough: "2027-01-10", extraThrough: "2027-04-10" });
        expect((await lookup(brand.slug, "NEW-1")).body.warranty).toMatchObject({ coveredThrough: "2028-01-10", extraThrough: null });
    });

    it("sale date, blocking with a reason, and the record of who changed what", async () => {
        const { brand, product } = await setUp();
        await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-001"] }));
        const row = (await api("serials", "GET", `/serials?brandId=${brand.id}`)).body.items[0];
        expect((await api("serial", "PATCH", "/serials/x", { saleDate: "2026-01-09" }, row.id)).status).toBe(400);
        expect((await api("serial", "PATCH", "/serials/x", { saleDate: "2026-02-20" }, row.id, world.employee)).body.serial).toMatchObject({ saleDate: "2026-02-20", warranty: { basis: "sale", coveredThrough: "2027-02-20" } });
        expect((await api("serial", "PATCH", "/serials/x", { blocked: true }, row.id)).status).toBe(400);
        await api("serial", "PATCH", "/serials/x", { blocked: true, note: "Stolen in transit" }, row.id);
        const shown = await lookup(brand.slug, "ZI-001");
        expect(shown.body.warranty).toMatchObject({ status: "blocked", coveredThrough: null, startsOn: null });
        expect(JSON.stringify(shown.body)).not.toContain("Stolen");
        const stored: any = await world.db.collection("warrantySerials").findOne({ serialKey: "ZI-001" });
        expect(stored.changes.map((c: any) => [c.what, c.from, c.to, String(c.byUserId)])).toEqual([
            ["saleDate", null, "2026-02-20", String(world.employee.id)], ["status", "active", "blocked", String(world.admin.id)],
        ]);
    });

    it("removes an entry made by mistake, but not one with a sold unit, nor a product in use", async () => {
        const { brand, product } = await setUp();
        const batch = (await api("batches", "POST", "/batches", entry(product.id, { serials: ["ZI-001", "ZI-002"] }))).body.batch;
        expect((await api("product", "DELETE", "/products/x", undefined, product.id)).status).toBe(409);
        expect((await api("batch", "DELETE", "/batches/x", undefined, batch.id, world.employee)).status).toBe(403);
        const row = (await api("serials", "GET", `/serials?brandId=${brand.id}`)).body.items[0];
        await api("serial", "PATCH", "/serials/x", { saleDate: "2026-02-20" }, row.id);
        expect((await api("batch", "DELETE", "/batches/x", undefined, batch.id)).status).toBe(409);
        await api("serial", "PATCH", "/serials/x", { saleDate: null }, row.id);
        expect((await api("batch", "DELETE", "/batches/x", undefined, batch.id)).body).toEqual({ removed: 2 });
        expect((await api("product", "DELETE", "/products/x", undefined, product.id)).status).toBe(200);
    });

    it("takes a picture as the logo and nothing else", async () => {
        const { brand } = await setUp();
        const send = async (bytes: number[], type: string) => {
            const form = new FormData();
            form.append("file", new File([new Uint8Array(bytes)], "logo.png", { type }));
            const request = new NextRequest(`http://localhost${BASE}/brands/${brand.id}/logo`, { method: "POST", headers: { cookie: `token=${world.admin.token}`, "x-real-ip": "10.1.2.3" }, body: form });
            return (logoRoute as any).POST(request, { params: Promise.resolve({ id: brand.id }) }) as Promise<Response>;
        };
        expect((await send([0x3c, 0x73, 0x76, 0x67], "image/png")).status).toBe(400);
        const ok = await send([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a], "image/png");
        expect([ok.status, (await ok.json()).brand.logoUrl]).toEqual([200, "https://files.test/up.jpg"]);
    });
});
