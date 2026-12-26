// The receiving side of the Tally Connector (docs/TALLY_CONNECTOR.md): the mapping, and the real route handlers called the way
// the connector calls them (tally-connector/src/sync.js in the Quote Manager repository), against the local test MongoDB.
/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies of the routes under test */
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as pushRoute from "@/app/api/integrations/tally/push/route";
import * as statusRoute from "@/app/api/integrations/tally/status/route";
import * as adminRoute from "@/app/api/master-admin/firms/[id]/tally-connection/route";
import * as ownerRoute from "@/app/api/owner/settings/tally/connection/route";
import * as searchRoute from "@/app/api/tally/billing-data/route";
import { agoLabel, companyState, connectorLabel, connectorState, setupSteps } from "@/components/tally/connection-logic";
import { invalidateAll } from "@/lib/entitlements/cache";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { invalidateSettingsCache, readSettings, writeSections } from "@/lib/integrations/settings-store";
import { matchRoute } from "@/lib/modules/routes";
import { CONNECTIONS, resetTallyConnectorCaches } from "@/lib/services/tallyConnector.service";
import {
    assignKeys, compactDay, financialYearOf, firmLabelOf, isSalesVoucher, nameKey, normalizeVoucher, olderYears, storedVoucher, suggestedCollection, yearTagOf,
} from "@/lib/tally/connector-map";
import { call, mkUser, seedWorld, type RouteModule, type World } from "../e2e/harness";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const status = statusRoute as unknown as RouteModule;
const push = pushRoute as unknown as RouteModule;
const admin = adminRoute as unknown as RouteModule;
const search = searchRoute as unknown as RouteModule;
const owner = ownerRoute as unknown as RouteModule;

const LIVE = "Ansh Corporation (2025-26)";
const OLD = "Ansh Corporation (2024-25)";
const COLLECTION = "ansh_corporation";

/** A voucher as tally-connector/src/parse.js `parseVouchers` sends it, with the built-in type sync.js adds. */
function voucher(over: Record<string, unknown> = {}) {
    return {
        guid: "guid-1", masterId: 1, alterId: 10, date: "20250610", voucherType: "GST TAX INVOICE", baseType: "Sales", voucherNumber: "AC/101",
        reference: "PO-7", narration: "", partyLedgerName: "Sharma Electronics", isCancelled: "No", isOptional: "No", entries: [],
        items: [
            { stockItemName: "Inverter 1100VA", qty: 2, unit: "Nos", rate: 5000, amount: 10000, discount: 0, description: ["SN-AAA-001", "SN-AAA-002"] },
            { stockItemName: "Battery 150Ah", qty: 1, unit: "Nos", rate: 12000, amount: 12000, discount: 0, description: ["BT-777"] },
        ],
        bill: { partyGstin: "09ABCDE1234F1Z5", partyMailingName: "Sharma Electronics Pvt Ltd" },
        ...over,
    };
}

