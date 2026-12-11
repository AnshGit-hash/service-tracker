import { readFileSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcrypt";
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { pdfFooterText } from "@/lib/branding";
import { invalidateAll } from "@/lib/entitlements/cache";
import { matchRoute } from "@/lib/modules/routes";
import type { DecodedToken } from "@/lib/models/user.model";
import { deleteOwnAccount } from "@/lib/services/accountDeletion.service";
import { listInquiries, setInquiryStatus } from "@/lib/services/inquiry.service";
import { notifyInquiryReceived } from "@/lib/services/notification-events";
import { listPublicFirms } from "@/lib/services/public.service";
import { handleRegistration } from "@/lib/services/register.service";
import { createServiceCenterAccount } from "@/lib/services/serviceCenterAccount.service";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as inquiryRoute } from "@/app/api/public/inquiries/route";
import { getDb, resetAll } from "../../ws/helpers";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const PW = "some-password-1";
let hash: string;
const singleFirm = () => {
    process.env.SMARTCARE_EDITION = "single-firm";
    useTestLicense();
};

async function seedFirm(extra: Record<string, unknown> = {}) {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name: `Firm ${new ObjectId()}`, type: "distributor", address: "Road 1", ...extra })).insertedId;
}
async function seedUser(firmId: ObjectId | null, role: string, extra: Record<string, unknown> = {}) {
    const db = await getDb();
    const { insertedId } = await db.collection("users").insertOne({
        name: `${role} ${new ObjectId()}`, email: `${new ObjectId()}@t.test`, phone: `9${Math.floor(Math.random() * 1e9)}`.padEnd(10, "0"),
        password: hash, role, status: "active", firmId, ...extra,
    });
    return (await db.collection("users").findOne({ _id: insertedId }))!;
}
const tokenOf = (user: Record<string, any>): DecodedToken =>
    ({ id: String(user._id), role: user.role, firmId: user.firmId ? String(user.firmId) : null, email: "", phone: "", name: "", firmName: null, iat: 0, exp: 0 }) as DecodedToken;
const post = (handler: (r: NextRequest) => Promise<Response>, body: unknown, headers: Record<string, string> = {}) =>
    handler(new NextRequest("http://localhost/api/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}`, ...headers } }));
async function notifiedUsers(): Promise<string[]> {
    const db = await getDb();
    return (await db.collection("notifications").find({ kind: "inquiry" }).toArray()).map((n) => String(n.recipientUserId)).sort();
}

beforeEach(async () => {
    hash ??= await bcrypt.hash(PW, 4);
    await resetAll();
    invalidateAll();
    setupRestore = setSetupCompleteCheck(async () => true); // the real check would say "not set up" on an empty database
});
let setupRestore: ReturnType<typeof setSetupCompleteCheck>;
afterEach(() => {
    setSetupCompleteCheck(setupRestore);
    setupRestore = undefined;
    releaseTestLicense();
    delete process.env.SMARTCARE_EDITION;
});

describe("P2.9.2: no firm or service-center sign-up in single-firm", () => {
    const firmBody = { role: "firmAdmin", password: PW, adminName: "A", adminEmail: "a@t.test", adminPhone: "9876543210", firmName: "F", firmEmail: "f@t.test", firmPhone: "9876543211" };

    it.each(["firmAdmin", "service-center"])("%s sign-up answers 404 EDITION_NOT_AVAILABLE and creates nothing", async (role) => {
        singleFirm();
        const response = await post(registerRoute, { ...firmBody, role });
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: "EDITION_NOT_AVAILABLE" });
        await expect(handleRegistration({ ...firmBody, role }, { privileged: true })).rejects.toMatchObject({ status: 404 });
        const db = await getDb();
        expect([await db.collection("users").countDocuments(), await db.collection("firms").countDocuments()]).toEqual([0, 0]);
    });

    it("SaaS: a firm sign-up is still received as pending", async () => {
        const response = await post(registerRoute, firmBody);
        expect(response.status).toBe(201);
        const db = await getDb();
        expect((await db.collection("users").findOne({ email: "a@t.test" }))?.status).toBe("pending");
    });
});

describe("P2.9.2: the implicit firm in public lists", () => {
    it("single-firm returns the one firm, whatever its subscription fields", async () => {
        singleFirm();
        const firm = await seedFirm();
        await seedFirm({ type: "service-center", name: "A service center" });
        expect(await listPublicFirms()).toEqual([{ _id: firm, name: expect.stringContaining("Firm"), address: "Road 1" }]);
    });

    it("single-firm with no firm yet: an empty list", async () => {
        singleFirm();
        expect(await listPublicFirms()).toEqual([]);
    });

    it("SaaS keeps filtering by subscriptionStatus: active", async () => {
        await seedFirm();
        const active = await seedFirm({ subscriptionStatus: "active" });
        expect((await listPublicFirms()).map((firm) => String(firm._id))).toEqual([String(active)]);
    });
});

