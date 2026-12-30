// Saving a contact whose number the firm already has: the real route handler against the local test MongoDB, with and without the
// unique { firmId, phone } index that exists on the production database but is not created by the app.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as contactsRoute from "@/app/api/firm-admin/contacts/route";
import { ExistingContactNotice, saveNewContact, useExistingContact, type PickedContact } from "@/components/contacts/existing-contact";
import { contactByPhone, sameContactPhone } from "@/lib/utils/phone";
import { call, seedWorld, type RouteModule, type World } from "../e2e/harness";

const route = contactsRoute as unknown as RouteModule;
const URL = "/api/firm-admin/contacts";
let w: World;
const save = (body: Record<string, unknown>, opts: { token?: string; bearer?: boolean } = {}) =>
    call(route, "POST", URL, { token: w.admin.token, ...opts, body: { name: "Asha", phone: "9876543210", email: "", address: "", type: "customer", ...body } });
const edit = (contactId: string, body: Record<string, unknown>, opts: { bearer?: boolean } = {}) =>
    call(route, "PUT", URL, { token: w.admin.token, ...opts, body: { contactId, name: "Asha", phone: "9876543210", email: "", address: "", type: "customer", ...body } });
const count = () => w.db.collection("contacts").countDocuments({ firmId: w.firmId });
const insert = async (over: Record<string, unknown>) =>
    String((await w.db.collection("contacts").insertOne({ firmId: w.firmId, name: "Old", phone: "9876543210", type: "customer", email: "", address: "", createdAt: new Date(), ...over })).insertedId);

describe("the same number, however it is written", () => {
    it("compares 10-digit numbers by their digits and anything else as written", () => {
        for (const other of ["98765 43210", "+91 98765 43210", "098765-43210", " 9876543210 "]) expect(sameContactPhone("9876543210", other)).toBe(true);
        expect(sameContactPhone("9876543210", "9876543211")).toBe(false);
        expect(sameContactPhone("98", "98 ")).toBe(true);
        expect(sameContactPhone("98", "9-8")).toBe(false);
    });
    it("prefers the contact written the same way, wherever it is in the list", () => {
        const [spaced, plain] = [{ phone: "98765 43210" }, { phone: "9876543210" }];
        expect(contactByPhone([spaced, plain], " 9876543210")).toBe(plain);
        expect(contactByPhone([plain, spaced], "98765 43210")).toBe(spaced);
        expect(contactByPhone([spaced], "+91 9876543210")).toBe(spaced);
        expect(contactByPhone([spaced, plain], "9000000000")).toBeUndefined();
    });
});

