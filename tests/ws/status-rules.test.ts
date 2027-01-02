// The strict status rules of an RMA unit at the service level: which status may follow which, what is refused
// (and that a refusal changes nothing and uses no OTP or stock), Undo, Reopen, and the transport challan lock.
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCollectibleBreakdown } from "@/lib/utils/service-charges";
import { effectiveStatus, isTerminalStatus } from "@/lib/utils/service-status-rules";
import { anchorDoc, createRma, getRma, rejects, resetAll, rmaItem, seedFirm, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
});
afterEach(() => {
    vi.restoreAllMocks();
});

const OTP = "123456";
const CENTER = { serviceCenterName: "Zoel India" };
const COURIER = { mode: "courier" as const, courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };
const svc = () => import("@/lib/services/serviceRequest.service");
const challans = () => import("@/lib/services/transportChallan.service");

const rmaWith = (...serials: string[]) => createRma(w, serials.map((serial) => ({ serial, date: "2026-02-05" })));
const statusOf = async (rmaId: string, serial: string) => (await rmaItem(w, rmaId, serial)).status;
/** The history rows that name this unit, oldest first. */
const rowsOf = async (rmaId: string, serial: string) => (await getRma(w, rmaId)).statusUpdates.filter((u: any) => u.details?.item === serial);
const lastRow = async (rmaId: string, serial: string) => (await rowsOf(rmaId, serial)).at(-1);

/** Puts a customer OTP on the RMA for these units, old enough that a resend is not held back by the cooldown. */
async function plantOtp(rmaId: string, serials: string[], code = OTP) {
    await w.db.collection("serviceRequests").updateOne(
        { _id: new ObjectId(rmaId) },
        { $set: { pendingOtp: { code, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(Date.now() - 120_000), attempts: 0, resendCount: 1, serialNumbers: serials } } }
    );
}

/** One status change by hand, as the form sends it. A final status gets its OTP planted first. */
async function move(rmaId: string, serial: string, status: string, details: Record<string, any> = {}) {
    const final = isTerminalStatus(effectiveStatus(status as any, details));
    if (final) await plantOtp(rmaId, [serial]);
    return (await svc()).updateServiceRequestItemStatus(rmaId, serial, w.firmId, w.emp.id, status as any, details, final ? OTP : undefined, false);
}

/** Walks a unit through several statuses in turn. */
async function walk(rmaId: string, serial: string, ...statuses: string[]) {
    for (const status of statuses) {
        await move(rmaId, serial, status, status === "gone_for_service" ? CENTER : status === "rejected_for_service" ? { reason: "Physical damage" } : status === "same_day_replacement" ? { replacements: [{ oldSerial: serial, newSerial: `NEW-${serial}` }] } : {});
    }
}

/** The call is refused with exactly this status and message, and the RMA (its OTP included) is exactly as it was. */
async function refusedUnchanged(rmaId: string, call: () => Promise<unknown>, status: number, message: string) {
    const before = await getRma(w, rmaId);
    const error = await rejects(call());
    expect({ status: error.status, message: error.message }).toEqual({ status, message });
    expect(await getRma(w, rmaId)).toEqual(before);
    return error;
}

/** What a unit in each open status can be moved to, as the refusal of any other move lists it. */
const NEXT: Record<string, string> = {
    "In for Service": "In House Repair, Gone for Service, Same Day Replacement, Rejected for Service",
    "In House Repair": "Gone for Service, Closed, Same Day Replacement, Rejected for Service",
    "Gone for Service": "Back from Service, Same Day Replacement",
    "Back from Service": "Closed, Gone for Service, In House Repair, Same Day Replacement, Rejected for Service",
};
/** The refusal of a move the rules do not allow: what is wrong, then what the unit can be moved to instead. */
const notAllowed = (serial: string, from: string, to: string) => `${serial}: A unit that is ${from} cannot be moved to ${to}. It can be moved to: ${NEXT[from]}.`;

/** A manual change with the planted OTP passed along, so a refusal shows the OTP was not touched. */
const tryMove = (rmaId: string, serial: string, status: string, details: Record<string, any> = {}) => async () =>
    (await svc()).updateServiceRequestItemStatus(rmaId, serial, w.firmId, w.emp.id, status as any, details, OTP, false);
const tryBatch = (rmaId: string, updates: { serialNumber: string; newStatus: string; details: Record<string, any> }[], otp: string | undefined = OTP) => async () =>
    (await svc()).batchUpdateServiceRequestItemStatus(rmaId, w.firmId, w.emp.id, updates as any, otp, false);
const undo = async (rmaId: string, serial: string, reason = "Picked by mistake", actor: { id: string; role?: string } = w.emp) =>
    (await svc()).undoLastStatusChange(rmaId, serial, w.firmId, { id: actor.id, role: actor.role }, reason);

async function addStock(serialNumber = "STK-001") {
    const added = await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber, status: "available", addedAt: new Date(), currentChallanId: null });
    return added.insertedId.toString();
}
const stockDoc = (id: string) => w.db.collection("replacementStock").findOne({ _id: new ObjectId(id) }) as Promise<any>;

describe("allowed paths", () => {
    it("taken in -> in house repair -> closed with the customer's OTP", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair", { repairNotes: "Gas refill" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        const repair = await lastRow(rma.id, "A1001");
        expect(repair.status).toBe("in_house_repair");
        expect(repair.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "in_house_repair", requestedStatus: "in_house_repair", repairNotes: "Gas refill" });
        expect(String(repair.updatedByUserId)).toBe(w.emp.id);
        expect((await rmaItem(w, rma.id, "A1001")).closedAt).toBeUndefined();

        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 500 });
        const doc = await getRma(w, rma.id);
        const unit = await rmaItem(w, rma.id, "A1001");
        expect(unit.status).toBe("closed");
        expect(unit.closedAt).toBeInstanceOf(Date);
        expect(doc.status).toBe("closed");
        expect(doc.pendingOtp).toBeNull();
        expect(doc.finalChallanUrl).toBe("https://files.test/challan.pdf");
        const close = await lastRow(rma.id, "A1001");
        expect(close.status).toBe("closed");
        expect(close.details).toMatchObject({ item: "A1001", from: "in_house_repair", to: "closed", requestedStatus: "closed", totalAmount: 500 });
        expect((await rowsOf(rma.id, "A1001")).map((u: any) => u.status)).toEqual(["in_house_repair", "closed"]);
    });

    it("taken in -> gone for service by hand -> back from service -> closed", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, courierName: "DTDC", docketNumber: "D-1", outboundCourierCharge: 120 });
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        const gone = await lastRow(rma.id, "A1001");
        expect(gone.status).toBe("gone_for_service");
        expect(gone.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "gone_for_service", requestedStatus: "gone_for_service", serviceCenterName: "Zoel India", docketNumber: "D-1", outboundCourierCharge: 120 });

        await move(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 300 });
        expect((await getRma(w, rma.id)).status).toBe("back_from_service");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ item: "A1001", from: "gone_for_service", to: "back_from_service", requestedStatus: "back_from_service" });

        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect((await getRma(w, rma.id)).status).toBe("closed");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ item: "A1001", from: "back_from_service", to: "closed", requestedStatus: "closed" });
        expect((await rowsOf(rma.id, "A1001")).map((u: any) => u.status)).toEqual(["gone_for_service", "back_from_service", "closed"]);
    });

    it("a unit that came back can be sent again, taken in house, or rejected with a reason", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await walk(rma.id, "A1001", "gone_for_service", "back_from_service", "gone_for_service");
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        await walk(rma.id, "A1002", "gone_for_service", "back_from_service", "in_house_repair", "gone_for_service");
        expect((await rowsOf(rma.id, "A1002")).map((u: any) => `${u.details.from}>${u.details.to}`)).toEqual([
            "in_for_service>gone_for_service", "gone_for_service>back_from_service", "back_from_service>in_house_repair", "in_house_repair>gone_for_service",
        ]);
        await walk(rma.id, "A1003", "gone_for_service", "back_from_service", "rejected_for_service");
        const rejected = await rmaItem(w, rma.id, "A1003");
        expect(rejected.status).toBe("rejected_for_service");
        expect(rejected.closedAt).toBeInstanceOf(Date);
        expect((await lastRow(rma.id, "A1003")).details).toMatchObject({ from: "back_from_service", to: "rejected_for_service", reason: "Physical damage" });
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
    });

    it("a close with resolution 'replaced' straight from intake is accepted and stored as a same day replacement", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "closed", { resolution: "replaced", replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        const unit = await rmaItem(w, rma.id, "A1001");
        expect(unit.status).toBe("same_day_replacement");
        expect(unit.serialNumber).toBe("A1001");
        expect(unit.closedAt).toBeInstanceOf(Date);
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("same_day_replacement");
        expect(row.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "same_day_replacement", requestedStatus: "closed", closedAsReplaced: true, awaitingServiceCenterReturn: true, customerHandedOver: true });
        expect(row.details.replacements).toEqual([{ oldSerial: "A1001", newSerial: "B2002" }]);
        expect((await getRma(w, rma.id)).status).toBe("closed");
        expect(await anchorDoc(w, "B2002")).toMatchObject({ kind: "replacement", replacedFromKey: "A1001" });
    });

    it("a close with replacements but no resolution is also a same day replacement", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ from: "in_house_repair", to: "same_day_replacement", requestedStatus: "closed" });
    });

    it("a unit out at the service center (sent by hand) can be replaced for the customer", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", CENTER);
        await move(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("same_day_replacement");
        expect(row.details).toMatchObject({ item: "A1001", from: "gone_for_service", to: "same_day_replacement", requestedStatus: "same_day_replacement" });
        expect(row.details).not.toHaveProperty("closedAsReplaced");
    });
});

