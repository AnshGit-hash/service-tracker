// Customer pre-RMA create in single-firm: `firmId` is optional and, when sent, must be the install's firm (docs/API.md).
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getDb, resetAll } from "../../ws/helpers";
import { call, mkUser, type RouteModule } from "../e2e/harness";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const products = [{ name: "Split AC", serialNumber: "SN-1" }];
let route: RouteModule;
let restore: ReturnType<typeof setSetupCompleteCheck>;

beforeEach(async () => {
    await resetAll();
    invalidateAll();
    restore = setSetupCompleteCheck(async () => true);
    route ??= (await import("@/app/api/customer/pre-service-requests/route")) as unknown as RouteModule;
});
afterEach(() => {
    setSetupCompleteCheck(restore);
    releaseTestLicense();
    delete process.env.SMARTCARE_EDITION;
});

const singleFirm = () => {
    process.env.SMARTCARE_EDITION = "single-firm";
    useTestLicense(); // eslint-disable-line react-hooks/rules-of-hooks -- test helper, not a React hook
};
const post = (token: string, body: Record<string, unknown>) => call(route, "POST", "/api/customer/pre-service-requests", { token, body });

describe("single-firm pre-RMA create", () => {
    it("uses the install's firm when firmId is absent, accepts the install's own id, and refuses another firm with 400", async () => {
        singleFirm();
        const db = await getDb();
        const firm = (await db.collection("firms").insertOne({ name: "Acme", type: "distributor" })).insertedId;
        const other = (await db.collection("firms").insertOne({ name: "Ghost", type: "distributor" })).insertedId;
        expect(other.equals(firm)).toBe(false);
        const customer = await mkUser(db, "customer", null);

        const absent = await post(customer.token, { servicedProducts: products });
        expect(absent.status).toBe(200);
        expect(absent.body.preRmaCode).toBeTruthy();
        const same = await post(customer.token, { firmId: String(firm), servicedProducts: products });
        expect(same.status).toBe(200);
        const stored = await db.collection("preServiceRequests").find({}).toArray();
        expect(stored.map((s) => String(s.firmId))).toEqual([String(firm), String(firm)]);

        const wrong = await post(customer.token, { firmId: String(other), servicedProducts: products });
        expect(wrong.status).toBe(400);
        const garbage = await post(customer.token, { firmId: new ObjectId().toString(), servicedProducts: products });
        expect(garbage.status).toBe(400);
        expect(await db.collection("preServiceRequests").countDocuments()).toBe(2);
    });

    it("still validates servicedProducts", async () => {
        singleFirm();
        const db = await getDb();
        await db.collection("firms").insertOne({ name: "Acme", type: "distributor" });
        const customer = await mkUser(db, "customer", null);
        expect((await post(customer.token, {})).status).toBe(400);
    });
});

describe("SaaS is unchanged", () => {
    it("firmId stays required", async () => {
        delete process.env.SMARTCARE_EDITION;
        const db = await getDb();
        const customer = await mkUser(db, "customer", null);
        const r = await post(customer.token, { servicedProducts: products });
        expect(r.status).toBe(400);
        expect(r.body.error).toMatch(/firmId/);
    });
});
