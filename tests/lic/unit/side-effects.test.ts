// Needs the local throwaway MongoDB replica set and a database whose name ends in _test.
import { ObjectId, type Db } from "mongodb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectToDatabase } from "@/lib/mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { FeatureDisabledError } from "@/lib/entitlements/errors";
import { canSendFirmWhatsApp, hiddenNotificationKinds, moduleAllowsSideEffect, requireModuleForAction } from "@/lib/entitlements/firm-checks";
import { errorResponse } from "@/lib/security/http";
import { countUnread, listNotifications, notifyUsers } from "@/lib/services/notification.service";
import { getAnchorMode } from "@/lib/services/serialAnchor.service";
import type { ModuleKey } from "@/lib/modules/registry";

let db: Db;
let firmId: string;

beforeAll(async () => {
    ({ db } = await connectToDatabase());
    if (!db.databaseName.endsWith("_test")) throw new Error("Refusing to run: the test database name must end in _test.");
});

async function setFirm(off: ModuleKey[], extra: Record<string, unknown> = {}) {
    await db.collection("firms").updateOne(
        { _id: new ObjectId(firmId) },
        {
            $set: {
                entitlements: {
                    modules: Object.fromEntries(off.map((key) => [key, false])),
                    limits: {},
                    lifecycle: { graceDays: 5, readOnlyDays: 30 },
                    overrides: { modules: off, limits: [], lifecycle: false },
                    version: 2,
                    updatedAt: new Date(),
                },
                ...extra,
            },
        },
    );
    invalidateAll();
}

const user = new ObjectId();
const viewer = (role = "firmAdmin") => ({ id: user.toString(), role: role as never, firmId });
const notify = (kind: "rma" | "onsite" | "challan" | "directStockBill" | "system", module?: ModuleKey) =>
    notifyUsers({ recipients: [user], firmId, kind, title: kind, ...(module ? { module } : {}) });
const stored = async () => (await db.collection("notifications").find({}).toArray()).map((n) => n.kind).sort();

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    for (const name of ["firms", "notifications"]) await db.collection(name).deleteMany({});
    firmId = new ObjectId().toString();
    await db.collection("firms").insertOne({ _id: new ObjectId(firmId), name: "Acme", subscriptionTier: "advanced", enableWhatsApp: true } as never);
    invalidateAll();
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    vi.restoreAllMocks();
});