describe("refusals: the message, the status code, and nothing changes (the OTP is not used)", () => {
    it("closing straight from intake", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        const error = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "closed", { resolution: "repaired" }), 409, notAllowed("A1001", "In for Service", "Closed"));
        expect(error.extra.errors).toEqual([{ serialNumber: "A1001", code: "not_allowed", reason: notAllowed("A1001", "In for Service", "Closed") }]);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0, serialNumbers: ["A1001"] });
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(0);
    });

    it("the same status twice", async () => {
        const rma = await rmaWith("A1001");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_for_service"), 409, "A1001: The unit is already In for Service. Edit the existing entry to correct it.");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        const error = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair", { repairNotes: "again" }), 409, "A1001: The unit is already In House Repair. Edit the existing entry to correct it.");
        expect(error.extra.errors[0].code).toBe("same_status");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(1);
        await walk(rma.id, "A1001", "gone_for_service");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", CENTER), 409, "A1001: The unit is already Gone for Service. Edit the existing entry to correct it.");
    });

    it("any change from a final status: closed, rejected or replaced", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await walk(rma.id, "A1002", "rejected_for_service");
        await walk(rma.id, "A1003", "same_day_replacement");
        const finals: Array<[string, string, string]> = [["A1001", "closed", "Closed"], ["A1002", "rejected_for_service", "Rejected for Service"], ["A1003", "same_day_replacement", "Same Day Replacement"]];
        const detailsFor: Record<string, Record<string, any>> = {
            in_for_service: {}, in_house_repair: {}, gone_for_service: CENTER, back_from_service: {}, closed: { resolution: "repaired" },
            rejected_for_service: { reason: "Damaged" }, same_day_replacement: { replacements: [{ newSerial: "Z9009" }] },
        };
        await plantOtp(rma.id, ["A1001", "A1002", "A1003"]);
        for (const [serial, status, label] of finals) {
            for (const target of Object.keys(detailsFor)) {
                const message = target === status
                    ? `${serial}: The unit is already ${label}. Edit the existing entry to correct it.`
                    : `${serial}: The unit is ${label}, which is final.`;
                const error = await refusedUnchanged(rma.id, tryMove(rma.id, serial, target, detailsFor[target]), 409, message);
                expect(error.extra.errors[0].code).toBe(target === status ? "same_status" : "terminal");
            }
            expect(await statusOf(rma.id, serial)).toBe(status);
            expect(await rowsOf(rma.id, serial)).toHaveLength(serial === "A1001" ? 2 : 1);
        }
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("a unit that is gone for service can only come back or be replaced: not closed, repaired in house or rejected", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", CENTER);
        await plantOtp(rma.id, ["A1001"]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "closed", { resolution: "repaired" }), 409, notAllowed("A1001", "Gone for Service", "Closed"));
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair"), 409, notAllowed("A1001", "Gone for Service", "In House Repair"));
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "rejected_for_service", { reason: "x" }), 409, notAllowed("A1001", "Gone for Service", "Rejected for Service"));
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_for_service"), 409, notAllowed("A1001", "Gone for Service", "In for Service"));
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
    });

    it("back from service cannot be recorded for a unit that never went, and no unit goes back to 'in for service'", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "back_from_service"), 409, notAllowed("A1001", "In for Service", "Back from Service"));
        await move(rma.id, "A1002", "in_house_repair");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "back_from_service"), 409, notAllowed("A1002", "In House Repair", "Back from Service"));
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "in_for_service"), 409, notAllowed("A1002", "In House Repair", "In for Service"));
    });

    it("an unknown serial number (404)", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        const error = await refusedUnchanged(rma.id, tryMove(rma.id, "NOPE-1", "in_house_repair"), 404, "NOPE-1 is not on this service request.");
        expect(error.extra.errors[0].code).toBe("unknown_unit");
    });

    it("an unknown service request (404)", async () => {
        const error = await rejects(tryMove(new ObjectId().toString(), "A1001", "in_house_repair")());
        expect({ status: error.status, message: error.message }).toEqual({ status: 404, message: "Service request not found or access denied." });
    });

    it("another firm's service request (404), which stays untouched", async () => {
        const rma = await rmaWith("A1001");
        const other = await seedFirm("Firm B");
        const before = await getRma(w, rma.id);
        const error = await rejects((await svc()).updateServiceRequestItemStatus(rma.id, "A1001", other.firmId, other.emp.id, "in_house_repair", {}, undefined, false));
        expect({ status: error.status, message: error.message }).toEqual({ status: 404, message: "Service request not found or access denied." });
        expect(await getRma(w, rma.id)).toEqual(before);
    });

    it("a status that does not exist (400)", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        const error = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "finished"), 400, '"finished" is not a status.');
        expect(error.extra.errors[0].code).toBe("unknown_status");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "informationUpdated"), 400, '"informationUpdated" is not a status.');
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", ""), 400, '"" is not a status.');
    });

    it("gone for service without a service center (400)", async () => {
        const rma = await rmaWith("A1001");
        const error = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", { courierName: "DTDC" }), 400, "A1001: Choose the service center the unit is going to.");
        expect(error.extra.errors[0].code).toBe("invalid_details");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", { serviceCenterName: "   " }), 400, "A1001: Choose the service center the unit is going to.");
    });

    it("negative or non-numeric amounts (400)", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1002", "in_house_repair");
        await plantOtp(rma.id, ["A1002"]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: -5 }), 400, "A1001: Courier charge must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: "12abc" }), 400, "A1001: Courier charge must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair", { repairCost: "-1" }), 400, "A1001: Repair cost must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { totalAmount: "abc" }), 400, "A1002: Total amount must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { amountCollectedNow: -100 }), 400, "A1002: Amount collected must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { otherCharges: Number.NaN }), 400, "A1002: Other charges must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { customerPayableCharge: { $gt: 0 } }), 400, "A1002: Payable charge must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { partsAndServices: [{ name: "PCB", cost: "free" }] }), 400, "A1002: Each part or service cost must be a number that is zero or more.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "closed", { partsAndServices: "PCB" }), 400, "A1002: Parts and service charges must be a list.");
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect((await getRma(w, rma.id)).payments ?? []).toHaveLength(0);
    });

    it("blank amounts and amounts typed as text are accepted", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: " 150 ", repairCost: "" });
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(150);
    });

    it("missing details (400)", async () => {
        const rma = await rmaWith("A1001");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair", null as any), 400, "A1001: The details of the update are missing.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair", [] as any), 400, "A1001: The details of the update are missing.");
    });

    it("a same day replacement without a new serial number or a stock unit (400)", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        const message = "A1001: Choose the replacement unit from stock, or enter its serial number.";
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", {}), 400, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "  " }] }), 400, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacementStockId: "" }), 400, message);
        // A close marked "replaced" is a replacement too, so it needs the same.
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "closed", { resolution: "replaced" }), 400, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "A1001" }] }), 400, "A1001: The replacement unit cannot have the same serial number as the unit it replaces.");
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("a rejection without a reason (400); a reason, notes or remarks is enough", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await plantOtp(rma.id, ["A1001"]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "rejected_for_service", {}), 400, "A1001: Give the reason the unit is rejected.");
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "rejected_for_service", { reason: " ", notes: "" }), 400, "A1001: Give the reason the unit is rejected.");
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        await move(rma.id, "A1001", "rejected_for_service", { reason: "Burnt board" });
        await move(rma.id, "A1002", "rejected_for_service", { notes: "Water damage" });
        await move(rma.id, "A1003", "rejected_for_service", { remarks: "Out of warranty, customer declined" });
        for (const serial of ["A1001", "A1002", "A1003"]) expect(await statusOf(rma.id, serial)).toBe("rejected_for_service");
    });

    it("two changes for the same unit in one update (400)", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const error = await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [
                { serialNumber: "A1001", newStatus: "in_house_repair", details: {} },
                { serialNumber: "A1002", newStatus: "in_house_repair", details: {} },
                { serialNumber: "A1001", newStatus: "gone_for_service", details: CENTER },
            ]),
            400,
            "A1001 has more than one change in this update. Keep one."
        );
        expect(error.extra.errors).toEqual([{ serialNumber: "A1001", code: "duplicate_unit", reason: "A1001 has more than one change in this update. Keep one." }]);
        // The same unit named with stray spaces is still the same unit.
        await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }, { serialNumber: " A1001 ", newStatus: "in_house_repair", details: {} }]),
            400,
            " A1001  has more than one change in this update. Keep one."
        );
    });
});