describe("P2.9.2: service-center accounts are created by the owner or a firm admin", () => {
    async function setup() {
        const firm = await seedFirm();
        const db = await getDb();
        const contact = (await db.collection("service_contacts").insertOne({ firmId: firm, name: "Partner", phone: "9811111111", address: "x", createdAt: new Date() })).insertedId;
        return { firm, contact, owner: tokenOf(await seedUser(firm, "owner")), admin: tokenOf(await seedUser(firm, "firmAdmin")) };
    }
    const body = (contact: ObjectId, extra: Record<string, unknown> = {}) => ({ serviceContactId: String(contact), name: "Partner", phone: "+91 98111 11111", password: "partner-pass-1", ...extra });

    it("creates a service-center login for an address-book partner (owner and firm admin), joined by phone", async () => {
        const { contact, owner, admin } = await setup();
        const { userId } = await createServiceCenterAccount(owner, body(contact));
        const db = await getDb();
        expect(await db.collection("users").findOne({ _id: new ObjectId(userId) })).toMatchObject({ role: "service-center", status: "active", firmId: null, phone: "+91 98111 11111" });
        await expect(createServiceCenterAccount(admin, body(contact))).rejects.toMatchObject({ status: 409 });
    });

    it("refuses another firm's contact, a different phone, a short password", async () => {
        const { contact, owner } = await setup();
        const foreignContact = (await (await getDb()).collection("service_contacts").insertOne({ firmId: await seedFirm(), name: "X", phone: "9822222222", address: "x", createdAt: new Date() })).insertedId;
        await expect(createServiceCenterAccount(owner, body(foreignContact, { phone: "9822222222" }))).rejects.toMatchObject({ status: 404 });
        await expect(createServiceCenterAccount(owner, body(contact, { phone: "9899999999" }))).rejects.toMatchObject({ status: 400 });
        await expect(createServiceCenterAccount(owner, body(contact, { password: "short" }))).rejects.toMatchObject({ status: 400 });
    });

    it("the routes exist in single-firm only, behind the service-centers module", () => {
        const rule = matchRoute("/api/firm-admin/service-center-accounts", "POST");
        expect(rule).toMatchObject({ editions: ["single-firm"], module: "service-centers" });
        expect(matchRoute("/api/firm-admin/inquiries", "GET")).toMatchObject({ editions: ["single-firm"], module: "public-tracking" });
        expect(matchRoute("/api/firm-admin/inquiries/abc", "PUT")).toMatchObject({ editions: ["single-firm"] });
    });
});

describe("P2.9.2: inquiries and account-deletion requests reach the owner and admins", () => {
    it("single-firm: an inquiry notifies the owner and every active firm admin, nobody else", async () => {
        singleFirm();
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = await seedUser(firm, "firmAdmin");
        await seedUser(firm, "firmAdmin", { status: "inactive" });
        await seedUser(firm, "employee");
        await seedUser(null, "masterAdmin");
        await notifyInquiryReceived({ _id: new ObjectId(), name: "Visitor", type: "general_inquiry" });
        expect(await notifiedUsers()).toEqual([String(owner._id), String(admin._id)].sort());
    });

    it("SaaS: still the master admins only", async () => {
        const firm = await seedFirm();
        const master = await seedUser(null, "masterAdmin");
        await seedUser(firm, "firmAdmin");
        await notifyInquiryReceived({ _id: new ObjectId(), name: "Visitor", type: "general_inquiry" });
        expect(await notifiedUsers()).toEqual([String(master._id)]);
    });

    it("a firm admin's deletion request becomes an inquiry the owner and admins are told about; the owner cannot delete itself", async () => {
        singleFirm();
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = await seedUser(firm, "firmAdmin");
        expect(await deleteOwnAccount(String(admin._id), PW)).toEqual({ status: "requested" });
        const db = await getDb();
        expect(await db.collection("inquiries").countDocuments({ deletionRequestUserId: admin._id })).toBe(1);
        expect(await notifiedUsers()).toEqual([String(owner._id), String(admin._id)].sort());
        await expect(deleteOwnAccount(String(owner._id), PW)).rejects.toMatchObject({ statusCode: 403 });
    });

    it("the firm's inbox lists inquiries and changes their status", async () => {
        const db = await getDb();
        const { insertedId } = await db.collection("inquiries").insertOne({ name: "V", email: "v@t.test", phone: "1", type: "general_inquiry", status: "pending", createdAt: new Date(), updatedAt: new Date() });
        expect((await listInquiries()).map((inquiry) => String(inquiry._id))).toEqual([String(insertedId)]);
        await setInquiryStatus(String(insertedId), "resolved");
        expect((await db.collection("inquiries").findOne({ _id: insertedId }))?.status).toBe("resolved");
        await expect(setInquiryStatus(String(insertedId), "bogus")).rejects.toMatchObject({ status: 400 });
        await expect(setInquiryStatus(String(new ObjectId()), "resolved")).rejects.toMatchObject({ status: 404 });
    });

    it("public inquiry in single-firm: allowed for a general question, 404 for a firm registration request, and it notifies the owner", async () => {
        singleFirm();
        useTestLicense(); // the public routes are gated by setup and license too (review L11)
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const inquiry = { name: "V", email: "v@t.test", phone: "9876543210", type: "general_inquiry", message: "hi" };
        expect((await post(inquiryRoute, inquiry)).status).toBe(201);
        expect(await notifiedUsers()).toEqual([String(owner._id)]);
        const registration = await post(inquiryRoute, { ...inquiry, type: "registration_request" });
        expect(registration.status).toBe(404);
        expect(await registration.json()).toMatchObject({ code: "EDITION_NOT_AVAILABLE" });
    });
});

describe("P2.9.2: Powered-by footer on PDFs", () => {
    it("is omitted only when whiteLabel is set in single-firm", () => {
        singleFirm();
        expect(pdfFooterText(false)).toBe("Powered by Smart Care");
        expect(pdfFooterText(true)).toBeNull();
    });

    it("SaaS always prints it", () => {
        expect(pdfFooterText(false)).toBe("Powered by Smart Care");
        expect(pdfFooterText(true)).toBe("Powered by Smart Care");
    });

    it("pdf-utils draws it only through the helper (no hard-coded line left)", () => {
        const source = readFileSync(join(process.cwd(), "lib/pdf-utils.ts"), "utf8");
        expect(source).not.toMatch(/doc\.text\("Powered by/);
        expect(source.match(/drawPoweredBy\(doc,/g)).toHaveLength(4);
    });
});