describe("connector mapping", () => {
    it("reads the firm and the year off a company name", () => {
        expect(yearTagOf(LIVE)).toBe("2025-26");
        expect(yearTagOf("RKDK GROUP(2026-27)")).toBe("2026-27");
        expect(yearTagOf("Rkdk Group 2025-26")).toBe("2025-26");
        expect(yearTagOf("Smart Care")).toBe("");
        expect(firmLabelOf(LIVE)).toBe("Ansh Corporation");
        expect(firmLabelOf("RKDK GROUP(2026-27)")).toBe("RKDK GROUP");
        expect(firmLabelOf("Smart Care")).toBe("Smart Care");
        expect(suggestedCollection(LIVE)).toBe("ansh_corporation");
        expect(suggestedCollection("Zoel India - (2024-2025)")).toBe("zoel_india");
        expect(financialYearOf("20250610")).toBe("2025-26");
        expect(financialYearOf("2025-03-31")).toBe("2024-25");
        expect(compactDay("2025-06-10")).toBe("20250610");
        expect(compactDay("nonsense")).toBe("");
    });

    it("files a company under its name, keeps the key of one renamed, and never joins two years that share a GUID", () => {
        expect(assignKeys([], [{ name: LIVE, guid: "g1" }])).toEqual([{ name: LIVE, guid: "g1", key: nameKey(LIVE) }]);
        const known = [{ key: nameKey(OLD), name: OLD, tallyGuid: "g1" }];
        // The new year, made by splitting the old one, reports the old year's GUID: a company of its own.
        expect(assignKeys(known, [{ name: LIVE, guid: "g1" }])[0].key).toBe(nameKey(LIVE));
        // Renamed in Tally (same year, the old name gone): the key stays.
        const renamed = assignKeys(known, [{ name: "Ansh Corp (2024-25)", guid: "g1" }])[0];
        expect(renamed).toMatchObject({ key: nameKey(OLD), renamedFrom: OLD });
        // Both open with one GUID: two companies.
        expect(assignKeys(known, [{ name: OLD, guid: "g1" }, { name: "Copy of Ansh (2024-25)", guid: "g1" }]).map((k) => k.key)).toEqual([nameKey(OLD), nameKey("Copy of Ansh (2024-25)")]);
    });

    it("takes every year of a firm but its latest for an older year", () => {
        const older = olderYears([
            { key: "a", name: OLD, booksFrom: "2024-04-01" },
            { key: "b", name: LIVE, booksFrom: "2025-04-01" },
            { key: "c", name: "Smart Care", booksFrom: "2019-04-01" },
        ]);
        expect([...older]).toEqual(["a"]);
    });

    it("knows a sales bill by the built-in type, and by the name only when Tally gave no types", () => {
        expect(isSalesVoucher({ voucherType: "GST TAX INVOICE", baseType: "Sales" })).toBe(true);
        expect(isSalesVoucher({ voucherType: "Sales", baseType: "Sales" })).toBe(true);
        expect(isSalesVoucher({ voucherType: "GST Purchase", baseType: "Purchase" })).toBe(false);
        expect(isSalesVoucher({ voucherType: "Sale Return", baseType: "Credit Note" })).toBe(false);
        expect(isSalesVoucher({ voucherType: "Sales Order", baseType: "Sales Order" })).toBe(false);
        // No voucher types from Tally: each type comes as its own built-in type.
        expect(isSalesVoucher({ voucherType: "GST TAX INVOICE", baseType: "GST TAX INVOICE" })).toBe(true);
        expect(isSalesVoucher({ voucherType: "Receipt", baseType: "" })).toBe(false);
    });

    it("stores a bill in the old importer's shape, the lines under each item as its serial numbers", () => {
        const stored = storedVoucher(normalizeVoucher(voucher())!, { key: nameKey(LIVE), name: LIVE });
        expect(stored).toMatchObject({
            voucher_number: "AC/101", voucher_type: "GST TAX INVOICE", date: "20250610", party_name: "Sharma Electronics", party_gstin: "09ABCDE1234F1Z5",
            reference: "PO-7", financial_year: "2025-26", firm_name_from_file: LIVE, company_key: nameKey(LIVE), guid: "guid-1", alter_id: 10, cancelled: false,
        });
        expect(stored.items[0]).toEqual({ name: "Inverter 1100VA", quantity: "2 Nos", rate: "5000.00/Nos", amount: "10000.00", serial_numbers: ["SN-AAA-001", "SN-AAA-002"] });
        expect(normalizeVoucher({ guid: "", date: "20250610" })).toBeNull();
        expect(normalizeVoucher(voucher({ date: "" }))).toBeNull();
    });

    it("has a route rule: the connector's endpoints need Tally Billing and are not read-only safe", () => {
        expect(matchRoute("/api/integrations/tally/push", "POST")).toMatchObject({ module: "tally-billing", readOnlySafe: false });
        expect(matchRoute("/api/integrations/tally/status", "POST")).toMatchObject({ module: "tally-billing", readOnlySafe: false });
    });
});

describe("connection panel wording", () => {
    it("says where the connector stands", () => {
        const now = "2026-12-26T10:00:00.000Z";
        expect(connectorState({ configured: false, online: false, lastSeenAt: null, tallyProblem: "" })).toEqual({ label: "Not connected", tone: "off" });
        expect(connectorState({ configured: true, online: false, lastSeenAt: null, tallyProblem: "" }).label).toBe("Waiting for the connector");
        expect(connectorState({ configured: true, online: false, lastSeenAt: now, tallyProblem: "" })).toEqual({ label: "Connector offline", tone: "bad" });
        expect(connectorState({ configured: true, online: true, lastSeenAt: now, tallyProblem: "No company is open" }).label).toBe("Tally cannot be read");
        expect(connectorState({ configured: true, online: true, lastSeenAt: now, tallyProblem: "" })).toEqual({ label: "Connected", tone: "ok" });
        expect(connectorLabel({ connectorMode: "service", connectorMachine: "TALLY-PC", connectorVersion: "1.26.0" })).toBe("Tally Connector Service on TALLY-PC · v1.26.0");
        expect(connectorLabel({ connectorMode: "", connectorMachine: "", connectorVersion: "" })).toBe("Tally Connector");
    });
    it("says how long ago, and what a company is doing", () => {
        const now = Date.parse("2026-12-26T10:00:00.000Z");
        expect(agoLabel(null, now)).toBe("never");
        expect(agoLabel("2026-12-26T09:59:40.000Z", now)).toBe("just now");
        expect(agoLabel("2026-12-26T09:55:00.000Z", now)).toBe("5 min ago");
        expect(agoLabel("2026-12-26T07:00:00.000Z", now)).toBe("3 h ago");
        expect(agoLabel("2026-12-25T09:00:00.000Z", now)).toBe("1 day ago");
        expect(agoLabel("2026-12-20T09:00:00.000Z", now)).toBe("6 days ago");
        expect(companyState({ state: "waiting", open: true, olderYear: false }).label).toBe("Importing");
        expect(companyState({ state: "waiting", open: false, olderYear: true }).label).toBe("Open it in Tally to import");
        expect(companyState({ state: "synced", open: true, olderYear: true }).label).toBe("Imported (older year)");
        expect(companyState({ state: "synced", open: true, olderYear: false })).toEqual({ label: "In sync", tone: "ok" });
        expect(companyState({ state: "error", open: true, olderYear: false }).tone).toBe("bad");
        expect(companyState({ state: "not-imported", open: true, olderYear: false }).label).toBe("Not imported");
        expect(setupSteps("https://example.test").join(" ")).toContain("enter https://example.test");
    });
});