describe("a batch is all or nothing", () => {
    it("one refused change saves nothing for the valid ones either", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await move(rma.id, "A1003", "in_house_repair");
        await plantOtp(rma.id, ["A1002", "A1003"]);
        const error = await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [
                { serialNumber: "A1001", newStatus: "in_house_repair", details: { repairNotes: "ok" } },
                { serialNumber: "A1003", newStatus: "closed", details: { resolution: "repaired", amountCollectedNow: 250 } },
                { serialNumber: "A1002", newStatus: "closed", details: { resolution: "repaired" } },
            ]),
            409,
            notAllowed("A1002", "In for Service", "Closed")
        );
        expect(error.extra.errors).toHaveLength(1);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await statusOf(rma.id, "A1003")).toBe("in_house_repair");
        expect((await getRma(w, rma.id)).payments ?? []).toHaveLength(0);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("every problem is reported, and an unknown unit makes it a 404", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const error = await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [
                { serialNumber: "A1001", newStatus: "gone_for_service", details: {} },
                { serialNumber: "GHOST", newStatus: "in_house_repair", details: {} },
                { serialNumber: "A1002", newStatus: "back_from_service", details: {} },
            ]),
            404,
            `A1001: Choose the service center the unit is going to. GHOST is not on this service request. ${notAllowed("A1002", "In for Service", "Back from Service")}`
        );
        expect(error.extra.errors.map((e: any) => e.code)).toEqual(["invalid_details", "unknown_unit", "not_allowed"]);
    });

    it("a valid batch moves every unit and writes one row each", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await tryBatch(rma.id, [
            { serialNumber: "A1001", newStatus: "in_house_repair", details: {} },
            { serialNumber: "A1002", newStatus: "gone_for_service", details: CENTER },
        ], undefined)();
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect(await statusOf(rma.id, "A1002")).toBe("gone_for_service");
        expect(await statusOf(rma.id, "A1003")).toBe("in_for_service");
        const doc = await getRma(w, rma.id);
        expect(doc.statusUpdates.slice(1).map((u: any) => [u.details.item, u.details.from, u.details.to, u.details.requestedStatus])).toEqual([
            ["A1001", "in_for_service", "in_house_repair", "in_house_repair"],
            ["A1002", "in_for_service", "gone_for_service", "gone_for_service"],
        ]);
        expect(doc.status).toBe("in_house_repair");
    });
});

describe("OTP", () => {
    it("is required for every final status, and a wrong one closes nothing", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        const s = await svc();
        for (const [status, details] of [["closed", {}], ["rejected_for_service", { reason: "x" }], ["same_day_replacement", { replacements: [{ newSerial: "B2002" }] }]] as const) {
            await refusedUnchanged(rma.id, () => s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, status, details, undefined, false), 400, "An OTP is required to set a final status.");
        }
        const wrong = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", {}, "654321", false));
        expect({ status: wrong.status, message: wrong.message }).toEqual({ status: 400, message: "Invalid OTP." });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(1);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 1 });
        // The right code still works after a wrong guess.
        await s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", {}, OTP, false);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
    });

    it("is not needed, and not used, for a status that is not final", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        await (await svc()).updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "in_house_repair", {}, undefined, false);
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("that has expired closes nothing (400)", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "pendingOtp.expiry": new Date(Date.now() - 1000) } });
        const error = await rejects(tryMove(rma.id, "A1001", "closed", { amountCollectedNow: 100 })());
        expect({ status: error.status, message: error.message }).toEqual({ status: 400, message: "The OTP has expired. Please send a new one." });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(1);
        expect((await getRma(w, rma.id)).payments ?? []).toHaveLength(0);
    });

    it("covers only the units that become final: another unit can move in the same batch without being on it", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        await tryBatch(rma.id, [
            { serialNumber: "A1001", newStatus: "closed", details: { resolution: "repaired" } },
            { serialNumber: "A1002", newStatus: "gone_for_service", details: CENTER },
        ])();
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect(await statusOf(rma.id, "A1002")).toBe("gone_for_service");
        const doc = await getRma(w, rma.id);
        expect(doc.pendingOtp).toBeNull();
        expect(doc.status).toBe("gone_for_service");
    });

    it("sent for three units closes two of them", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        for (const serial of ["A1001", "A1002", "A1003"]) await move(rma.id, serial, "in_house_repair");
        const s = await svc();
        expect(await s.generateAndSendOtp(rma.id, w.firmId, ["A1003", "A1001", "A1002"])).toBe(true);
        const pending = (await getRma(w, rma.id)).pendingOtp;
        expect(pending.serialNumbers).toEqual(["A1001", "A1002", "A1003"]);
        expect(pending.code).toMatch(/^\d{6}$/);

        await s.batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [
            { serialNumber: "A1001", newStatus: "closed", details: { resolution: "repaired" } },
            { serialNumber: "A1002", newStatus: "closed", details: { resolution: "repaired" } },
        ], pending.code, false);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect(await statusOf(rma.id, "A1002")).toBe("closed");
        expect(await statusOf(rma.id, "A1003")).toBe("in_house_repair");
        const doc = await getRma(w, rma.id);
        expect(doc.pendingOtp).toBeNull();
        expect(doc.status).toBe("in_house_repair");
        expect(doc.finalChallanUrl).toBe("https://files.test/challan.pdf");
        // The code is gone: the third unit needs a new one.
        const again = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1003", w.firmId, w.emp.id, "closed", {}, pending.code, false));
        expect({ status: again.status, message: again.message }).toEqual({ status: 400, message: "No OTP was found for this request. Please send one first." });
        expect(await statusOf(rma.id, "A1003")).toBe("in_house_repair");
    });

    it("does not close a unit it was not sent for", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1002", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        const s = await svc();
        const mismatch = { status: 400, message: "OTP mismatch. This OTP was intended for a different set of items." };

        const single = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1002", w.firmId, w.emp.id, "closed", { amountCollectedNow: 100 }, OTP, false));
        expect({ status: single.status, message: single.message }).toEqual(mismatch);
        const both = await rejects(s.batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [
            { serialNumber: "A1001", newStatus: "closed", details: {} },
            { serialNumber: "A1002", newStatus: "closed", details: {} },
        ], OTP, false));
        expect({ status: both.status, message: both.message }).toEqual(mismatch);

        const doc = await getRma(w, rma.id);
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect(await statusOf(rma.id, "A1002")).toBe("in_house_repair");
        expect(doc.statusUpdates.filter((u: any) => u.status === "closed")).toHaveLength(0);
        expect(doc.payments ?? []).toHaveLength(0);
        expect(doc.pendingOtp).toMatchObject({ code: OTP, serialNumbers: ["A1001"] });
        // The unit it was sent for still closes with it.
        await s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", {}, OTP, false);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect(await statusOf(rma.id, "A1002")).toBe("in_house_repair");
    });

    it("is not sent for a unit that is already final (409) or not on the RMA (404)", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003", "A1004");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await walk(rma.id, "A1002", "rejected_for_service");
        await walk(rma.id, "A1003", "same_day_replacement");
        const s = await svc();
        const send = (serials: string[]) => () => s.generateAndSendOtp(rma.id, w.firmId, serials);
        await refusedUnchanged(rma.id, send(["A1001"]), 409, "A1001 is already Closed. No OTP is needed for it.");
        await refusedUnchanged(rma.id, send(["A1004", "A1002"]), 409, "A1002 is already Rejected for Service. No OTP is needed for it.");
        await refusedUnchanged(rma.id, send(["A1003"]), 409, "A1003 is already Same Day Replacement. No OTP is needed for it.");
        await refusedUnchanged(rma.id, send(["A1004", "NOPE-1"]), 404, "NOPE-1 is not on this service request.");
        expect((await getRma(w, rma.id)).pendingOtp).toBeNull();
        expect(await s.generateAndSendOtp(rma.id, w.firmId, ["A1004"])).toBe(true);
        expect((await getRma(w, rma.id)).pendingOtp.serialNumbers).toEqual(["A1004"]);
    });
});