describe.each([["with the production index", true], ["without the index", false]])("saving a contact %s", (_name, indexed) => {
    beforeEach(async () => {
        w = await seedWorld();
        await w.db.collection("contacts").deleteMany({});
        if (indexed) await w.db.collection("contacts").createIndex({ firmId: 1, phone: 1 }, { unique: true });
    });
    afterEach(async () => { if (indexed) await w.db.collection("contacts").dropIndex("firmId_1_phone_1"); });

    it("saves a new number, trimmed, and the same number for another firm", async () => {
        const first = await save({ phone: " 9876543210 " });
        expect(first.status).toBe(201);
        expect(first.body).toMatchObject({ name: "Asha", phone: "9876543210", firmId: String(w.firmId) });
        expect((await save({}, { token: w.otherFirm.admin.token })).status).toBe(201);
    });

    it("refuses a number the firm has, written in any style, and says whose it is", async () => {
        const id = await insert({ name: "Ravi Traders", phone: "98765 43210", type: "dealer", email: undefined });
        for (const phone of ["98765 43210", "9876543210", "+91-98765-43210", "09876543210"]) {
            for (const token of [w.admin.token, w.employee.token]) {
                const r = await save({ name: "Somebody Else", phone }, { token });
                expect(r.status).toBe(409);
                expect(r.body).toEqual({
                    error: "This number is already saved as Ravi Traders (dealer).", code: "CONTACT_PHONE_EXISTS",
                    existing: { _id: id, name: "Ravi Traders", phone: "98765 43210", email: "", address: "", type: "dealer" },
                });
            }
        }
        expect(await count()).toBe(1);
    });

    it("never names another firm's contact", async () => {
        await insert({ firmId: w.otherFirm.firmId, name: "Not Yours" });
        expect((await save({})).status).toBe(201);
    });

    it("of two contacts saved with one number, offers the one written the same way", async () => {
        await insert({ name: "Spaced", phone: "98765 43210" });
        await insert({ name: "Plain", phone: "9876543210" });
        expect((await save({})).body.existing.name).toBe("Plain");
        expect((await save({ phone: "98765 43210" })).body.existing.name).toBe("Spaced");
    });

    it("treats a short or odd number as taken only when written the same", async () => {
        await insert({ name: "Placeholder", phone: "98" });
        expect((await save({ phone: "98" })).body.error).toContain("Placeholder");
        expect((await save({ phone: "980" })).status).toBe(201);
    });

    it("an old service center row counts only where the database refuses, and is named but not offered", async () => {
        await insert({ name: "Repair Hub", type: "service_center" });
        const r = await save({});
        expect(r.status).toBe(indexed ? 409 : 201);
        if (indexed) expect(r.body).toEqual({ error: "This number is already saved as the service center Repair Hub.", code: "CONTACT_PHONE_EXISTS" });
        const other = await save({ name: "Same Party", phone: "98765 43210" }); // no form lists the row, so it must not block this
        expect(other.status).toBe(indexed ? 201 : 409);
        expect((await save({ phone: "+91 9876543210" })).body.existing).toMatchObject({ type: "customer" }); // the usable contact, not the hidden row
    });

    it("the mobile app is refused only for the same number written the same way", async () => {
        await insert({ name: "Ravi", phone: "98765 43210" });
        const app = { bearer: true };
        expect((await save({ phone: "98765 43210" }, app)).body).toMatchObject({ code: "CONTACT_PHONE_EXISTS", existing: { name: "Ravi" } });
        expect((await save({ phone: "9876543210" }, app)).status).toBe(201);
    });

    it("two saves at the same moment: one wins, no server error", async () => {
        const results = await Promise.all(Array.from({ length: 5 }, () => save({})));
        if (!indexed) return; // without the index the database cannot stop a tie
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
        expect(await count()).toBe(1);
    });

    it("editing: another contact's number is refused, the contact's own is not", async () => {
        await insert({ name: "Ravi", phone: "9000000001" });
        const mine = await insert({ name: "Asha", phone: "9876543210" });
        const taken = await edit(mine, { phone: "+91 90000 00001" });
        expect(taken.status).toBe(409);
        expect(taken.body.error).toBe("This number is already saved as Ravi (customer).");
        expect((await edit(mine, { name: "Asha Rao", phone: "98765 43210" })).status).toBe(200);
        expect(await w.db.collection("contacts").findOne({ _id: new ObjectId(mine) })).toMatchObject({ name: "Asha Rao", phone: "98765 43210" });
    });

    it("editing: contacts saved twice in the past stay editable", async () => {
        const spaced = await insert({ name: "Spaced", phone: "98765 43210" });
        await insert({ name: "Plain", phone: "9876543210" });
        expect((await edit(spaced, { name: "Renamed", phone: "98765 43210" })).status).toBe(200);
        const same = await edit(spaced, { phone: "9876543210" });
        expect(same.status).toBe(indexed ? 409 : 200);
        if (indexed) expect(same.body.error).toContain("Plain");
    });

    it("editing: a number stored with a stray space is left alone when it was not changed", async () => {
        await insert({ name: "Ravi", phone: "9876543210" });
        const mine = await insert({ name: "Asha", phone: "9876543210 " });
        expect((await edit(mine, { phone: "9876543210 ", address: "New address" })).status).toBe(200);
        expect((await edit(mine, { phone: "9876543210", address: "Newer address" }, { bearer: true })).status).toBe(200); // the app's form trims it
        expect(await w.db.collection("contacts").findOne({ _id: new ObjectId(mine) })).toMatchObject({ phone: "9876543210 ", address: "Newer address" });
    });

    it("editing from the mobile app: refused only for the same number written the same way", async () => {
        await insert({ name: "Ravi", phone: "90000 00001" });
        const mine = await insert({});
        expect((await edit(mine, { phone: "90000 00001" }, { bearer: true })).body).toMatchObject({ code: "CONTACT_PHONE_EXISTS", existing: { name: "Ravi" } });
        expect((await edit(mine, { phone: "9000000001" }, { bearer: true })).status).toBe(200);
    });

    it("editing: another firm's or a missing contact is a 404, a bad id a 400", async () => {
        const theirs = await insert({ firmId: w.otherFirm.firmId });
        expect((await edit(theirs, {})).status).toBe(404);
        expect((await edit(String(new ObjectId()), {})).status).toBe(404);
        expect((await edit("nope", {})).status).toBe(400);
    });

    it("asks for name, phone and type, and never lets a query in as a phone", async () => {
        for (const bad of [{ name: "" }, { phone: "" }, { phone: "   " }, { phone: { $ne: null } }, { type: "" }]) expect((await save(bad)).status).toBe(400);
        const id = await insert({});
        for (const phone of [{ $ne: null }, "", "   "]) expect((await edit(id, { phone })).status).toBe(400);
        expect(await count()).toBe(1);
    });
});