describe("in-app notifications", () => {
    it("with Legacy every kind is produced", async () => {
        for (const kind of ["rma", "onsite", "challan", "directStockBill", "system"] as const) await notify(kind);
        expect(await stored()).toEqual(["challan", "directStockBill", "onsite", "rma", "system"]);
    });

    it("an event of an off module is not produced; other modules and platform events still are", async () => {
        await setFirm(["on-site", "stock", "transport-challans", "service-requests", "branches"]);
        for (const kind of ["rma", "onsite", "challan", "directStockBill"] as const) expect(await notify(kind)).toBe(0);
        expect(await notify("system")).toBe(1);
        expect(await notify("system", "branches")).toBe(0);
        expect(await stored()).toEqual(["system"]);
    });

    it("shadow produces them anyway and only logs", async () => {
        await setFirm(["service-requests"]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        expect(await notify("rma")).toBe(1);
        expect(warn).toHaveBeenCalledWith(`[entitlements] would-skip module=service-requests firm=${firmId} what=notify:rma`);
    });

    it("GET /api/notifications hides alerts of off modules and keeps the data", async () => {
        await notify("rma");
        await notify("onsite");
        await notify("system");
        await setFirm(["service-requests", "customer-portal", "public-tracking", "service-centers", "transport-challans", "reports", "deleted-logs", "serial-anchors"]);
        expect(await hiddenNotificationKinds(firmId)).toEqual(["rma", "challan"]);
        const list = await listNotifications(viewer());
        expect(list.notifications.map((n) => n.kind).sort()).toEqual(["onsite", "system"]);
        expect(await countUnread(viewer())).toBe(2);
        expect(await db.collection("notifications").find({}).toArray()).toHaveLength(3);
        await setFirm([]);
        expect((await listNotifications(viewer())).notifications).toHaveLength(3);
    });

    it("customers and other roles without a firm are not filtered", async () => {
        await notify("rma");
        await setFirm(["service-requests"]);
        expect((await listNotifications({ id: user.toString(), role: "customer", firmId: null })).notifications).toHaveLength(1);
    });
});

describe("WhatsApp (canSendFirmWhatsApp)", () => {
    it("Legacy firm with WhatsApp enabled sends from every source module", async () => {
        expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(true);
        expect(await canSendFirmWhatsApp(firmId, "on-site", true)).toBe(true);
        expect(await canSendFirmWhatsApp(firmId, "stock", true)).toBe(true);
    });

    it("Legacy firm without WhatsApp does not send", async () => {
        await db.collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { enableWhatsApp: false } });
        invalidateAll();
        expect(await canSendFirmWhatsApp(firmId, "service-requests", false)).toBe(false);
        expect(await canSendFirmWhatsApp(firmId, "service-requests", undefined)).toBe(false);
    });

    it("needs M18 and the source module on", async () => {
        await setFirm(["whatsapp-notifications"]);
        expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(false);
        await setFirm(["stock", "transport-challans", "branches"]);
        expect(await canSendFirmWhatsApp(firmId, "stock", true)).toBe(false);
        expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(true);
    });

    it("needs access active or grace: read-only and blocked do not send", async () => {
        const day = 24 * 3600 * 1000;
        for (const [daysAgo, expected] of [[-3, true], [2, true], [10, false], [60, false]] as const) {
            await setFirm([], { subscriptionExpiryDate: new Date(Date.now() - daysAgo * day) });
            expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(expected);
        }
    });

    it("shadow and off keep the old enableWhatsApp rule", async () => {
        await setFirm(["whatsapp-notifications"]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(true);
        expect(warn.mock.calls[0][0]).toContain("would-skip module=whatsapp-notifications");
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        expect(await canSendFirmWhatsApp(firmId, "service-requests", true)).toBe(true);
        expect(await canSendFirmWhatsApp(firmId, "service-requests", false)).toBe(false);
    });

    it("an unknown firm falls back to the flag", async () => {
        expect(await canSendFirmWhatsApp(new ObjectId().toString(), "service-requests", true)).toBe(true);
    });
});

describe("sub-actions into another module", () => {
    it("refuses with FEATURE_DISABLED naming the target, as the P2.3.8 body", async () => {
        await setFirm(["stock", "transport-challans", "branches"]);
        const error = await requireModuleForAction(firmId, "stock", "rma-replacement-stock").catch((e) => e);
        expect(error).toBeInstanceOf(FeatureDisabledError);
        expect(error.toBody()).toMatchObject({ code: "FEATURE_DISABLED", module: "stock" });
        const response = errorResponse(error);
        expect(response.status).toBe(403);
        expect((await response.json()).module).toBe("stock");
        await expect(requireModuleForAction(firmId, "products", "x")).resolves.toBeUndefined();
    });

    it("shadow only logs, off does nothing", async () => {
        await setFirm(["stock", "transport-challans", "branches"]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        await expect(requireModuleForAction(firmId, "stock", "rma-replacement-stock")).resolves.toBeUndefined();
        expect(warn.mock.calls[0][0]).toContain(`would-deny code=FEATURE_DISABLED firm=${firmId} route=action:rma-replacement-stock`);
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        await expect(requireModuleForAction(firmId, "stock", "x")).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
    });
});

describe("automatic side effects", () => {
    it("moduleAllowsSideEffect is false for an off module only in mode on", async () => {
        await setFirm(["customer-portal"]);
        expect(await moduleAllowsSideEffect(firmId, "customer-portal", "x")).toBe(false);
        expect(await moduleAllowsSideEffect(firmId, "contacts", "x")).toBe(true);
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(await moduleAllowsSideEffect(firmId, "customer-portal", "x")).toBe(true);
    });

    it("getAnchorMode returns off when Serial Purchase-Date Tracking is off, whatever the firm setting", async () => {
        await db.collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { serialAnchorMode: "on" } });
        invalidateAll();
        expect(await getAnchorMode(firmId)).toBe("on");
        await setFirm(["serial-anchors"]);
        expect(await getAnchorMode(firmId)).toBe("off");
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(await getAnchorMode(firmId)).toBe("on");
    });
});