describe("payment collected while closing", () => {
    it("a single close with an amount records one payment", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        await tryBatch(rma.id, [{ serialNumber: "A1001", newStatus: "closed", details: { resolution: "repaired", totalAmount: 800, amountCollectedNow: 500, paymentMode: "upi", paymentReference: "UPI-77" } }])();
        const doc = await getRma(w, rma.id);
        expect(doc.payments).toHaveLength(1);
        expect(doc.payments[0]).toMatchObject({ amount: 500, paymentMode: "upi", paymentReference: "UPI-77", notes: "Collected on close" });
        expect(String(doc.payments[0].collectedByUserId)).toBe(w.emp.id);
        expect(doc.payments[0].collectedAt).toEqual((await lastRow(rma.id, "A1001")).updatedAt);
        expect(getCollectibleBreakdown(doc)).toMatchObject({ serviceCharge: 800, amountDue: 800, amountCollected: 500, balanceDue: 300 });
    });

    it("the single-unit call records the payment too, cash by default", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { totalAmount: 400, amountCollectedNow: "400" });
        const doc = await getRma(w, rma.id);
        expect(doc.payments).toHaveLength(1);
        expect(doc.payments[0]).toMatchObject({ amount: 400, paymentMode: "cash" });
        expect(getCollectibleBreakdown(doc)).toMatchObject({ amountDue: 400, amountCollected: 400, balanceDue: 0 });
    });

    it("two units closed in one batch, each with an amount, give two payments", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        for (const serial of ["A1001", "A1002", "A1003"]) await move(rma.id, serial, "in_house_repair");
        await plantOtp(rma.id, ["A1001", "A1002", "A1003"]);
        await tryBatch(rma.id, [
            { serialNumber: "A1001", newStatus: "closed", details: { totalAmount: 400, amountCollectedNow: 300, paymentMode: "cash" } },
            { serialNumber: "A1002", newStatus: "closed", details: { totalAmount: 200, amountCollectedNow: 200, paymentMode: "upi" } },
            { serialNumber: "A1003", newStatus: "closed", details: { totalAmount: 100, amountCollectedNow: 0 } },
        ])();
        const doc = await getRma(w, rma.id);
        expect(doc.payments.map((p: any) => [p.amount, p.paymentMode])).toEqual([[300, "cash"], [200, "upi"]]);
        expect(getCollectibleBreakdown(doc)).toMatchObject({ serviceCharge: 700, amountDue: 700, amountCollected: 500, balanceDue: 200 });
        expect(doc.status).toBe("closed");
    });

    it("a close without an amount records no payment", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        expect((await getRma(w, rma.id)).payments ?? []).toHaveLength(0);
    });
});

describe("replacement stock", () => {
    it("a replacement from stock marks the stock unit used for this RMA", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        const stock = await stockDoc(stockId);
        expect(stock.status).toBe("used");
        expect(String(stock.serviceRequestId)).toBe(rma.id);
        expect(stock.originalSerialNumber).toBe("A1001");
        expect(stock.usedAt).toBeInstanceOf(Date);
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("same_day_replacement");
        expect(row.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "same_day_replacement", replacementStockId: stockId });
        expect(row.details.replacements).toEqual([{ oldSerial: "A1001", newSerial: "STK-001" }]);
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
    });

    it("the stock unit stays available when the rules refuse the change", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const stockId = await addStock("STK-001");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await plantOtp(rma.id, ["A1001", "A1002"]);
        // The unit is already final.
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId }), 409, "A1001: The unit is Closed, which is final.");
        expect(await stockDoc(stockId)).toMatchObject({ status: "available", currentChallanId: null });
        // A valid replacement in the same batch as a refused change.
        await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [
                { serialNumber: "A1002", newStatus: "same_day_replacement", details: { replacementStockId: stockId } },
                { serialNumber: "A1001", newStatus: "in_house_repair", details: {} },
            ]),
            409,
            "A1001: The unit is Closed, which is final."
        );
        const stock = await stockDoc(stockId);
        expect(stock.status).toBe("available");
        expect(stock).not.toHaveProperty("serviceRequestId");
        expect(stock).not.toHaveProperty("usedAt");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
    });

    it("the stock unit stays available when the OTP is wrong or missing", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await plantOtp(rma.id, ["A1001"]);
        const s = await svc();
        const wrong = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "same_day_replacement", { replacementStockId: stockId }, "000000", false));
        expect({ status: wrong.status, message: wrong.message }).toEqual({ status: 400, message: "Invalid OTP." });
        const missing = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "same_day_replacement", { replacementStockId: stockId }, undefined, false));
        expect(missing.message).toBe("An OTP is required to set a final status.");
        expect((await stockDoc(stockId)).status).toBe("available");
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(0);
    });

    const GONE = "That replacement unit is no longer available. Pick another one.";
    const fromStock = (serialNumber: string, stockId: unknown) => ({ serialNumber, newStatus: "same_day_replacement", details: { replacementStockId: stockId } as Record<string, any> });
    const dryRun = (rmaId: string, updates: any[]) => async () => (await svc()).checkServiceRequestStatusChanges(rmaId, w.firmId, updates);

    it("a stock unit that is already used is refused before the OTP is used (409), in the dry run and in the real update", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const stockId = await addStock("STK-001");
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        await plantOtp(rma.id, ["A1002"]);

        const dry = await refusedUnchanged(rma.id, dryRun(rma.id, [fromStock("A1002", stockId)]), 409, GONE);
        expect(dry.extra.errors).toEqual([{ serialNumber: "A1002", code: "stock_unavailable", reason: GONE }]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1002", "same_day_replacement", { replacementStockId: stockId }), 409, GONE);

        // The customer's OTP is still there, unused: it closes the unit once another unit is picked.
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0, serialNumbers: ["A1002"] });
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
        expect(await rowsOf(rma.id, "A1002")).toHaveLength(0);
        const stock = await stockDoc(stockId);
        expect(stock.status).toBe("used");
        expect(stock.originalSerialNumber).toBe("A1001");

        const other = await addStock("STK-002");
        await tryMove(rma.id, "A1002", "same_day_replacement", { replacementStockId: other })();
        expect(await statusOf(rma.id, "A1002")).toBe("same_day_replacement");
        expect((await stockDoc(other)).status).toBe("used");
    });

    it("a stock unit that is away on a transport challan, unrepaired, another firm's or deleted is refused the same way", async () => {
        const rma = await rmaWith("A1001");
        const away = await addStock("STK-AWAY");
        await w.db.collection("replacementStock").updateOne({ _id: new ObjectId(away) }, { $set: { currentChallanId: new ObjectId() } });
        const unrepaired = await addStock("STK-BAD");
        await w.db.collection("replacementStock").updateOne({ _id: new ObjectId(unrepaired) }, { $set: { status: "unrepaired" } });
        const other = await seedFirm("Firm B");
        const foreign = (await other.db.collection("replacementStock").insertOne({ firmId: other.firmOid, productName: "Split AC", serialNumber: "STK-B", status: "available", addedAt: new Date(), currentChallanId: null })).insertedId.toString();
        const deleted = new ObjectId().toString();
        await plantOtp(rma.id, ["A1001"]);

        for (const stockId of [away, unrepaired, foreign, deleted]) {
            await refusedUnchanged(rma.id, dryRun(rma.id, [fromStock("A1001", stockId)]), 409, GONE);
            await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId }), 409, GONE);
        }
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect(await stockDoc(foreign)).toMatchObject({ status: "available" });
        expect(await stockDoc(foreign)).not.toHaveProperty("serviceRequestId");
        expect(await stockDoc(away)).toMatchObject({ status: "available" });
        expect(await stockDoc(unrepaired)).toMatchObject({ status: "unrepaired" });
    });

    it("a stock id that is not an id is refused (400) and the OTP is not used", async () => {
        const rma = await rmaWith("A1001");
        await plantOtp(rma.id, ["A1001"]);
        const message = "A1001: The replacement unit chosen from stock is not valid. Choose it again.";
        for (const bad of ["not-an-id", "12345", { $ne: null }, 42]) {
            const error = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "same_day_replacement", { replacementStockId: bad }), 400, message);
            expect(error.extra.errors).toEqual([{ serialNumber: "A1001", code: "invalid_details", reason: message }]);
            await refusedUnchanged(rma.id, dryRun(rma.id, [fromStock("A1001", bad)]), 400, message);
        }
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("the same stock unit picked for two units of one batch is refused (400), naming both units", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        const stockId = await addStock("STK-001");
        await plantOtp(rma.id, ["A1001", "A1002", "A1003"]);
        const message = "The same replacement unit is chosen for A1001 and A1003. Pick a different unit for one of them.";
        const updates = [fromStock("A1001", stockId), { serialNumber: "A1002", newStatus: "in_house_repair", details: {} }, fromStock("A1003", stockId)];
        await refusedUnchanged(rma.id, dryRun(rma.id, updates), 400, message);
        await refusedUnchanged(rma.id, tryBatch(rma.id, updates), 400, message);
        // Also when one of them is a close that names the unit.
        await refusedUnchanged(rma.id, tryBatch(rma.id, [fromStock("A1001", stockId), { serialNumber: "A1003", newStatus: "closed", details: { replacementStockId: stockId } }]), 400, message);
        expect(await stockDoc(stockId)).toMatchObject({ status: "available" });
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        for (const serial of ["A1001", "A1002", "A1003"]) expect(await statusOf(rma.id, serial)).toBe("in_for_service");
    });

    it("with the stock module switched off a replacement from stock is refused before the OTP is used", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await plantOtp(rma.id, ["A1001"]);
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        const previous = process.env.ENTITLEMENTS_ENFORCEMENT;
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { stock: false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["stock"], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        invalidateAll();
        try {
            const before = await getRma(w, rma.id);
            for (const call of [dryRun(rma.id, [fromStock("A1001", stockId)]), tryMove(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId })]) {
                const error = await rejects(call());
                expect({ status: error.status, code: error.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
            }
            expect(await getRma(w, rma.id)).toEqual(before);
            expect(before.pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
            expect(await stockDoc(stockId)).toMatchObject({ status: "available" });
            // A replacement with a typed serial does not need the stock module.
            await tryMove(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] })();
            expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
        } finally {
            if (previous === undefined) delete process.env.ENTITLEMENTS_ENFORCEMENT;
            else process.env.ENTITLEMENTS_ENFORCEMENT = previous;
            invalidateAll();
        }
    });

    it("a close that only names a stock unit is a replacement: accepted from intake and stored as a same day replacement", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const first = await addStock("STK-001");
        const second = await addStock("STK-002");
        await move(rma.id, "A1001", "closed", { replacementStockId: first });
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("same_day_replacement");
        expect(row.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "same_day_replacement", requestedStatus: "closed", replacementStockId: first, closedAsReplaced: true, awaitingServiceCenterReturn: true, customerHandedOver: true });
        expect(row.details.replacements).toEqual([{ oldSerial: "A1001", newSerial: "STK-001" }]);
        expect(await stockDoc(first)).toMatchObject({ status: "used", originalSerialNumber: "A1001" });

        // The same from an in-house repair: it is not stored as a plain close with the stock unit used up.
        await move(rma.id, "A1002", "in_house_repair");
        await move(rma.id, "A1002", "closed", { replacementStockId: second });
        expect(await statusOf(rma.id, "A1002")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "A1002")).details).toMatchObject({ from: "in_house_repair", to: "same_day_replacement", requestedStatus: "closed", closedAsReplaced: true });
        expect((await getRma(w, rma.id)).status).toBe("closed");
    });

    it("two replacements from stock in one batch: when the second unit is taken by someone else meanwhile, the first goes back to the shelf", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const first = await addStock("STK-001");
        const second = await addStock("STK-002");
        await plantOtp(rma.id, ["A1001", "A1002"]);
        // The check before the OTP finds both on the shelf; the second is gone by the time it is taken.
        const stock = await import("@/lib/services/replacementStock.service");
        const take = stock.markReplacementStockAsUsed;
        const spy = vi.spyOn(stock, "markReplacementStockAsUsed").mockImplementation(async (stockItemId, ...rest) => {
            if (stockItemId === second) {
                await w.db.collection("replacementStock").updateOne({ _id: new ObjectId(second) }, { $set: { status: "used", usedInOnSiteRequestId: new ObjectId() } });
            }
            return take(stockItemId, ...rest);
        });

        const error = await rejects(tryBatch(rma.id, [fromStock("A1001", first), fromStock("A1002", second)])());
        expect(spy).toHaveBeenCalledTimes(2);
        expect({ status: error.status, message: error.message }).toEqual({ status: 409, message: GONE });
        expect(error.extra.errors).toEqual([{ serialNumber: "A1002", code: "stock_unavailable", reason: GONE }]);

        const released = await stockDoc(first);
        expect(released.status).toBe("available");
        expect(released).not.toHaveProperty("serviceRequestId");
        expect(released).not.toHaveProperty("originalSerialNumber");
        expect(released).not.toHaveProperty("usedAt");
        expect((await stockDoc(second)).serviceRequestId).toBeUndefined();
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
        expect((await getRma(w, rma.id)).statusUpdates.filter((u: any) => u.status === "same_day_replacement")).toHaveLength(0);

        // The first unit can be handed out again.
        spy.mockRestore();
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: first });
        expect((await stockDoc(first)).status).toBe("used");
    });
});