describe("any other failure", () => {
    it("is logged on the server and answered without database details", async () => {
        w = await seedWorld();
        await w.db.collection("contacts").deleteMany({});
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        expect((await save({ _id: "same-id", phone: "9000000001" })).status).toBe(201);
        const failed = await save({ _id: "same-id", phone: "9000000002" }); // a clash on something other than the phone number
        expect(failed.status).toBe(500);
        expect(failed.body).toEqual({ error: "The contact could not be saved. Please try again." });
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });
});

describe("the service request forms", () => {
    const contact = (over: Partial<PickedContact> = {}): PickedContact => ({ _id: "1", name: "Ravi Traders", phone: "98765 43210", email: "", address: "", type: "dealer", ...over });
    const details = { name: "Asha", phone: "9876543210", email: "", address: "", type: "customer" as const };
    const answer = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
    afterEach(() => vi.unstubAllGlobals());

    it("a save gives the contact, or the server's reason and who has the number", async () => {
        answer(201, JSON.stringify(contact()));
        expect(await saveNewContact(details)).toEqual({ contact: contact() });
        answer(409, JSON.stringify({ error: "This number is already saved as Ravi Traders (dealer).", existing: contact() }));
        expect(await saveNewContact(details)).toEqual({ contact: null, error: "This number is already saved as Ravi Traders (dealer).", existing: contact() });
        answer(403, JSON.stringify({ error: "Your subscription has expired." }));
        expect(await saveNewContact(details)).toMatchObject({ contact: null, error: "Your subscription has expired.", existing: undefined });
        answer(502, "<html>Bad gateway</html>");
        expect(await saveNewContact(details)).toMatchObject({ contact: null, error: "The contact could not be saved (error 502). Please try again." });
    });

    const typed = (phone: string, creating = true, contacts = [contact()]) => renderToStaticMarkup(createElement(function Form() {
        const { existing } = useExistingContact(contacts, phone, creating);
        return existing ? createElement(ExistingContactNotice, { contact: existing, onUse: () => {} }) : null;
    }));
    it("the notice appears once a saved number is complete, only while a new contact is being entered", () => {
        expect(typed("+91 9876543210")).toMatch(/already saved as.*Ravi Traders.*Use this contact/);
        for (const phone of ["", "987654321", "9876543211"]) expect(typed(phone)).toBe("");
        expect(typed("9876543210", false)).toBe("");
        expect(typed("98", true, [contact({ phone: "98" })])).toBe(""); // still typing
        expect(typed("9876543210", true, [contact(), contact({ _id: "2", name: "Plain", phone: "9876543210" })])).toContain("Plain");
    });

    it.each([["create", 'fetch("/api/employee/service-requests"'], ["edit", "fetch(`/api/employee/service-requests/"]])("%s: the reason is shown, and a saved contact is kept before the request is sent", (form, request) => {
        const source = readFileSync(`components/modals/${form}-service-request-modal.tsx`, "utf8");
        for (const part of ["<ExistingContactNotice", "setTaken(saved.existing)", "throw new Error(saved.error)"]) expect(source).toContain(part);
        const kept = source.search(/chooseContact\((finalContact|saved\.contact)\);/);
        expect(kept).toBeGreaterThan(0);
        expect(source.indexOf(request)).toBeGreaterThan(kept);
    });
});
