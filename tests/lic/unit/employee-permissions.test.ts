// Needs the local throwaway MongoDB replica set and a database whose name ends in _test.
import { ObjectId, type Db } from "mongodb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectToDatabase } from "@/lib/mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { ModuleNotEnabledError } from "@/lib/entitlements/errors";
import { createEmployee, updateEmployeeDetails } from "@/lib/services/employee.service";
import { effectivePermissionKeys } from "@/lib/modules/access";
import { ALL_EMPLOYEE_PERMISSION_KEYS, hasModuleAccess } from "@/lib/permissions";
import type { ModuleKey } from "@/lib/modules/registry";

let db: Db;
let firmId: string;

beforeAll(async () => {
    ({ db } = await connectToDatabase());
    if (!db.databaseName.endsWith("_test")) throw new Error("Refusing to run: the test database name must end in _test.");
});

async function setModules(off: ModuleKey[]) {
    const modules = Object.fromEntries(off.map((key) => [key, false]));
    await db.collection("firms").updateOne(
        { _id: new ObjectId(firmId) },
        { $set: { entitlements: { modules, limits: { employees: null }, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: off, limits: [], lifecycle: false }, version: 2, updatedAt: new Date() } } },
    );
    invalidateAll();
}
const stored = async (id: string) => (await db.collection("users").findOne({ _id: new ObjectId(id) }))?.permissions as string[] | undefined;
const insertEmployee = async (permissions?: string[]) => {
    const _id = new ObjectId();
    await db.collection("users").insertOne({ _id, firmId: new ObjectId(firmId), role: "employee", status: "active", name: "E", email: `${_id}@x.test`, ...(permissions ? { permissions } : {}) } as never);
    return _id.toString();
};
const edit = (id: string, permissions?: string[]) => updateEmployeeDetails(id, firmId, { name: "E2", email: `${id}@x.test`, ...(permissions ? { permissions } : {}) } as never);

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    await db.collection("users").deleteMany({});
    await db.collection("firms").deleteMany({});
    firmId = new ObjectId().toString();
    await db.collection("firms").insertOne({ _id: new ObjectId(firmId), name: "Acme", subscriptionTier: "advanced" } as never);
    invalidateAll();
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    vi.restoreAllMocks();
});

describe("granting permissions", () => {
    it("create with a key of an off module = 400 MODULE_NOT_ENABLED listing the keys", async () => {
        await setModules(["tally-billing", "stock"]);
        const error = await createEmployee({ name: "E", email: "n@x.test", password: "secret12", permissions: ["contacts", "tally-billing", "stock"] }, firmId).catch((e) => e);
        expect(error).toBeInstanceOf(ModuleNotEnabledError);
        expect(error.status).toBe(400);
        expect(error.toBody()).toEqual({ error: "Permission for a module that is not enabled cannot be granted.", code: "MODULE_NOT_ENABLED", keys: ["tally-billing", "stock"] });
        expect(await db.collection("users").find({ email: "n@x.test" }).toArray()).toHaveLength(0);
    });

    it("create with keys of on modules, and create without any list (legacy full access), still work", async () => {
        await setModules(["tally-billing"]);
        const withList = await createEmployee({ name: "E", email: "a@x.test", password: "secret12", permissions: ["contacts"] }, firmId);
        expect(withList.permissions).toEqual(["contacts"]);
        const legacy = await createEmployee({ name: "E", email: "b@x.test", password: "secret12" }, firmId);
        expect("permissions" in legacy).toBe(false);
    });

    it("update with a key of an off module = 400 and nothing changes", async () => {
        await setModules(["tally-billing"]);
        const id = await insertEmployee(["contacts"]);
        await expect(edit(id, ["contacts", "tally-billing"])).rejects.toBeInstanceOf(ModuleNotEnabledError);
        expect(await stored(id)).toEqual(["contacts"]);
    });

    it("shadow only logs the would-deny line and drops the key", async () => {
        await setModules(["tally-billing"]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        const id = await insertEmployee(["contacts"]);
        await edit(id, ["contacts", "tally-billing"]);
        expect(warn.mock.calls[0][0]).toContain("would-deny code=MODULE_NOT_ENABLED");
        expect(await stored(id)).toEqual(["contacts"]);
    });
});

describe("updating keeps the keys of off modules", () => {
    it("stores (requested ∩ on) ∪ (previous ∩ off)", async () => {
        await setModules(["tally-billing"]);
        const id = await insertEmployee(["tally-billing", "contacts", "stock"]);
        await edit(id, ["products"]);
        expect((await stored(id))!.sort()).toEqual(["products", "tally-billing"]);
    });

    it("a legacy employee (no list) keeps every off-module key when only visible keys are sent", async () => {
        await setModules(["tally-billing", "stock"]);
        const id = await insertEmployee();
        await edit(id, ["contacts", "products"]);
        expect((await stored(id))!.sort()).toEqual(["brand-warranty", "contacts", "products", "stock", "tally-billing", "transport-challans"]); // brand-warranty was never switched on; transport-challans is off too: it requires stock
    });

    it("a legacy employee stays legacy when the request covers every key that is on", async () => {
        await setModules(["tally-billing"]);
        const id = await insertEmployee();
        await edit(id, effectivePermissionKeys(undefined, (await import("@/lib/entitlements/firm-checks").then((m) => m.firmModuleFlags(firmId)))));
        expect(await stored(id)).toBeUndefined();
        await edit(id);
        expect(await stored(id)).toBeUndefined();
    });

    it("switching a module off and on restores the previous effective permissions", async () => {
        const id = await insertEmployee(["contacts", "tally-billing"]);
        expect(effectivePermissionKeys(await stored(id), { "tally-billing": true, contacts: true })).toEqual(["contacts", "tally-billing"]);
        await setModules(["tally-billing"]);
        await edit(id, ["contacts", "products"]); // edited while tally-billing is hidden
        await setModules([]);
        expect((await stored(id))!.sort()).toEqual(["contacts", "products", "tally-billing"]);
        expect(effectivePermissionKeys(await stored(id), { "tally-billing": true, contacts: true, products: true }).sort()).toEqual(["contacts", "products", "tally-billing"]);
    });

    it("with the checks off every key is treated as enabled", async () => {
        await setModules(["tally-billing"]);
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        const id = await insertEmployee(["contacts"]);
        await edit(id, ["contacts", "tally-billing"]);
        expect((await stored(id))!.sort()).toEqual(["contacts", "tally-billing"]);
    });
});

describe("hasModuleAccess", () => {
    it("keeps its behaviour", () => {
        expect(hasModuleAccess(undefined, "stock")).toBe(true);
        expect(hasModuleAccess([], "stock")).toBe(false);
        expect(hasModuleAccess(["stock"], "stock")).toBe(true);
        expect(ALL_EMPLOYEE_PERMISSION_KEYS).toHaveLength(10);
    });
});