describe("undo", () => {
    it("of an in house repair puts the unit back as taken in and keeps the entry, marked as undone", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair", { repairCost: 250 });
        const entry = await lastRow(rma.id, "A1001");
        const result = await undo(rma.id, "A1001", "  Picked the wrong unit ");
        expect(result).toEqual({ serialNumber: "A1001", undoneStatus: "in_house_repair", restoredStatus: "in_for_service", reopened: false });

        const doc = await getRma(w, rma.id);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
        expect(doc.status).toBe("in_for_service");
        const undone = doc.statusUpdates.find((u: any) => String(u._id) === String(entry._id));
        expect(undone.status).toBe("in_house_repair");
        expect(undone.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "in_house_repair", repairCost: 250, reversed: true, voided: true, reversalReason: "Picked the wrong unit" });
        expect(undone.details.reversedAt).toBeInstanceOf(Date);
        expect(String(undone.details.reversedByUserId)).toBe(w.emp.id);

        const note = doc.statusUpdates.at(-1);
        expect(note.status).toBe("informationUpdated");
        expect(String(note.updatedByUserId)).toBe(w.emp.id);
        expect(note.details).toEqual({
            item: "A1001",
            note: "Undone: A1001 was In House Repair and is In for Service again.",
            changes: "Undone: A1001 was In House Repair and is In for Service again.",
            undoReason: "Picked the wrong unit",
            undoOfUpdateId: String(entry._id),
            undoneStatus: "in_house_repair",
            restoredStatus: "in_for_service",
        });
        expect(doc.statusUpdates).toHaveLength(3);
    });

    it("of a gone for service entry takes its courier charge off the customer's bill", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, courierName: "DTDC", docketNumber: "D-1", outboundCourierCharge: 150 });
        const before = getCollectibleBreakdown(await getRma(w, rma.id));
        expect(before).toMatchObject({ courierCharge: 150, amountDue: 150, balanceDue: 150 });
        expect(before.docketOutbound).toEqual([{ serial: "A1001", docketNumber: "D-1", courierName: "DTDC", outboundCourierCharge: 150 }]);

        await undo(rma.id, "A1001", "Never dispatched");
        const after = getCollectibleBreakdown(await getRma(w, rma.id));
        expect(after).toMatchObject({ courierCharge: 0, amountDue: 0, balanceDue: 0 });
        expect(after.docketOutbound).toEqual([]);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
    });

    it("of a back from service entry takes its service and return courier charges off the bill; the dispatch charge stays", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: 150 });
        await move(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 80 });
        expect(getCollectibleBreakdown(await getRma(w, rma.id))).toMatchObject({ serviceCharge: 300, courierCharge: 230, amountDue: 530 });
        expect(await undo(rma.id, "A1001", "Not back yet")).toMatchObject({ undoneStatus: "back_from_service", restoredStatus: "gone_for_service", reopened: false });
        const after = getCollectibleBreakdown(await getRma(w, rma.id));
        expect(after).toMatchObject({ serviceCharge: 0, courierCharge: 150, amountDue: 150 });
        expect(after.returnDetails).toEqual([]);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
    });

    it("needs a reason (400)", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001", ""), 400, "Give the reason for undoing this status.");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001", "   "), 400, "Give the reason for undoing this status.");
        const s = await svc();
        await refusedUnchanged(rma.id, () => s.undoLastStatusChange(rma.id, "A1001", w.firmId, { id: w.admin.id, role: "firmAdmin" }, undefined as any), 400, "Give the reason for undoing this status.");
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("is refused for a unit that is still as it was taken in (409), an unknown unit (404) and an unknown RMA (404)", async () => {
        const rma = await rmaWith("A1001");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001"), 409, "A1001 is as it was taken in. There is nothing to undo.");
        await refusedUnchanged(rma.id, () => undo(rma.id, "NOPE-1"), 404, "NOPE-1 is not on this service request.");
        const missing = await rejects(undo(new ObjectId().toString(), "A1001"));
        expect({ status: missing.status, message: missing.message }).toEqual({ status: 404, message: "Service request not found or access denied." });
    });

    it("goes back one status at a time, and stops at the intake", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "in_house_repair", "gone_for_service", "back_from_service");
        expect(await undo(rma.id, "A1001", "one")).toMatchObject({ undoneStatus: "back_from_service", restoredStatus: "gone_for_service", reopened: false });
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect(await undo(rma.id, "A1001", "two")).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_house_repair" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        expect(await undo(rma.id, "A1001", "three")).toMatchObject({ undoneStatus: "in_house_repair", restoredStatus: "in_for_service" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001", "four"), 409, "A1001 is as it was taken in. There is nothing to undo.");

        const rows = await rowsOf(rma.id, "A1001");
        const statusRows = rows.filter((u: any) => u.status !== "informationUpdated");
        expect(statusRows.map((u: any) => [u.status, u.details.reversed, u.details.reversalReason])).toEqual([
            ["in_house_repair", true, "three"], ["gone_for_service", true, "two"], ["back_from_service", true, "one"],
        ]);
        const notes = rows.filter((u: any) => u.status === "informationUpdated");
        expect(notes.map((u: any) => u.details.undoOfUpdateId)).toEqual([String(statusRows[2]._id), String(statusRows[1]._id), String(statusRows[0]._id)]);
    });

    it("after an undo a new status can be recorded, the same one included", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair", { repairNotes: "first" });
        await undo(rma.id, "A1001");
        await move(rma.id, "A1001", "in_house_repair", { repairNotes: "second" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        const rows = (await rowsOf(rma.id, "A1001")).filter((u: any) => u.status === "in_house_repair");
        expect(rows.map((u: any) => [u.details.repairNotes, u.details.reversed === true, u.details.from])).toEqual([["first", true, "in_for_service"], ["second", false, "in_for_service"]]);

        await undo(rma.id, "A1001", "again");
        await move(rma.id, "A1001", "gone_for_service", CENTER);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ from: "in_for_service", to: "gone_for_service" });
        // Undo now takes back the newest live entry, not one that was already undone.
        expect(await undo(rma.id, "A1001", "third")).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_for_service" });
    });

    it("of one unit leaves the other units and their entries alone", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1002", "gone_for_service", { ...CENTER, outboundCourierCharge: 90 });
        await undo(rma.id, "A1001");
        expect(await statusOf(rma.id, "A1002")).toBe("gone_for_service");
        expect((await rowsOf(rma.id, "A1002"))[0].details).not.toHaveProperty("reversed");
        const doc = await getRma(w, rma.id);
        expect(doc.status).toBe("gone_for_service");
        expect(getCollectibleBreakdown(doc).courierCharge).toBe(90);
    });

    it("an undone entry can no longer be edited (409)", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: 150 });
        const entry = await lastRow(rma.id, "A1001");
        await undo(rma.id, "A1001");
        const s = await svc();
        await refusedUnchanged(
            rma.id,
            () => s.editStatusUpdateDetails(rma.id, String(entry._id), w.firmId, w.admin.id, { ...CENTER, item: "A1001", outboundCourierCharge: 999 }),
            409,
            "This entry was undone and can no longer be edited."
        );
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(0);
    });

    it("a live entry can still be edited", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", { ...CENTER, outboundCourierCharge: 150 });
        const entry = await lastRow(rma.id, "A1001");
        await (await svc()).editStatusUpdateDetails(rma.id, String(entry._id), w.firmId, w.admin.id, { ...entry.details, outboundCourierCharge: 180 });
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(180);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
    });
});