describe("connector endpoints", () => {
    let world: World;
    let token: string;

    const asConnector = (t = token) => ({ headers: { authorization: `Bearer ${t}`, "user-agent": "tally-connector/1.26.0" } });
    const adminCall = (body: Record<string, unknown>, firmId = world.firmId) =>
        call(admin, "POST", `/api/master-admin/firms/${firmId}/tally-connection`, { token: world.master.token, params: { id: String(firmId) }, body });
    const checkIn = (companies: Record<string, unknown>[] = [{ name: LIVE, guid: "g1", booksFrom: "2025-04-01", startingFrom: "2025-04-01", lastVoucherDate: "2025-06-10" }]) =>
        call(status, "POST", "/api/integrations/tally/status", { ...asConnector(), body: { companies, mode: "service", machine: "TALLY-PC" } });
    const pushBody = (body: Record<string, unknown>, t = token) => call(push, "POST", "/api/integrations/tally/push", { ...asConnector(t), body });
    const bills = () => world.db.collection(COLLECTION);
    const searchAs = (q: string, person = world.admin) => call(search, "GET", `/api/tally/billing-data?q=${encodeURIComponent(q)}`, { token: person.token });

    /** What sync.js `runSync` sends for a full refresh of one company. */
    async function fullRun(vouchers: Record<string, unknown>[], guids = vouchers.map((v) => ({ guid: v.guid, date: "2025-06-10" })), counters = { altMstId: 5, altVchId: 20 }) {
        const start = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["ledgers", "bills", "voucherGuids", "stockItems"], voucherRange: { from: "2025-04-01", to: "2025-06-30" }, connectorVersion: "1.26.0" });
        expect(start.status).toBe(200);
        const runId = start.body.runId as string;
        expect((await pushBody({ kind: "ledgers", runId, records: [{ guid: "l1", name: "Sharma Electronics" }] })).status).toBe(200);
        expect((await pushBody({ kind: "company", runId, records: [{ name: LIVE }] })).status).toBe(200);
        expect((await pushBody({ kind: "stockItems", runId, records: [{ guid: "s1", name: "Inverter 1100VA" }] })).status).toBe(200);
        expect((await pushBody({ kind: "bills", runId, records: [] })).status).toBe(200);
        if (vouchers.length) expect((await pushBody({ kind: "vouchers", runId, records: vouchers })).body).toMatchObject({ received: vouchers.length });
        if (guids.length) expect((await pushBody({ kind: "voucherGuids", runId, records: guids })).status).toBe(200);
        return pushBody({ kind: "complete", runId, ...counters });
    }

    async function connectAndImport() {
        token = (await adminCall({ action: "generate-token" })).body.token;
        await checkIn();
        const chosen = await adminCall({ action: "import", key: nameKey(LIVE) });
        expect(chosen.status).toBe(200);
    }

    beforeEach(async () => {
        resetTallyConnectorCaches();
        world = await seedWorld();
        await world.db.collection(COLLECTION).drop().catch(() => undefined);
    });

    it("refuses a request without a token it knows", async () => {
        expect((await call(status, "POST", "/api/integrations/tally/status", { body: { companies: [] } })).status).toBe(401);
        expect((await call(status, "GET", "/api/integrations/tally/status", asConnector("tly_" + "x".repeat(43)))).status).toBe(401);
        // A signed-in user's own token is no connector token.
        expect((await call(push, "POST", "/api/integrations/tally/push", { token: world.master.token, bearer: true, body: { kind: "start" } })).status).toBe(401);
    });

    it("shows a token once, keeps only its hash, and a new one retires the old", async () => {
        const first = await adminCall({ action: "generate-token" });
        expect(first.status).toBe(200);
        expect(first.body.token).toMatch(/^tly_[A-Za-z0-9_-]{43}$/);
        expect(first.body.connection).toMatchObject({ configured: true, tokenHint: first.body.token.slice(-4), online: false });
        const stored = await world.db.collection(CONNECTIONS).findOne({ firmId: world.firmId });
        expect(JSON.stringify(stored)).not.toContain(first.body.token);

        const view = await call(admin, "GET", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.master.token, params: { id: String(world.firmId) } });
        expect(view.body.token).toBeUndefined();

        const second = await adminCall({ action: "generate-token" });
        expect((await call(status, "GET", "/api/integrations/tally/status", asConnector(first.body.token))).status).toBe(401);
        expect((await call(status, "GET", "/api/integrations/tally/status", asConnector(second.body.token))).status).toBe(200);

        await adminCall({ action: "revoke-token" });
        expect((await call(status, "GET", "/api/integrations/tally/status", asConnector(second.body.token))).status).toBe(401);
        // Only the master admin keeps a firm's connection.
        expect((await call(admin, "POST", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.admin.token, params: { id: String(world.firmId) }, body: { action: "generate-token" } })).status).toBe(403);
    });

    it("lists the companies open in Tally at check-in, and imports only the ones chosen", async () => {
        token = (await adminCall({ action: "generate-token" })).body.token;
        const first = await checkIn([
            { name: LIVE, guid: "g1", booksFrom: "2025-04-01", lastVoucherDate: "2025-06-10" },
            { name: OLD, guid: "g1", booksFrom: "2024-04-01", lastVoucherDate: "2025-03-31" },
        ]);
        expect(first.status).toBe(200);
        expect(first.body.keys).toEqual([{ name: LIVE, key: nameKey(LIVE) }, { name: OLD, key: nameKey(OLD) }]);
        expect(first.body.firms.map((f: any) => [f.name, f.imported, f.importRequested])).toEqual([[LIVE, false, false], [OLD, false, false]]);
        expect(first.body.recentDeletions).toEqual({ days: 120, everyMinutes: 30 });

        // Not chosen yet: a connector that syncs it from its own list is told so.
        const early = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: [] });
        expect(early.status).toBe(409);
        expect(early.body.error).toMatch(/not chosen for import/);

        const chosen = await adminCall({ action: "import", key: nameKey(LIVE) });
        expect(chosen.body.connection.companies.find((c: any) => c.name === LIVE)).toMatchObject({ imported: true, collection: COLLECTION, state: "waiting", firm: "Ansh Corporation", year: "2025-26" });
        expect(chosen.body.connection).toMatchObject({ online: true, connectorVersion: "1.26.0", connectorMode: "service", connectorMachine: "TALLY-PC" });
        // The firm sees the collection in Tally Billing from now on.
        expect((await world.db.collection("firms").findOne({ _id: world.firmId }))?.accessibleTallyCollections).toEqual([COLLECTION]);

        await adminCall({ action: "import", key: nameKey(OLD) });
        const second = await checkIn([{ name: LIVE, guid: "g1", booksFrom: "2025-04-01" }]);
        const byName = Object.fromEntries(second.body.firms.map((f: any) => [f.name, f]));
        expect(byName[LIVE]).toMatchObject({ imported: true, importRequested: true, archived: false, lastFullSyncAt: null, importFrom: "2025-04-01" });
        // The year before the latest imported one is an older year: read again only when asked.
        expect(byName[OLD]).toMatchObject({ imported: true, importRequested: true, archived: true });
        const closed = await call(admin, "GET", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.master.token, params: { id: String(world.firmId) } });
        expect(closed.body.companies.map((c: any) => [c.name, c.open, c.olderYear])).toEqual([[LIVE, true, false], [OLD, false, true]]);
    });

    it("keeps the sales bills of a full run and nothing else", async () => {
        await connectAndImport();
        const done = await fullRun([
            voucher(),
            voucher({ guid: "guid-2", voucherNumber: "AC/102", partyLedgerName: "Verma Traders", items: [{ stockItemName: "UPS 600VA", qty: 1, unit: "Nos", rate: 2500, amount: 2500, description: ["UP-55501"] }] }),
            voucher({ guid: "guid-3", voucherType: "GST Purchase", baseType: "Purchase", voucherNumber: "P/9" }),
            voucher({ guid: "guid-4", voucherNumber: "AC/103", isOptional: "Yes" }),
            voucher({ guid: "guid-5", voucherNumber: "AC/104", isCancelled: "Yes", items: [{ stockItemName: "UPS 600VA", qty: 1, unit: "Nos", rate: 2500, amount: 2500, description: ["CANCELLED-SN-9"] }] }),
            { guid: "", date: "20250610" },
        ]);
        expect(done.body).toMatchObject({ status: "completed", deleted: 0, firmGuid: nameKey(LIVE) });
        expect((await bills().find({}).sort({ voucher_number: 1 }).toArray()).map((d) => [d.voucher_number, d.cancelled])).toEqual([["AC/101", false], ["AC/102", false], ["AC/104", true]]);

        const view = (await adminCall({ action: "sync" })).body.connection;
        expect(view.companies[0]).toMatchObject({ state: "synced", vouchers: 3, lastError: "", staleOldBills: 0 });
        expect(view.runs[0]).toMatchObject({ company: LIVE, status: "completed", full: true, received: 6, kept: 3 });
        const after = await checkIn();
        expect(after.body.firms[0]).toMatchObject({ altMstId: 5, altVchId: 20, importRequested: false, syncRequested: true, fullSyncRequested: false });
        expect(after.body.firms[0].lastFullSyncAt).toBeTruthy();

        // Search: a serial number gives the bill with the item that carries it; the party gives the bill with every item.
        const bySerial = await searchAs("sn-aaa-002");
        expect(bySerial.status).toBe(200);
        expect(bySerial.body).toHaveLength(1);
        expect(bySerial.body[0]).toMatchObject({ voucher_number: "AC/101", date: "20250610", party_name: "Sharma Electronics", source_collection: COLLECTION });
        expect(bySerial.body[0].items.map((i: any) => i.name)).toEqual(["Inverter 1100VA"]);
        const byParty = await searchAs("sharma");
        expect(byParty.body).toHaveLength(1);
        expect(byParty.body[0].items.map((i: any) => i.name)).toEqual(["Inverter 1100VA", "Battery 150Ah"]);
        expect((await searchAs("AC/102")).body.map((b: any) => b.party_name)).toEqual(["Verma Traders"]);
        // A cancelled bill is not found, and another firm sees nothing of this one.
        expect((await searchAs("CANCELLED-SN-9")).body).toEqual([]);
        expect((await searchAs("sn-aaa-002", world.otherFirm.admin)).status).toBe(403);
    });

    it("follows a bill that is changed, becomes something else, or is deleted in Tally", async () => {
        await connectAndImport();
        await fullRun([voucher(), voucher({ guid: "guid-2", voucherNumber: "AC/102" }), voucher({ guid: "guid-6", voucherNumber: "AC/105" })]);

        // A changes-only sync (sync.js): only what was altered, then the GUIDs Tally still has in the last months.
        const start = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["bills"], recentRange: { from: "2025-04-01", to: "2025-06-30" } });
        const runId = start.body.runId as string;
        await pushBody({
            kind: "vouchers", runId, records: [
                voucher({ alterId: 30, partyLedgerName: "Sharma Electronics (New)", items: [{ stockItemName: "Inverter 1100VA", qty: 1, unit: "Nos", rate: 5000, amount: 5000, description: ["SN-CHANGED-1"] }] }),
                voucher({ guid: "guid-2", alterId: 31, voucherNumber: "AC/102", voucherType: "Delivery Note", baseType: "Delivery Note" }),
            ],
        });
        await pushBody({ kind: "voucherGuids", runId, records: [{ guid: "guid-1", date: "2025-06-10" }, { guid: "guid-2", date: "2025-06-10" }] });
        expect((await pushBody({ kind: "complete", runId, altMstId: 5, altVchId: 31 })).body).toMatchObject({ status: "completed", deleted: 1 });

        expect((await searchAs("SN-CHANGED-1")).body.map((b: any) => b.party_name)).toEqual(["Sharma Electronics (New)"]);
        expect((await searchAs("SN-AAA-001")).body).toEqual([]);
        expect(await bills().countDocuments({ guid: "guid-2" })).toBe(0); // no longer a sales bill
        expect((await bills().findOne({ guid: "guid-6" }))?.deleted_in_tally).toBe(true); // not listed: deleted in Tally
        expect((await searchAs("AC/105")).body).toEqual([]);

        // An older copy never overwrites a newer one, and a bill Tally lists again is back.
        const again = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["bills"], recentRange: { from: "2025-04-01", to: "2025-06-30" } });
        await pushBody({ kind: "vouchers", runId: again.body.runId, records: [voucher({ alterId: 12, partyLedgerName: "Stale Copy" })] });
        await pushBody({ kind: "voucherGuids", runId: again.body.runId, records: [{ guid: "guid-1" }, { guid: "guid-6" }] });
        await pushBody({ kind: "complete", runId: again.body.runId, altMstId: 5, altVchId: 32 });
        expect((await bills().findOne({ guid: "guid-1" }))?.party_name).toBe("Sharma Electronics (New)");
        expect((await searchAs("AC/105")).body).toHaveLength(1);

        // A run that failed, or the connector's light pass, changes no counter; a finished run takes no more batches.
        const failed = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["bills"] });
        expect((await pushBody({ kind: "complete", runId: failed.body.runId, error: "Tally closed half way" })).body).toMatchObject({ status: "failed" });
        expect((await pushBody({ kind: "vouchers", runId: failed.body.runId, records: [] })).status).toBe(409);
        const view = (await adminCall({ action: "sync" })).body.connection;
        expect(view.companies[0]).toMatchObject({ state: "error", lastError: "Tally closed half way" });
        expect((await checkIn()).body.firms[0]).toMatchObject({ altVchId: 32 });
    });

    it("asks the connector for every bill again on Read again, until a full run has started after it", async () => {
        await connectAndImport();
        await fullRun([voucher()]);
        expect((await checkIn()).body.firms[0]).toMatchObject({ importRequested: false });
        expect((await adminCall({ action: "refresh", key: nameKey(LIVE) })).body.connection.companies[0]).toMatchObject({ state: "waiting", vouchers: 1 });
        expect((await checkIn()).body.firms[0]).toMatchObject({ importRequested: true });
        // A changes-only run does not answer it; a full one does.
        const partial = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["bills"] });
        await pushBody({ kind: "complete", runId: partial.body.runId, altMstId: 5, altVchId: 21 });
        expect((await checkIn()).body.firms[0]).toMatchObject({ importRequested: true });
        await fullRun([voucher({ alterId: 40, reference: "PO-8" })]);
        expect((await checkIn()).body.firms[0]).toMatchObject({ importRequested: false });
        expect((await bills().findOne({ guid: "guid-1" }))?.reference).toBe("PO-8");
        expect((await adminCall({ action: "refresh", key: "name:nobody" })).status).toBe(404);
    });

    it("marks nothing deleted when a full listing comes empty for a company that has bills", async () => {
        await connectAndImport();
        await fullRun([voucher()]);
        const done = await fullRun([], []);
        expect(done.body).toMatchObject({ status: "completed", deleted: 0 });
        expect((await bills().findOne({ guid: "guid-1" }))?.deleted_in_tally).toBe(false);
        expect((await adminCall({ action: "sync" })).body.connection.runs[0].note).toMatch(/no bill was marked deleted/);
    });

    it("takes over bills the old importer brought, and removes the stale ones only when asked", async () => {
        // As import_tally.py left them: no GUID, and a unique index on number, type and year.
        await bills().createIndex({ voucher_number: 1, voucher_type: 1, financial_year: 1 }, { unique: true });
        const legacy = (number: string, date: string, serial: string) => ({
            firm_name_from_file: LIVE, financial_year: "2025-26", source_file: "DayBook2025-26.xml", voucher_type: "GST TAX INVOICE", voucher_number: number, date,
            party_name: "Sharma Electronics", party_gstin: null, reference: null, items: [{ name: "Inverter 1100VA", quantity: " 2 Nos", rate: "5000.00/Nos", amount: "10000.00", serial_numbers: [serial] }],
        });
        const { insertedIds } = await bills().insertMany([legacy("AC/101", "20250610", "OLD-SERIAL-1"), legacy("AC/090", "20250502", "GONE-FROM-TALLY"), legacy("AB/001", "20240410", "LAST-YEAR-1")]);
        // The firm already reads its old collection, as the master admin set it; an import does not change who reads one that exists.
        await world.db.collection("firms").updateOne({ _id: world.firmId }, { $set: { accessibleTallyCollections: [COLLECTION] } });
        await connectAndImport();

        // Tally has two bills numbered AC/101 on different days: the old unique index would have refused the second.
        await fullRun([voucher(), voucher({ guid: "guid-7", date: "20250611" })]);
        expect((await bills().indexes()).some((i) => i.unique && Object.keys(i.key).join() === "voucher_number,voucher_type,financial_year")).toBe(false);
        expect(await bills().countDocuments({})).toBe(4);
        const adopted = await bills().findOne({ _id: insertedIds[0] });
        expect(adopted).toMatchObject({ guid: "guid-1", source_file: "tally-connector", company_key: nameKey(LIVE) });
        expect(adopted?.items[0].serial_numbers).toEqual(["SN-AAA-001", "SN-AAA-002"]);
        // Old bills stay searchable: the one Tally no longer has, and last year's, which the connector never looked at.
        expect((await searchAs("GONE-FROM-TALLY")).body).toHaveLength(1);
        expect((await searchAs("LAST-YEAR-1")).body).toHaveLength(1);

        const view = (await adminCall({ action: "sync" })).body.connection;
        expect(view.companies[0]).toMatchObject({ vouchers: 2, staleOldBills: 1 });
        const removed = await adminCall({ action: "remove-old-bills", key: nameKey(LIVE) });
        expect(removed.body).toMatchObject({ removed: 1 });
        expect((await searchAs("GONE-FROM-TALLY")).body).toEqual([]);
        expect((await searchAs("LAST-YEAR-1")).body).toHaveLength(1);

        // Removing a company's data takes only what the connector brought.
        expect((await adminCall({ action: "remove-data", key: nameKey(LIVE) })).body).toMatchObject({ removed: 2 });
        expect((await bills().find({}).toArray()).map((d) => d.voucher_number)).toEqual(["AB/001"]);
    });

    it("files a company with the bills its firm already has, under the old importer's own names and indexes, and leaves who reads them alone", async () => {
        // As on the live server: collections named by hand ("rkdk", "smart-care"), each with the importer's two indexes.
        const old = (firm: string, number: string) => ({
            firm_name_from_file: firm, financial_year: "2024-25", source_file: "DayBook.xml", voucher_type: "Sales", voucher_number: number, date: "20240610",
            party_name: "Old Party", party_gstin: null, reference: null, items: [{ name: "Item", quantity: " 1 Nos", rate: "10.00/Nos", amount: "10.00", serial_numbers: ["OLD-" + number] }],
        });
        for (const [name, firm] of [["rkdk", "RKDK GROUP(2019-20)"], ["smart-care", "SMART CARE"]] as const) {
            await world.db.collection(name).drop().catch(() => undefined);
            await world.db.collection(name).createIndex({ voucher_number: 1, voucher_type: 1, financial_year: 1 }, { unique: true });
            await world.db.collection(name).createIndex({ "items.serial_numbers": 1 });
            await world.db.collection(name).insertOne(old(firm, "1"));
        }
        await world.db.collection("firms").updateOne({ _id: world.firmId }, { $set: { accessibleTallyCollections: ["rkdk"] } });
        token = (await adminCall({ action: "generate-token" })).body.token;
        const seen = await checkIn([{ name: "RKDK GROUP(2026-27)", guid: "r1", booksFrom: "2026-04-01" }, { name: "Smart Care", guid: "s1", booksFrom: "2024-04-01" }, { name: "Brand New Traders", guid: "n1" }]);
        expect(seen.status).toBe(200);
        const view = (await call(admin, "GET", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.master.token, params: { id: String(world.firmId) } })).body;
        expect(Object.fromEntries(view.companies.map((c: any) => [c.name, c.suggestedCollection]))).toEqual({ "RKDK GROUP(2026-27)": "rkdk", "Smart Care": "smart-care", "Brand New Traders": "brand_new_traders" });

        // No collection named: each goes where its firm's bills are. Access to a collection that existed is not changed.
        const smart = await adminCall({ action: "import", key: nameKey("Smart Care") });
        expect(smart.status).toBe(200);
        expect(smart.body.madeVisible).toBeUndefined();
        expect(smart.body.connection.companies.find((c: any) => c.name === "Smart Care")).toMatchObject({ imported: true, collection: "smart-care" });
        expect((await adminCall({ action: "import", key: nameKey("RKDK GROUP(2026-27)") })).body.connection.companies.find((c: any) => c.name === "RKDK GROUP(2026-27)")).toMatchObject({ collection: "rkdk" });
        const fresh = await adminCall({ action: "import", key: nameKey("Brand New Traders") });
        expect(fresh.body.madeVisible).toBe("brand_new_traders");
        expect((await world.db.collection("firms").findOne({ _id: world.firmId }))?.accessibleTallyCollections).toEqual(["rkdk", "brand_new_traders"]);

        // The connector writes into the old collection: its indexes are put right without a clash over the serial index.
        const start = await pushBody({ kind: "start", company: { name: "Smart Care", guid: nameKey("Smart Care") }, full: ["ledgers", "bills", "voucherGuids", "stockItems"], voucherRange: { from: "2024-04-01", to: "2025-03-31" } });
        expect(start.status).toBe(200);
        const sent = await pushBody({ kind: "vouchers", runId: start.body.runId, records: [voucher({ guid: "sc-1", voucherType: "Sales", voucherNumber: "1", date: "20240610" }), voucher({ guid: "sc-2", voucherType: "Sales", voucherNumber: "1", date: "20240611" })] });
        expect(sent.body).toMatchObject({ received: 2 });
        await pushBody({ kind: "voucherGuids", runId: start.body.runId, records: [{ guid: "sc-1" }, { guid: "sc-2" }] });
        expect((await pushBody({ kind: "complete", runId: start.body.runId, altMstId: 1, altVchId: 2 })).body).toMatchObject({ status: "completed" });
        const names = (await world.db.collection("smart-care").indexes()).map((i) => i.name).sort();
        expect(names).toEqual(["_id_", "company_date", "company_guid", "items.serial_numbers_1", "voucher_number"]);
        expect(await world.db.collection("smart-care").countDocuments({})).toBe(2); // the old bill was taken over, the second is new
        for (const name of ["rkdk", "smart-care", "brand_new_traders"]) await world.db.collection(name).drop().catch(() => undefined);
    });

    it("keeps one firm's connector out of another firm's collection, and out of anything that is not bills", async () => {
        await connectAndImport();
        const other = world.otherFirm.firmId;
        const otherToken = (await adminCall({ action: "generate-token" }, other)).body.token as string;
        await call(status, "POST", "/api/integrations/tally/status", { ...asConnector(otherToken), body: { companies: [{ name: "Zoel India", guid: "z1" }] } });
        const clash = await adminCall({ action: "import", key: nameKey("Zoel India"), collection: COLLECTION }, other);
        expect(clash.status).toBe(409);
        expect((await adminCall({ action: "import", key: nameKey("Zoel India"), collection: "users" }, other)).status).toBe(409);
        expect((await adminCall({ action: "import", key: nameKey("Zoel India"), collection: "Bad Name!" }, other)).status).toBe(400);
        expect((await adminCall({ action: "import", key: nameKey("Zoel India") }, other)).body.connection.companies[0]).toMatchObject({ collection: "zoel_india" });

        // The other firm's connector cannot start a run for a company of this firm, nor see its runs.
        expect((await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: [] }, otherToken)).status).toBe(409);
        const mine = await pushBody({ kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: [] });
        expect((await pushBody({ kind: "vouchers", runId: mine.body.runId, records: [voucher()] }, otherToken)).status).toBe(404);
        expect((await pushBody({ kind: "payslips", runId: mine.body.runId, records: [] })).status).toBe(400);
        expect((await pushBody({ kind: "vouchers", runId: mine.body.runId, records: new Array(501).fill({}) })).status).toBe(413);
        expect((await adminCall({ action: "import", key: "name:nobody" })).status).toBe(404);
        expect((await adminCall({ action: "format-disk" })).status).toBe(400);
        expect((await call(admin, "GET", "/api/master-admin/firms/nope/tally-connection", { token: world.master.token, params: { id: "nope" } })).status).toBe(400);
        expect((await adminCall({ action: "generate-token" }, new ObjectId())).status).toBe(404);
    });

    it("says so when Tally cannot be read, and clears it at the next good check-in", async () => {
        await connectAndImport();
        const down = await call(status, "POST", "/api/integrations/tally/status", { ...asConnector(), body: { companies: [], tallyProblem: "No company is open in TallyPrime." } });
        expect(down.body.keys).toEqual([]);
        expect(down.body.firms).toHaveLength(1);
        let view = (await call(admin, "GET", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.master.token, params: { id: String(world.firmId) } })).body;
        expect(view).toMatchObject({ tallyProblem: "No company is open in TallyPrime.", online: true });
        expect(view.companies[0].open).toBe(true); // the companies last reported stay as they were
        await checkIn();
        view = (await call(admin, "GET", `/api/master-admin/firms/${world.firmId}/tally-connection`, { token: world.master.token, params: { id: String(world.firmId) } })).body;
        expect(view.tallyProblem).toBe("");
    });
});