describe("reopen (undo of a final status)", () => {
    it("is refused for an employee (403) and changes nothing", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await walk(rma.id, "A1002", "rejected_for_service");
        await walk(rma.id, "A1003", "same_day_replacement");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001", "Customer came back", w.emp), 403, "Only a firm admin can reopen a unit that is Closed.");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1002", "Customer came back", w.emp), 403, "Only a firm admin can reopen a unit that is Rejected for Service.");
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1003", "Customer came back", w.emp), 403, "Only a firm admin can reopen a unit that is Same Day Replacement.");
        expect((await getRma(w, rma.id)).status).toBe("closed");
    });

    it("by a firm admin returns the unit to the status before the close, with no closing date, charges or delivery challan", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 700, otherCharges: 50 });
        const closeRow = await lastRow(rma.id, "A1001");
        const closedDoc = await getRma(w, rma.id);
        expect(closedDoc.status).toBe("closed");
        expect(closedDoc.finalChallanUrl).toBe("https://files.test/challan.pdf");
        expect(getCollectibleBreakdown(closedDoc)).toMatchObject({ serviceCharge: 700, otherCharges: 50, amountDue: 750 });

        const result = await undo(rma.id, "A1001", "Closed the wrong job", w.admin);
        expect(result).toEqual({ serialNumber: "A1001", undoneStatus: "closed", restoredStatus: "in_house_repair", reopened: true });
        const doc = await getRma(w, rma.id);
        const unit = await rmaItem(w, rma.id, "A1001");
        expect(unit.status).toBe("in_house_repair");
        expect(unit).not.toHaveProperty("closedAt");
        expect(doc.status).toBe("in_house_repair");
        expect(doc.finalChallanUrl ?? null).toBeNull();
        expect(getCollectibleBreakdown(doc)).toMatchObject({ serviceCharge: 0, otherCharges: 0, amountDue: 0 });
        const undone = doc.statusUpdates.find((u: any) => String(u._id) === String(closeRow._id));
        expect(undone.status).toBe("closed");
        expect(undone.details).toMatchObject({ reversed: true, voided: true, reversalReason: "Closed the wrong job", totalAmount: 700 });
        expect(String(undone.details.reversedByUserId)).toBe(w.admin.id);
        const note = doc.statusUpdates.at(-1);
        expect(note.status).toBe("informationUpdated");
        expect(note.details).toMatchObject({
            item: "A1001", note: "Reopened: A1001 was Closed and is In House Repair again.", undoReason: "Closed the wrong job",
            undoOfUpdateId: String(closeRow._id), undoneStatus: "closed", restoredStatus: "in_house_repair",
        });
    });

    it("the owner can reopen too", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        expect(await undo(rma.id, "A1001", "Owner override", { id: w.admin.id, role: "owner" })).toMatchObject({ reopened: true, restoredStatus: "in_house_repair" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("a replacement given while the unit was out (sent by hand) reopens as gone for service", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "gone_for_service", CENTER);
        await move(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect(await undo(rma.id, "A1001", "Replacement returned", w.admin)).toEqual({ serialNumber: "A1001", undoneStatus: "same_day_replacement", restoredStatus: "gone_for_service", reopened: true });
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        // And it can come back as usual.
        await move(rma.id, "A1001", "back_from_service");
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
    });

    it("a unit closed after coming back from service reopens as back from service", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "gone_for_service", "back_from_service", "closed");
        expect(await undo(rma.id, "A1001", "Not collected yet", w.admin)).toMatchObject({ restoredStatus: "back_from_service", reopened: true });
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        expect((await getRma(w, rma.id)).status).toBe("back_from_service");
    });

    it("a rejected unit reopens as it was taken in", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "rejected_for_service");
        expect(await undo(rma.id, "A1001", "Customer agreed to pay", w.admin)).toEqual({ serialNumber: "A1001", undoneStatus: "rejected_for_service", restoredStatus: "in_for_service", reopened: true });
        expect(await rmaItem(w, rma.id, "A1001")).not.toHaveProperty("closedAt");
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        expect((await getRma(w, rma.id)).statusUpdates.at(-1).details.note).toBe("Reopened: A1001 was Rejected for Service and is In for Service again.");
    });

    it("with another unit still final keeps the RMA open and the delivery challan in place", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await move(rma.id, "A1002", "in_house_repair");
        await move(rma.id, "A1002", "closed", { totalAmount: 300 });
        expect((await getRma(w, rma.id)).status).toBe("closed");
        await undo(rma.id, "A1002", "Still under test", w.admin);
        const doc = await getRma(w, rma.id);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect((await rmaItem(w, rma.id, "A1001")).closedAt).toBeInstanceOf(Date);
        expect(await statusOf(rma.id, "A1002")).toBe("in_house_repair");
        expect(doc.status).toBe("in_house_repair");
        expect(doc.finalChallanUrl).toMatch(/^https:\/\/files\.test\/challan\.pdf\?v=\d+$/);
        expect(getCollectibleBreakdown(doc).serviceCharge).toBe(0);
    });

    it("of a replacement from stock puts the stock unit back on the shelf and drops the serial link", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        expect((await stockDoc(stockId)).status).toBe("used");
        expect(await anchorDoc(w, "STK-001")).toMatchObject({ kind: "replacement", replacedFromKey: "A1001" });

        expect(await undo(rma.id, "A1001", "Customer kept the old unit", w.admin)).toEqual({ serialNumber: "A1001", undoneStatus: "same_day_replacement", restoredStatus: "in_for_service", reopened: true });
        const stock = await stockDoc(stockId);
        expect(stock.status).toBe("available");
        expect(stock).not.toHaveProperty("serviceRequestId");
        expect(stock).not.toHaveProperty("usedAt");
        expect(stock).not.toHaveProperty("originalSerialNumber");
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        expect((await getRma(w, rma.id)).finalChallanUrl ?? null).toBeNull();
        expect(await anchorDoc(w, "STK-001")).toBeNull();

        // The same stock unit can be handed out again.
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        expect((await stockDoc(stockId)).status).toBe("used");
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
    });

    it("of a replacement with a typed serial drops the serial link", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "closed", { resolution: "replaced", replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect(await anchorDoc(w, "B2002")).toMatchObject({ kind: "replacement", replacedFromKey: "A1001" });
        await undo(rma.id, "A1001", "Wrong unit handed over", w.admin);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await anchorDoc(w, "B2002")).toBeNull();
    });

    it("a reopened unit can be closed again with a fresh OTP, and only the new close is billed", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { totalAmount: 700 });
        await undo(rma.id, "A1001", "Part was missing", w.admin);
        const s = await svc();

        // The first close used up its OTP.
        const noOtp = await rejects(s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", { totalAmount: 900 }, OTP, false));
        expect({ status: noOtp.status, message: noOtp.message }).toEqual({ status: 400, message: "No OTP was found for this request. Please send one first." });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");

        expect(await s.generateAndSendOtp(rma.id, w.firmId, ["A1001"])).toBe(true);
        const fresh = (await getRma(w, rma.id)).pendingOtp.code;
        await s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", { totalAmount: 900 }, fresh, false);
        const doc = await getRma(w, rma.id);
        const unit = await rmaItem(w, rma.id, "A1001");
        expect(unit.status).toBe("closed");
        expect(unit.closedAt).toBeInstanceOf(Date);
        expect(doc.status).toBe("closed");
        expect(doc.finalChallanUrl).toBe("https://files.test/challan.pdf");
        const closes = doc.statusUpdates.filter((u: any) => u.status === "closed");
        expect(closes.map((u: any) => [u.details.totalAmount, u.details.reversed === true, u.details.from])).toEqual([[700, true, "in_house_repair"], [900, false, "in_house_repair"]]);
        expect(getCollectibleBreakdown(doc)).toMatchObject({ serviceCharge: 900, amountDue: 900 });
    });

    it("after a reopen an employee can undo the earlier, non-final status", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "in_house_repair", "closed");
        await undo(rma.id, "A1001", "Reopen", w.admin);
        expect(await undo(rma.id, "A1001", "Repair not started", w.emp)).toEqual({ serialNumber: "A1001", undoneStatus: "in_house_repair", restoredStatus: "in_for_service", reopened: false });
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
    });
});

describe("checkServiceRequestStatusChanges (the dry run before the OTP is asked for)", () => {
    it("says whether an OTP is needed and writes nothing", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1002", "in_house_repair");
        await plantOtp(rma.id, ["A1002"]);
        const before = await getRma(w, rma.id);
        const s = await svc();
        const check = (updates: any[]) => s.checkServiceRequestStatusChanges(rma.id, w.firmId, updates);

        expect(await check([{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }])).toEqual({ needsOtp: false });
        expect(await check([{ serialNumber: "A1001", newStatus: "gone_for_service", details: CENTER }])).toEqual({ needsOtp: false });
        expect(await check([{ serialNumber: "A1002", newStatus: "closed", details: { amountCollectedNow: 100 } }])).toEqual({ needsOtp: true });
        expect(await check([{ serialNumber: "A1001", newStatus: "rejected_for_service", details: { reason: "Burnt" } }])).toEqual({ needsOtp: true });
        expect(await check([{ serialNumber: "A1001", newStatus: "same_day_replacement", details: { replacements: [{ newSerial: "B2002" }] } }])).toEqual({ needsOtp: true });
        expect(await check([{ serialNumber: "A1001", newStatus: "closed", details: { resolution: "replaced", replacements: [{ newSerial: "B2002" }] } }])).toEqual({ needsOtp: true });
        expect(await check([
            { serialNumber: "A1001", newStatus: "in_house_repair", details: {} },
            { serialNumber: "A1002", newStatus: "closed", details: {} },
        ])).toEqual({ needsOtp: true });
        expect(await check([])).toEqual({ needsOtp: false });

        expect(await getRma(w, rma.id)).toEqual(before);
    });

    it("does not take replacement stock", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        expect(await (await svc()).checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "A1001", newStatus: "same_day_replacement", details: { replacementStockId: stockId } }])).toEqual({ needsOtp: true });
        expect((await stockDoc(stockId)).status).toBe("available");
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
    });

    it("throws the same refusals as the real update", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await walk(rma.id, "A1002", "in_house_repair", "closed");
        const s = await svc();
        const check = (updates: any[]) => () => s.checkServiceRequestStatusChanges(rma.id, w.firmId, updates);
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "closed", details: {} }]), 409, notAllowed("A1001", "In for Service", "Closed"));
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "in_for_service", details: {} }]), 409, "A1001: The unit is already In for Service. Edit the existing entry to correct it.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1002", newStatus: "in_house_repair", details: {} }]), 409, "A1002: The unit is Closed, which is final.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "NOPE-1", newStatus: "in_house_repair", details: {} }]), 404, "NOPE-1 is not on this service request.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "done", details: {} }]), 400, '"done" is not a status.');
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "gone_for_service", details: {} }]), 400, "A1001: Choose the service center the unit is going to.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "rejected_for_service", details: {} }]), 400, "A1001: Give the reason the unit is rejected.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "same_day_replacement", details: {} }]), 400, "A1001: Choose the replacement unit from stock, or enter its serial number.");
        await refusedUnchanged(rma.id, check([{ serialNumber: "A1001", newStatus: "in_house_repair", details: { repairCost: -1 } }]), 400, "A1001: Repair cost must be a number that is zero or more.");
        await refusedUnchanged(
            rma.id,
            check([{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }, { serialNumber: "A1001", newStatus: "in_house_repair", details: {} }]),
            400,
            "A1001 has more than one change in this update. Keep one."
        );
        const missing = await rejects(s.checkServiceRequestStatusChanges(new ObjectId().toString(), w.firmId, []));
        expect({ status: missing.status, message: missing.message }).toEqual({ status: 404, message: "Service request not found or access denied." });
    });
});

describe("two people saving at the same moment", () => {
    it("the same status change fired twice is saved once", async () => {
        const rma = await rmaWith("A1001");
        const s = await svc();
        const fire = () => s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "in_house_repair", { repairNotes: "double click" }, undefined, false);
        const results = await Promise.allSettled([fire(), fire()]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
        expect(failure.reason.status).toBe(409);
        expect([
            "This service request was changed by someone else just now. Refresh it and try again.",
            "A1001: The unit is already In House Repair. Edit the existing entry to correct it.",
        ]).toContain(failure.reason.message);
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(1);
        expect((await getRma(w, rma.id)).statusUpdates).toHaveLength(2);
    });

    it("an entry being edited while it is undone stays undone: the edit never brings it back", async () => {
        const s = await svc();
        for (let round = 0; round < 12; round += 1) {
            const rma = await rmaWith(`R${round}`);
            await move(rma.id, `R${round}`, "in_house_repair", { engineerName: "Ravi", repairCharge: 100 });
            const entry = await lastRow(rma.id, `R${round}`);
            const [undone, edited] = await Promise.allSettled([
                undo(rma.id, `R${round}`),
                s.editStatusUpdateDetails(rma.id, entry._id.toString(), w.firmId, w.emp.id, { ...entry.details, notes: "Ran it" }),
            ]);
            // Whoever comes second is refused, or works on what the first one saved.
            for (const result of [undone, edited]) if (result.status === "rejected") expect(result.reason.status).toBe(409);
            const row = (await rowsOf(rma.id, `R${round}`)).find((u: any) => String(u._id) === String(entry._id));
            if (undone.status === "fulfilled") {
                expect(row.details.reversed).toBe(true);
                expect(await statusOf(rma.id, `R${round}`)).toBe("in_for_service");
            } else {
                expect(row.details.notes).toBe("Ran it");
                expect(await statusOf(rma.id, `R${round}`)).toBe("in_house_repair");
            }
        }
    });

    it("the same close fired twice with the same OTP closes once and records one payment", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await plantOtp(rma.id, ["A1001"]);
        const s = await svc();
        const fire = () => s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", { totalAmount: 500, amountCollectedNow: 500 }, OTP, false);
        const results = await Promise.allSettled([fire(), fire()]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
        expect([400, 409]).toContain(failure.reason.status);
        const doc = await getRma(w, rma.id);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect(doc.statusUpdates.filter((u: any) => u.status === "closed")).toHaveLength(1);
        expect(doc.payments).toHaveLength(1);
        expect(doc.pendingOtp).toBeNull();
    });

    it("two different changes for one unit fired together: one wins, the history has one new row that matches the unit", async () => {
        const rma = await rmaWith("A1001");
        const s = await svc();
        const results = await Promise.allSettled([
            s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "in_house_repair", {}, undefined, false),
            s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.admin.id, "gone_for_service", CENTER, undefined, false),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.status).toBe(409);
        const rows = await rowsOf(rma.id, "A1001");
        expect(rows).toHaveLength(1);
        expect(rows[0].status).toBe(await statusOf(rma.id, "A1001"));
        expect(rows[0].details.from).toBe("in_for_service");
    });

    it("two undos of the same entry fired together: one wins, one note is written", async () => {
        const rma = await rmaWith("A1001");
        await walk(rma.id, "A1001", "in_house_repair", "gone_for_service");
        const results = await Promise.allSettled([undo(rma.id, "A1001", "first"), undo(rma.id, "A1001", "second")]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.status).toBe(409);
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        const rows = await rowsOf(rma.id, "A1001");
        expect(rows.filter((u: any) => u.status === "informationUpdated")).toHaveLength(1);
        expect(rows.filter((u: any) => u.details.reversed === true).map((u: any) => u.status)).toEqual(["gone_for_service"]);
    });
});