describe("the owner's connection on a single-firm install", () => {
    beforeEach(async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        useTestLicense();
        resetTallyConnectorCaches();
        invalidateAll();
        invalidateSettingsCache();
        setSetupCompleteCheck(async () => true); // about the connection, not the first-run gate
    });
    afterEach(() => {
        setSetupCompleteCheck(undefined);
        releaseTestLicense();
        delete process.env.SMARTCARE_EDITION;
        invalidateAll();
        invalidateSettingsCache();
    });

    it("lets the owner, and only the owner, connect Tally, and shows an imported company's collection to the team", async () => {
        const world = await seedWorld();
        await world.db.collection(COLLECTION).drop().catch(() => undefined);
        const boss = await mkUser(world.db, "owner", world.firmId);
        const endpoint = "/api/owner/settings/tally/connection";
        expect((await call(owner, "POST", endpoint, { token: world.admin.token, body: { action: "generate-token" } })).status).toBe(403);

        const made = await call(owner, "POST", endpoint, { token: boss.token, body: { action: "generate-token" } });
        expect(made.status).toBe(200);
        const connector = { headers: { authorization: `Bearer ${made.body.token}`, "user-agent": "tally-connector/1.26.0" } };
        expect((await call(status, "POST", "/api/integrations/tally/status", { ...connector, body: { companies: [{ name: LIVE, guid: "g1", booksFrom: "2025-04-01" }], mode: "tally" } })).status).toBe(200);

        // The owner had narrowed Tally Billing to one collection: an imported company joins that list.
        await writeSections({ tally: { collections: ["rkdk"] } });
        const chosen = await call(owner, "POST", endpoint, { token: boss.token, body: { action: "import", key: nameKey(LIVE) } });
        expect(chosen.status).toBe(200);
        expect((await readSettings()).tally?.collections).toEqual(["rkdk", COLLECTION]);

        const start = await call(push, "POST", "/api/integrations/tally/push", { ...connector, body: { kind: "start", company: { name: LIVE, guid: nameKey(LIVE) }, full: ["voucherGuids"], voucherRange: { from: "2025-04-01", to: "2025-06-30" } } });
        await call(push, "POST", "/api/integrations/tally/push", { ...connector, body: { kind: "vouchers", runId: start.body.runId, records: [voucher()] } });
        await call(push, "POST", "/api/integrations/tally/push", { ...connector, body: { kind: "voucherGuids", runId: start.body.runId, records: [{ guid: "guid-1" }] } });
        expect((await call(push, "POST", "/api/integrations/tally/push", { ...connector, body: { kind: "complete", runId: start.body.runId, altMstId: 1, altVchId: 2 } })).body.status).toBe("completed");

        const view = await call(owner, "GET", endpoint, { token: boss.token });
        expect(view.body.companies[0]).toMatchObject({ state: "synced", vouchers: 1, collection: COLLECTION });
        const found = await call(search, "GET", "/api/tally/billing-data?q=BT-777", { token: world.admin.token });
        expect(found.body.map((b: any) => b.voucher_number)).toEqual(["AC/101"]);
    });
});