describe("units that share a placeholder serial number", () => {
    const unitStatuses = async (rmaId: string) => (await getRma(w, rmaId)).servicedProducts.flatMap((p: any) => p.items).map((i: any) => i.status);

    it("move together with one history row, and their status cannot be undone (409)", async () => {
        const rma = await rmaWith("NA", "NA");
        await move(rma.id, "NA", "in_house_repair");
        expect(await unitStatuses(rma.id)).toEqual(["in_house_repair", "in_house_repair"]);
        expect(await rowsOf(rma.id, "NA")).toHaveLength(1);
        await refusedUnchanged(rma.id, () => undo(rma.id, "NA", "Mistake", w.admin), 409, "More than one unit on this service request has the serial number NA, so its status cannot be undone.");
        await move(rma.id, "NA", "closed", {});
        expect(await unitStatuses(rma.id)).toEqual(["closed", "closed"]);
        expect((await getRma(w, rma.id)).status).toBe("closed");
    });

    it("are refused together when they are not in the same status, even if one of them could make the move", async () => {
        const rma = await rmaWith("NA", "NA");
        await move(rma.id, "NA", "in_house_repair");
        // Old data: the two units are not in the same status.
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.1.status": "gone_for_service" } });
        await plantOtp(rma.id, ["NA"]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "NA", "closed", {}), 409, "More than one unit on this service request has the serial number NA and they are in different statuses. Correct the serial numbers first.");
        expect(await unitStatuses(rma.id)).toEqual(["in_house_repair", "gone_for_service"]);
    });

    it("that are in different statuses, both allowed to make the move, are refused: never moved in part", async () => {
        const rma = await rmaWith("NA", "NA");
        await move(rma.id, "NA", "in_house_repair");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.0.status": "back_from_service" } });
        await refusedUnchanged(rma.id, tryMove(rma.id, "NA", "gone_for_service", CENTER), 409, "More than one unit on this service request has the serial number NA and they are in different statuses. Correct the serial numbers first.");
        expect(await unitStatuses(rma.id)).toEqual(["back_from_service", "in_house_repair"]);
    });
});

describe("a unit sent by transport challan is moved by the challan, not from the service request", () => {
    let centerId: string;
    beforeEach(async () => {
        const center = new ObjectId();
        await w.db.collection("service_contacts").insertOne({ _id: center, firmId: w.firmOid, name: "Zoel India", phone: "9598640640", address: "Shivpur", createdAt: new Date() });
        centerId = center.toString();
    });

    async function draftChallan(rmaId: string, serials: string[]) {
        const created: any = await (await challans()).createTransportChallan(
            { serviceCenterId: centerId, serviceCenterName: "Zoel India", items: serials.map((serialNumber) => ({ serviceRequestId: rmaId, serialNumber, productName: "Split AC", modelNo: "X1", problemDescription: "Not cooling" })) },
            w.firmId, w.admin.id, "Admin"
        );
        return { id: created._id.toString() as string, number: String(created.challanNumber) };
    }
    async function sentChallan(rmaId: string, serials: string[]) {
        const challan = await draftChallan(rmaId, serials);
        await (await challans()).updateTransportChallanStatus(challan.id, w.firmId, "sent", w.admin.id, COURIER);
        return challan;
    }
    const receive = async (challanId: string, serialNumber: string) =>
        (await challans()).receiveTransportChallanItems(w.firmId, w.emp.id, [{ originChallanId: challanId, serialNumber, action: "repaired", repairCost: "0", newSerialNumber: "", remarks: "" }], COURIER);
    const outMessage = (serial: string, number: string) => `${serial} is out on transport challan ${number}. Receive it on the challan first, then update it here.`;

    it("marking the challan sent moves the unit to gone for service with the challan's details", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma.id, ["A1001"]);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("gone_for_service");
        expect(row.details).toMatchObject({ item: "A1001", from: "in_for_service", to: "gone_for_service", chargeSource: "transport_challan_dispatch", challanNumber: challan.number, serviceCenterName: "Zoel India", courierName: "DTDC", docketNumber: "D-100" });
    });

    it("no status can be picked by hand while it is out: the message says to receive it on the challan first (409)", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma.id, ["A1001"]);
        await plantOtp(rma.id, ["A1001"]);
        const message = outMessage("A1001", challan.number);
        const back = await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 100 }), 409, message);
        expect(back.extra.errors).toEqual([{ serialNumber: "A1001", code: "on_challan", reason: message }]);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "closed", { resolution: "repaired" }), 409, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair"), 409, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "rejected_for_service", { reason: "x" }), 409, message);
        // A batch with a unit that is free to move is refused as a whole.
        await refusedUnchanged(
            rma.id,
            tryBatch(rma.id, [{ serialNumber: "A1002", newStatus: "in_house_repair", details: {} }, { serialNumber: "A1001", newStatus: "back_from_service", details: {} }]),
            409,
            message
        );
        await refusedUnchanged(rma.id, async () => (await svc()).checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "A1001", newStatus: "back_from_service", details: {} }]), 409, message);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
    });

    it("the dispatch cannot be undone from the service request either", async () => {
        const rma = await rmaWith("A1001");
        const challan = await sentChallan(rma.id, ["A1001"]);
        await refusedUnchanged(rma.id, () => undo(rma.id, "A1001", "Sent by mistake", w.admin), 409, `A1001 was sent on transport challan ${challan.number}. Receive it on the challan; a sent challan is not undone here.`);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
    });

    it("a unit on a challan that is not sent yet is locked too, with its own message", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await draftChallan(rma.id, ["A1001"]);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        const message = `A1001 is on transport challan ${challan.number}, which has not been sent yet. Send the challan, or remove the unit from it, first.`;
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "in_house_repair"), 409, message);
        await refusedUnchanged(rma.id, tryMove(rma.id, "A1001", "gone_for_service", CENTER), 409, message);
        // The other unit of the RMA is free.
        await move(rma.id, "A1002", "in_house_repair");
        expect(await statusOf(rma.id, "A1002")).toBe("in_house_repair");
    });

    it("once it is received on the challan it is back from service and can be closed from the service request", async () => {
        const rma = await rmaWith("A1001");
        const challan = await sentChallan(rma.id, ["A1001"]);
        await receive(challan.id, "A1001");
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        const back = await lastRow(rma.id, "A1001");
        expect(back.status).toBe("back_from_service");
        expect(back.details).toMatchObject({ item: "A1001", from: "gone_for_service", to: "back_from_service", chargeSource: "transport_challan_receive" });

        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 350 });
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect((await getRma(w, rma.id)).status).toBe("closed");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ from: "back_from_service", to: "closed", totalAmount: 350 });
    });

    it("the customer can still be given a replacement while the unit is out on the challan", async () => {
        const rma = await rmaWith("A1001");
        await sentChallan(rma.id, ["A1001"]);
        await move(rma.id, "A1001", "same_day_replacement", { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ from: "gone_for_service", to: "same_day_replacement" });
    });

    it("the unit carries onChallan when it is read, and loses it once it is received", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma.id, ["A1001"]);
        const s = await svc();
        const units = async () => (await s.attachChallanLocks(w.firmId, [await getRma(w, rma.id)]))[0].servicedProducts.flatMap((p: any) => p.items);
        const out = await units();
        expect(out.find((i: any) => i.serialNumber === "A1001").onChallan).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        expect(out.find((i: any) => i.serialNumber === "A1002")).not.toHaveProperty("onChallan");
        await receive(challan.id, "A1001");
        expect((await units()).find((i: any) => i.serialNumber === "A1001")).not.toHaveProperty("onChallan");
    });
});
