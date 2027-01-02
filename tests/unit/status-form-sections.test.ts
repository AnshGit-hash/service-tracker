// The shared parts of the status forms (components/modals/status-form-sections.tsx): what each form writes into a
// history row, what it refuses, and how a stored row (also one written or edited by the mobile app) is read back.
// The controls are rendered to markup (no browser): what is asserted is what the operator is shown.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeCharges, getCollectibleBreakdown } from "@/lib/utils/service-charges";
import { checkStatusDetails } from "@/lib/utils/service-status-rules";
import { defaultChargeTo } from "@/lib/utils/status-details";
import {
    BillForUnit,
    CarrierFields,
    DamageFoundTicks,
    HANDOVER_DETAIL_KEYS,
    HandoverFields,
    PAYMENT_DETAIL_KEYS,
    PENDING_ENTRY_ID,
    RepairLinesEditor,
    ServiceCenterPicker,
    WhoPaysField,
    amountFromInput,
    amountToInput,
    backFromServiceAmount,
    billHasEstimate,
    billRow,
    buildBackFromServiceDetails,
    buildCloseDetails,
    buildGoneForServiceDetails,
    buildInHouseRepairDetails,
    buildRejectedDetails,
    buildRepairLines,
    buildReplacementDetails,
    buildServiceCenterDetails,
    canInformCustomer,
    closingAmount,
    closingAsksWhoPays,
    closingPreviewDetails,
    emptyCarrier,
    emptyHandover,
    emptyPayment,
    emptyRepairLines,
    emptyReplacementUnit,
    emptyServiceCenter,
    estimateLeftOffBill,
    goneForServiceAsksWhoPays,
    inboundPrefill,
    informCustomerHint,
    matchServiceCenter,
    namesHandover,
    noDamageFound,
    outboundPrefill,
    readBackFromServiceValues,
    readCarrier,
    readCloseValues,
    readGoneForServiceValues,
    readHandover,
    readInHouseRepairValues,
    readRejectedValues,
    readRepairLineValues,
    readReplacementValues,
    readServiceCenter,
    readWhoPays,
    repairLinesFormTotal,
    structuredDetailKeys,
    toNewServiceCenter,
    unitBillView,
    unitWithDamageFound,
    whoPaysError,
    whoPaysHint,
    whoPaysReasonRequired,
    withWaitingChanges,
    withPendingEntry,
    type BackFromServiceValues,
    type BuildResult,
    type CloseValues,
    type ClosingContext,
    type GoneForServiceValues,
    type InHouseRepairValues,
    type PayerContext,
    type ReplacementValues,
    type ServiceCenterContact,
} from "@/components/modals/status-form-sections";

const CENTERS: ServiceCenterContact[] = [
    { _id: "sc1", name: "Cool Care", phone: "9811111111", address: "Karol Bagh" },
    { _id: "sc2", name: "No Phone Services" },
];

const ADD_CUSTOMER: PayerContext = { mode: "add", defaultPayer: "customer" };
const ADD_COMPANY: PayerContext = { mode: "add", defaultPayer: "company" };

const customerPays = { chargeTo: "customer" as const, reason: "" };
const companyBears = { chargeTo: "company" as const, reason: "" };

function detailsOf(result: BuildResult): Record<string, any> {
    if (!result.ok) throw new Error(`The form was refused: ${result.error}`);
    return result.details;
}
function errorOf(result: BuildResult): string {
    if (result.ok) throw new Error("The form was accepted but should have been refused.");
    return result.error;
}

const row = (id: string, status: string, item: string, details: Record<string, any>, minute: number) => ({
    id, status, updatedAt: new Date(Date.UTC(2027, 0, 2, 10, minute)).toISOString(), updatedBy: "Emp", details: { item, ...details },
});
const rma = (units: any[], statusUpdates: any[], extra: Record<string, any> = {}) => ({
    id: "rma1", rmaCode: "RMA-1", overallServiceCharge: 0,
    servicedProducts: [{ productName: "Split AC", modelNo: "X1", items: units }],
    statusUpdates, payments: [], ...extra,
});

describe("amount boxes", () => {
    it("reads an empty box as 0, rounds to paise and refuses what is not an amount of zero or more", () => {
        expect(amountFromInput("")).toBe(0);
        expect(amountFromInput("  ")).toBe(0);
        expect(amountFromInput("150")).toBe(150);
        expect(amountFromInput(" 99.999 ")).toBe(100);
        expect(amountFromInput("0.1")).toBe(0.1);
        expect(amountFromInput("-1")).toBeNull();
        expect(amountFromInput("abc")).toBeNull();
        expect(amountFromInput(undefined)).toBe(0);
    });

    it("shows a stored amount, also numeric text, and leaves zero and non-amounts empty", () => {
        expect(amountToInput(150)).toBe("150");
        expect(amountToInput("150")).toBe("150");
        expect(amountToInput("0.00")).toBe("");
        expect(amountToInput(0)).toBe("");
        expect(amountToInput(undefined)).toBe("");
        expect(amountToInput("null")).toBe("");
        expect(amountToInput("SN123")).toBe("");
    });
});

describe("who pays", () => {
    it("says in a few words why a payer is suggested", () => {
        expect(whoPaysHint({ inWarranty: true })).toBe("In warranty, no damage marked");
        expect(whoPaysHint({ inWarranty: false })).toBe("Out of warranty");
        expect(whoPaysHint({ inWarranty: false, waterDamage: true })).toBe("Out of warranty");
        expect(whoPaysHint({ inWarranty: true, waterDamage: true })).toBe("Water damage marked");
        expect(whoPaysHint({ inWarranty: "true", physicalDamage: "true" })).toBe("Physical damage marked");
        expect(whoPaysHint({ inWarranty: true, waterDamage: true, physicalDamage: true })).toBe("Water and physical damage marked");
        expect(whoPaysHint(undefined)).toBe("");
    });

    it("counts damage ticked in the form at once, and never takes a stored mark off", () => {
        const unit = { inWarranty: true, waterDamage: false, physicalDamage: false };
        expect(defaultChargeTo(unitWithDamageFound(unit, noDamageFound()))).toBe("company");
        expect(defaultChargeTo(unitWithDamageFound(unit, { waterDamage: true, physicalDamage: false }))).toBe("customer");
        expect(defaultChargeTo(unitWithDamageFound(unit, { waterDamage: false, physicalDamage: true }))).toBe("customer");
        expect(unitWithDamageFound({ inWarranty: true, waterDamage: "true" }, noDamageFound())).toEqual({ inWarranty: true, waterDamage: true, physicalDamage: false });
        expect(unitWithDamageFound(undefined, { waterDamage: true, physicalDamage: true })).toBeUndefined();
    });

    it("asks for a reason only when the choice goes against the suggestion", () => {
        expect(whoPaysError(customerPays, ADD_CUSTOMER)).toBeNull();
        expect(whoPaysError(companyBears, ADD_COMPANY)).toBeNull();
        expect(whoPaysError(companyBears, ADD_CUSTOMER)).toBe("Give the reason the company bears this charge.");
        expect(whoPaysError({ chargeTo: "company", reason: "   " }, ADD_CUSTOMER)).toBe("Give the reason the company bears this charge.");
        expect(whoPaysError(customerPays, ADD_COMPANY)).toBe("Give the reason the customer pays this charge.");
        expect(whoPaysError({ chargeTo: "company", reason: "Goodwill" }, ADD_CUSTOMER)).toBeNull();
    });

    it("does not ask again for a reason when an edit leaves the stored payer alone", () => {
        // Stored "company", the unit has since been marked damaged: the suggestion is now the customer.
        expect(whoPaysReasonRequired(companyBears, { mode: "edit", defaultPayer: "customer", storedChargeTo: "company" })).toBe(false);
        // An old row names no payer, which means the customer.
        expect(whoPaysReasonRequired(customerPays, { mode: "edit", defaultPayer: "company" })).toBe(false);
        // The payer is changed in the edit, against the suggestion.
        expect(whoPaysReasonRequired(companyBears, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer" })).toBe(true);
        expect(whoPaysReasonRequired(companyBears, { mode: "edit", defaultPayer: "customer" })).toBe(true);
    });

    it("reads a payer only when it is exactly one of the two words", () => {
        expect(readWhoPays({ chargeTo: "company", chargeToReason: "Goodwill" })).toEqual({ chargeTo: "company", reason: "Goodwill" });
        expect(readWhoPays({ chargeTo: "customer" })).toEqual({ chargeTo: "customer", reason: "" });
        expect(readWhoPays({ chargeTo: "Company" })).toEqual({ chargeTo: "customer", reason: "" });
        expect(readWhoPays({ chargeToReason: "null" })).toEqual({ chargeTo: "customer", reason: "" });
        expect(readWhoPays(undefined)).toEqual({ chargeTo: "customer", reason: "" });
    });
});

describe("repair lines", () => {
    it("stores named lines with numeric costs and their total, and drops empty rows", () => {
        expect(buildRepairLines([{ name: " Fan motor ", cost: "450" }, { name: "", cost: "" }, { name: "Gas refill", cost: "800.50" }, { name: "Cleaning", cost: "" }])).toEqual({
            ok: true,
            lines: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800.5 }, { name: "Cleaning", cost: 0 }],
            total: 1250.5,
        });
        expect(buildRepairLines(emptyRepairLines())).toEqual({ ok: true, lines: [], total: 0 });
    });

    it("refuses a cost without a name and a cost that is not an amount", () => {
        expect(buildRepairLines([{ name: "", cost: "200" }])).toEqual({ ok: false, error: "Enter the name of the part or service for each cost." });
        expect(buildRepairLines([{ name: "Fan", cost: "-5" }])).toEqual({ ok: false, error: "Each part or service cost must be a number that is zero or more." });
        expect(buildRepairLines([{ name: "Fan", cost: "abc" }])).toEqual({ ok: false, error: "Each part or service cost must be a number that is zero or more." });
    });

    it("shows as the total every cost typed so far", () => {
        expect(repairLinesFormTotal([{ name: "Fan", cost: "450" }, { name: "", cost: "50.25" }, { name: "x", cost: "abc" }])).toBe(500.25);
        expect(repairLinesFormTotal(emptyRepairLines())).toBe(0);
    });

    it("reads stored lines, with costs saved as numbers or as text", () => {
        expect(readRepairLineValues([{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: "800" }], 1250, "Repair")).toEqual([
            { name: "Fan motor", cost: "450" }, { name: "Gas refill", cost: "800" },
        ]);
        expect(readRepairLineValues([{ name: "Cleaning", cost: 0 }], 0, "Repair")).toEqual([{ name: "Cleaning", cost: "" }]);
        expect(readRepairLineValues(undefined, undefined, "Repair")).toEqual([{ name: "", cost: "" }]);
        expect(readRepairLineValues("[{name: Fan, cost: 200}]", undefined, "Repair")).toEqual([{ name: "", cost: "" }]);
    });

    it("shows the billed amount as one line when the lines are gone or no longer add up to it", () => {
        // Closed from the mobile app: a total and no lines.
        expect(readRepairLineValues(undefined, 500, "Parts and service")).toEqual([{ name: "Parts and service", cost: "500" }]);
        // The mobile app edited the amount (saved as text) and dropped the lines.
        expect(readRepairLineValues(undefined, "800", "Service center repair")).toEqual([{ name: "Service center repair", cost: "800" }]);
        // The amount was changed without the lines.
        expect(readRepairLineValues([{ name: "Fan", cost: 450 }, { name: "Gas", cost: 800 }], "900", "Repair")).toEqual([{ name: "Repair", cost: "900" }]);
        expect(readRepairLineValues([{ name: "Fan", cost: 450 }], 600, "Repair")).toEqual([{ name: "Fan", cost: "600" }]);
        // The billed amount is zero: the names stay, nothing is billed by saving again.
        expect(readRepairLineValues([{ name: "Fan", cost: 450 }], "0.00", "Repair")).toEqual([{ name: "Fan", cost: "" }]);
        // No billed key at all: the lines are what there is.
        expect(readRepairLineValues([{ name: "Fan", cost: 450 }], undefined, "Repair")).toEqual([{ name: "Fan", cost: "450" }]);
        expect(readRepairLineValues([{ name: "Fan", cost: 450 }], "", "Repair")).toEqual([{ name: "Fan", cost: "450" }]);
    });
});

describe("gone for service", () => {
    const registered = { ...emptyServiceCenter(), mode: "registered" as const, selectedId: "sc1" };
    const byCourier = { ...emptyCarrier(), courierName: " BlueDart ", docketNumber: " D123 ", charge: "150" };
    const ctx = { ...ADD_CUSTOMER, centers: CENTERS };

    it("writes the service center, the courier and who pays", () => {
        const details = detailsOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: byCourier, whoPays: customerPays }, ctx));
        expect(details).toEqual({
            serviceCenterSource: "registered",
            serviceCenterId: "sc1",
            serviceCenterName: "Cool Care",
            serviceCenterPhone: "9811111111",
            serviceCenterAddress: "Karol Bagh",
            address: "Karol Bagh",
            engineerName: "Cool Care",
            dispatchMode: "courier",
            courierName: "BlueDart",
            docketNumber: "D123",
            trackingNumber: "D123",
            outboundCourierCharge: 150,
            chargeTo: "customer",
        });
        expect(checkStatusDetails("gone_for_service", details, "SN1")).toBeNull();
    });

    it("writes a new service center as typed, and a hand carry with the person's name", () => {
        const typed = { ...emptyServiceCenter(), mode: "manual" as const, name: " New Cool ", phone: " 9822222222 ", address: " Lajpat Nagar " };
        const byHand = { ...emptyCarrier(), mode: "hand_carry" as const, personName: " Ravi ", courierName: "ignored", docketNumber: "ignored", charge: "" };
        const details = detailsOf(buildGoneForServiceDetails({ serviceCenter: typed, carrier: byHand, whoPays: customerPays }, { ...ADD_COMPANY, centers: CENTERS }));
        expect(details).toEqual({
            serviceCenterSource: "manual",
            serviceCenterName: "New Cool",
            serviceCenterPhone: "9822222222",
            serviceCenterAddress: "Lajpat Nagar",
            address: "Lajpat Nagar",
            engineerName: "New Cool",
            dispatchMode: "hand_carry",
            personName: "Ravi",
            outboundCourierCharge: 0,
            // No charge: the payer is not asked for, and the row names the suggested one.
            chargeTo: "company",
        });
        expect(checkStatusDetails("gone_for_service", details, "SN1")).toBeNull();
    });

    it("asks who pays only when there is a charge, and then wants a reason against the suggestion", () => {
        expect(goneForServiceAsksWhoPays({ carrier: byCourier })).toBe(true);
        expect(goneForServiceAsksWhoPays({ carrier: emptyCarrier() })).toBe(false);
        expect(errorOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: byCourier, whoPays: companyBears }, ctx))).toBe("Give the reason the company bears this charge.");
        const details = detailsOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: byCourier, whoPays: { chargeTo: "company", reason: " Our mistake " } }, ctx));
        expect(details.chargeTo).toBe("company");
        expect(details.chargeToReason).toBe("Our mistake");
        // With no charge the hidden choice is not checked and not written.
        const free = detailsOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: { ...byCourier, charge: "" }, whoPays: companyBears }, ctx));
        expect(free.chargeTo).toBe("customer");
        expect(free).not.toHaveProperty("chargeToReason");
    });

    it("refuses a missing service center, a hand carry without a name and a bad charge", () => {
        const values: GoneForServiceValues = { serviceCenter: registered, carrier: byCourier, whoPays: customerPays };
        expect(errorOf(buildGoneForServiceDetails({ ...values, serviceCenter: { ...registered, selectedId: "" } }, ctx))).toBe("Please select a registered service center.");
        expect(errorOf(buildGoneForServiceDetails({ ...values, serviceCenter: { ...registered, selectedId: "gone" } }, ctx))).toBe("Please select a registered service center.");
        expect(errorOf(buildGoneForServiceDetails({ ...values, serviceCenter: { ...emptyServiceCenter(), mode: "manual", name: "  " } }, ctx))).toBe("Please enter the service center name.");
        expect(errorOf(buildGoneForServiceDetails({ ...values, carrier: { ...emptyCarrier(), mode: "hand_carry", personName: " " } }, ctx))).toBe("Enter the name of the person carrying the unit.");
        expect(errorOf(buildGoneForServiceDetails({ ...values, carrier: { ...byCourier, charge: "-10" } }, ctx))).toBe("Courier / carrying charge must be a number that is zero or more.");
    });

    it("reads a stored row back, also one from the mobile app and one edited there", () => {
        // Written by the mobile app: no carrier mode, no payer.
        const fromApp = {
            notes: "", remarks: "", serviceCenterSource: "registered", serviceCenterId: "sc1", serviceCenterName: "Cool Care", serviceCenterPhone: "9811111111",
            serviceCenterAddress: "Karol Bagh", address: "Karol Bagh", engineerName: "Cool Care", docketNumber: "D9", trackingNumber: "D9", courierName: "DTDC", outboundCourierCharge: 120,
        };
        expect(readGoneForServiceValues(fromApp, CENTERS)).toEqual({
            serviceCenter: { mode: "registered", selectedId: "sc1", name: "Cool Care", phone: "9811111111", address: "Karol Bagh" },
            carrier: { mode: "courier", courierName: "DTDC", docketNumber: "D9", personName: "", charge: "120" },
            whoPays: { chargeTo: "customer", reason: "" },
        });
        // Edited in the mobile app: every value it does not know comes back as text.
        const editedInApp = { serviceCenterSource: "manual", serviceCenterName: "Cool Care", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "Cool Care", dispatchMode: "hand_carry", personName: "Ravi", outboundCourierCharge: "80", chargeTo: "company", chargeToReason: "Goodwill" };
        expect(readGoneForServiceValues(editedInApp, CENTERS)).toEqual({
            serviceCenter: { mode: "manual", selectedId: "", name: "Cool Care", phone: "", address: "" },
            carrier: { mode: "hand_carry", courierName: "", docketNumber: "", personName: "Ravi", charge: "80" },
            whoPays: { chargeTo: "company", reason: "Goodwill" },
        });
        // An old hand carry from the transport challan without the mode key is still a hand carry.
        expect(readCarrier({ personName: "Ravi" }, "outbound").mode).toBe("hand_carry");
        expect(readCarrier({ trackingNumber: "T1" }, "outbound")).toEqual({ mode: "courier", courierName: "", docketNumber: "T1", personName: "", charge: "" });
    });

    it("shows a typed center that the server has since saved as one of the saved centers", () => {
        const stored = { serviceCenterSource: "manual", serviceCenterId: "sc2", serviceCenterName: "No Phone Services" };
        expect(readServiceCenter(stored, CENTERS)).toEqual({ mode: "registered", selectedId: "sc2", name: "No Phone Services", phone: "", address: "" });
        // Its id is no longer among the saved centers: it is shown as typed.
        expect(readServiceCenter({ ...stored, serviceCenterId: "deleted" }, CENTERS).mode).toBe("manual");
        // Before the saved centers are loaded the stored source decides.
        expect(readServiceCenter(stored).mode).toBe("manual");
        expect(readServiceCenter({ serviceCenterSource: "registered", serviceCenterId: "sc1" }).mode).toBe("registered");
        // An older row has only the engineer name and the address.
        expect(readServiceCenter({ engineerName: "Old Center", address: "Old Road" })).toEqual({ mode: "manual", selectedId: "", name: "Old Center", phone: "", address: "Old Road" });
    });

    it("finds the saved center meant by what was typed in the search, and not one that is only a part of a name", () => {
        expect(matchServiceCenter("sc1", CENTERS)?._id).toBe("sc1");
        expect(matchServiceCenter("Cool Care (9811111111)", CENTERS)?._id).toBe("sc1");
        expect(matchServiceCenter(" cool care ", CENTERS)?._id).toBe("sc1");
        expect(matchServiceCenter("cool", CENTERS)).toBeUndefined();
        expect(matchServiceCenter("", CENTERS)).toBeUndefined();
        // Two centers with one name: the name alone does not say which.
        const twins = [...CENTERS, { _id: "sc3", name: "Cool Care", phone: "9833333333" }];
        expect(matchServiceCenter("Cool Care", twins)).toBeUndefined();
        expect(matchServiceCenter("Cool Care (9833333333)", twins)?._id).toBe("sc3");
    });

    it("a new center never starts with the phone or address of a saved one", () => {
        // Opened on the center of the last trip, then a new one: the server would match the old phone to the old center.
        const lastTrip = readServiceCenter({ serviceCenterSource: "registered", serviceCenterId: "sc1", serviceCenterName: "Cool Care", serviceCenterPhone: "9811111111", serviceCenterAddress: "Karol Bagh" }, CENTERS);
        const blank = { mode: "manual", selectedId: "", name: "", phone: "", address: "" };
        expect(toNewServiceCenter(lastTrip, CENTERS)).toEqual(blank);
        expect(toNewServiceCenter(lastTrip, CENTERS, " New Cool ")).toEqual({ ...blank, name: "New Cool" });
        // What was left in the search box becomes the name.
        expect(toNewServiceCenter({ ...lastTrip, selectedId: "New Cool" }, CENTERS)).toEqual({ ...blank, name: "New Cool" });
        // Details typed for a new center survive a look at the saved ones, unless another name is then typed.
        const typed = { mode: "registered" as const, selectedId: "", name: "New Cool", phone: "9822222222", address: "Lajpat Nagar" };
        expect(toNewServiceCenter(typed, CENTERS)).toEqual({ ...typed, mode: "manual" });
        expect(toNewServiceCenter({ ...typed, selectedId: "sc2" }, CENTERS)).toEqual({ ...typed, mode: "manual" });
        expect(toNewServiceCenter(typed, CENTERS, "Other")).toEqual({ ...blank, name: "Other" });
    });

    it("gives the same row again when a stored row is opened in the editor and saved unchanged", () => {
        const stored = detailsOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: byCourier, whoPays: { chargeTo: "company", reason: "Our mistake" } }, ctx));
        const again = detailsOf(buildGoneForServiceDetails(readGoneForServiceValues(stored, CENTERS), { mode: "edit", defaultPayer: "customer", storedChargeTo: "company", centers: CENTERS }));
        // An edit writes the unused carrier key empty, so a person's name can be cleared.
        expect(again).toEqual({ ...stored, personName: "" });
    });

    it("an edit from courier to hand carry leaves the courier keys out and names the person", () => {
        const stored = detailsOf(buildGoneForServiceDetails({ serviceCenter: registered, carrier: byCourier, whoPays: customerPays }, ctx));
        const values = readGoneForServiceValues(stored, CENTERS);
        const again = detailsOf(buildGoneForServiceDetails({ ...values, carrier: { ...values.carrier, mode: "hand_carry", personName: "Ravi" } }, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer", centers: CENTERS }));
        expect(again.dispatchMode).toBe("hand_carry");
        expect(again.personName).toBe("Ravi");
        expect(again).not.toHaveProperty("courierName");
        expect(again).not.toHaveProperty("docketNumber");
        expect(again).not.toHaveProperty("trackingNumber");
        expect(again.outboundCourierCharge).toBe(150);
    });

    it("the service center part alone gives the same keys as before", () => {
        expect(detailsOf(buildServiceCenterDetails({ ...emptyServiceCenter(), mode: "registered", selectedId: "sc2" }, CENTERS))).toEqual({
            serviceCenterSource: "registered", serviceCenterId: "sc2", serviceCenterName: "No Phone Services", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "No Phone Services",
        });
    });
});

describe("in-house repair", () => {
    const values: InHouseRepairValues = { engineerName: " Ravi ", lines: emptyRepairLines(), whoPays: companyBears, damage: noDamageFound(), notes: "" };

    it("writes the engineer and who pays when the parts are not known yet, and no service center", () => {
        const details = detailsOf(buildInHouseRepairDetails(values, ADD_COMPANY));
        expect(details).toEqual({ engineerName: "Ravi", partsAndServices: [], repairCharge: 0, chargeTo: "company" });
        expect(checkStatusDetails("in_house_repair", details, "SN1")).toBeNull();
    });

    it("writes the parts, their total as the repair charge, damage found and the note", () => {
        const details = detailsOf(buildInHouseRepairDetails({
            engineerName: "Ravi",
            lines: [{ name: "Fan motor", cost: "450" }, { name: "Gas refill", cost: "800" }],
            whoPays: { chargeTo: "customer", reason: "" },
            damage: { waterDamage: true, physicalDamage: false },
            notes: " Board was wet ",
        }, ADD_CUSTOMER));
        expect(details).toEqual({
            engineerName: "Ravi",
            partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }],
            repairCharge: 1250,
            chargeTo: "customer",
            waterDamage: true,
            notes: "Board was wet",
        });
        expect(checkStatusDetails("in_house_repair", details, "SN1")).toBeNull();
    });

    it("refuses a missing engineer, a bad line and a payer against the suggestion without a reason", () => {
        expect(errorOf(buildInHouseRepairDetails({ ...values, engineerName: "  " }, ADD_COMPANY))).toBe("Enter the name of the engineer who is repairing the unit.");
        expect(errorOf(buildInHouseRepairDetails({ ...values, lines: [{ name: "", cost: "10" }] }, ADD_COMPANY))).toBe("Enter the name of the part or service for each cost.");
        expect(errorOf(buildInHouseRepairDetails({ ...values, whoPays: customerPays }, ADD_COMPANY))).toBe("Give the reason the customer pays this charge.");
        const withReason = detailsOf(buildInHouseRepairDetails({ ...values, whoPays: { chargeTo: "customer", reason: "Burnt by wrong adapter" } }, ADD_COMPANY));
        expect(withReason.chargeTo).toBe("customer");
        expect(withReason.chargeToReason).toBe("Burnt by wrong adapter");
    });

    it("reads a row from the mobile app, where the engineer is the service center name", () => {
        const fromApp = { notes: "", remarks: "", serviceCenterSource: "manual", serviceCenterName: "Vendor X", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "Vendor X", docketNumber: "", trackingNumber: "", courierName: "" };
        expect(readInHouseRepairValues(fromApp)).toEqual({
            engineerName: "Vendor X", lines: [{ name: "", cost: "" }], whoPays: { chargeTo: "customer", reason: "" }, damage: { waterDamage: false, physicalDamage: false }, notes: "",
        });
        expect(readInHouseRepairValues({ serviceCenterName: "Only Center" }).engineerName).toBe("Only Center");
    });

    it("reads a row edited in the mobile app: the lines are gone, the amount and the ticks are text", () => {
        const editedInApp = { engineerName: "Ravi", repairCharge: "1250", chargeTo: "customer", waterDamage: "true", physicalDamage: "false", remarks: "x" };
        const read = readInHouseRepairValues(editedInApp);
        expect(read).toEqual({
            engineerName: "Ravi", lines: [{ name: "Repair", cost: "1250" }], whoPays: { chargeTo: "customer", reason: "" }, damage: { waterDamage: true, physicalDamage: false }, notes: "",
        });
        // Saved again from the web editor, the same amount is billed.
        const again = detailsOf(buildInHouseRepairDetails(read, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer" }));
        expect(again.repairCharge).toBe(1250);
        expect(again.partsAndServices).toEqual([{ name: "Repair", cost: 1250 }]);
        expect(again.waterDamage).toBe(true);
        expect(again.physicalDamage).toBe(false);
    });

    it("gives the same row again when opened in the editor and saved unchanged, writing cleared fields empty", () => {
        const stored = detailsOf(buildInHouseRepairDetails({
            engineerName: "Ravi", lines: [{ name: "Fan motor", cost: "450" }], whoPays: { chargeTo: "customer", reason: "Out of cover" }, damage: { waterDamage: false, physicalDamage: true }, notes: "Dent on the back",
        }, ADD_COMPANY));
        const again = detailsOf(buildInHouseRepairDetails(readInHouseRepairValues(stored), { mode: "edit", defaultPayer: "company", storedChargeTo: "customer" }));
        expect(again).toEqual({ ...stored, waterDamage: false });
        // Every key the server would otherwise keep from the stored row is sent, so it can be cleared.
        const cleared = detailsOf(buildInHouseRepairDetails({ ...readInHouseRepairValues(stored), lines: emptyRepairLines(), whoPays: companyBears, damage: noDamageFound(), notes: "" }, { mode: "edit", defaultPayer: "company", storedChargeTo: "customer" }));
        expect(cleared).toEqual({ engineerName: "Ravi", partsAndServices: [], repairCharge: 0, chargeTo: "company", chargeToReason: "", waterDamage: false, physicalDamage: false, notes: "" });
    });

    it("an edit of an old row that names no payer does not name one, unless the company is chosen", () => {
        const old = { engineerName: "Ravi" };
        const again = detailsOf(buildInHouseRepairDetails(readInHouseRepairValues(old), { mode: "edit", defaultPayer: "customer" }));
        expect(again).not.toHaveProperty("chargeTo");
        expect(again).not.toHaveProperty("chargeToReason");
        const borne = detailsOf(buildInHouseRepairDetails({ ...readInHouseRepairValues(old), whoPays: { chargeTo: "company", reason: "Goodwill" } }, { mode: "edit", defaultPayer: "customer" }));
        expect(borne.chargeTo).toBe("company");
        expect(borne.chargeToReason).toBe("Goodwill");
    });
});

describe("back from service", () => {
    const values: BackFromServiceValues = {
        carrier: { ...emptyCarrier(), courierName: "DTDC", docketNumber: "R77", charge: "100" },
        lines: [{ name: "Fan motor", cost: "450" }, { name: "Gas refill", cost: "800" }],
        billDetails: " INV-9 ",
        finalEstimate: " Paid in cash to the center ",
        whoPays: customerPays,
        informCustomer: true,
        damage: noDamageFound(),
    };

    it("writes the return courier, the repair lines with the billed amounts and their old mirrors", () => {
        const details = detailsOf(buildBackFromServiceDetails(values, ADD_CUSTOMER));
        expect(details).toEqual({
            receiveMode: "courier",
            courierName: "DTDC",
            inboundDocketNumber: "R77",
            docketNumber: "R77",
            inboundCourierCharge: 100,
            courierCharge: 100,
            partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }],
            serviceChargeOnReturn: 1250,
            repairCost: 1250,
            billDetails: "INV-9",
            finalEstimate: "Paid in cash to the center",
            chargeTo: "customer",
            informCustomer: true,
        });
        expect(checkStatusDetails("back_from_service", details, "SN1")).toBeNull();
    });

    it("writes a hand carry and nothing optional when nothing is typed", () => {
        const details = detailsOf(buildBackFromServiceDetails({
            carrier: { ...emptyCarrier(), mode: "hand_carry", personName: "Suresh" }, lines: emptyRepairLines(), billDetails: "", finalEstimate: "", whoPays: companyBears, informCustomer: true, damage: { waterDamage: false, physicalDamage: true },
        }, ADD_COMPANY));
        expect(details).toEqual({
            receiveMode: "hand_carry",
            personName: "Suresh",
            inboundCourierCharge: 0,
            courierCharge: 0,
            partsAndServices: [],
            serviceChargeOnReturn: 0,
            repairCost: 0,
            chargeTo: "company",
            physicalDamage: true,
        });
        expect(checkStatusDetails("back_from_service", details, "SN1")).toBeNull();
    });

    it("tells the customer only when the customer pays an amount", () => {
        expect(backFromServiceAmount(values)).toBe(1350);
        expect(canInformCustomer("customer", 1350)).toBe(true);
        expect(canInformCustomer("company", 1350)).toBe(false);
        expect(canInformCustomer("customer", 0)).toBe(false);
        expect(informCustomerHint("company", 1350)).toBe("The company bears this, so there is no amount to tell the customer.");
        expect(informCustomerHint("customer", 0)).toBe("Enter the charges first.");
        expect(informCustomerHint("customer", 10)).toBe("");
        expect(canInformCustomer("customer", 10, false)).toBe(false);
        expect(informCustomerHint("customer", 10, false)).toBe("WhatsApp messages are switched off for your firm.");
        // Ticked, then the company was chosen: the tick is not written.
        const borne = detailsOf(buildBackFromServiceDetails({ ...values, whoPays: { chargeTo: "company", reason: "Warranty claim" } }, ADD_CUSTOMER));
        expect(borne).not.toHaveProperty("informCustomer");
        const nothingToPay = detailsOf(buildBackFromServiceDetails({ ...values, lines: emptyRepairLines(), carrier: { ...values.carrier, charge: "" } }, ADD_CUSTOMER));
        expect(nothingToPay).not.toHaveProperty("informCustomer");
        const notTicked = detailsOf(buildBackFromServiceDetails({ ...values, informCustomer: false }, ADD_CUSTOMER));
        expect(notTicked).not.toHaveProperty("informCustomer");
    });

    it("refuses a hand carry without a name, a bad charge and a payer against the suggestion without a reason", () => {
        expect(errorOf(buildBackFromServiceDetails({ ...values, carrier: { ...emptyCarrier(), mode: "hand_carry" } }, ADD_CUSTOMER))).toBe("Enter the name of the person who brought the unit back.");
        expect(errorOf(buildBackFromServiceDetails({ ...values, carrier: { ...values.carrier, charge: "x" } }, ADD_CUSTOMER))).toBe("Return courier / carrying charge must be a number that is zero or more.");
        expect(errorOf(buildBackFromServiceDetails({ ...values, whoPays: companyBears }, ADD_CUSTOMER))).toBe("Give the reason the company bears this charge.");
    });

    it("reads a row from the mobile app: amounts without lines, no payer", () => {
        const fromApp = { notes: "ok", remarks: "ok", inboundDocketNumber: "R1", docketNumber: "R1", courierName: "DTDC", inboundCourierCharge: 100, courierCharge: 100, serviceChargeOnReturn: 800 };
        const read = readBackFromServiceValues(fromApp);
        expect(read).toEqual({
            carrier: { mode: "courier", courierName: "DTDC", docketNumber: "R1", personName: "", charge: "100" },
            lines: [{ name: "Service center repair", cost: "800" }],
            billDetails: "", finalEstimate: "",
            whoPays: { chargeTo: "customer", reason: "" },
            informCustomer: false,
            damage: { waterDamage: false, physicalDamage: false },
        });
        // Saved again from the web editor: the same amounts are billed and no payer is named.
        const again = detailsOf(buildBackFromServiceDetails(read, { mode: "edit", defaultPayer: "company" }));
        expect(again.inboundCourierCharge).toBe(100);
        expect(again.courierCharge).toBe(100);
        expect(again.serviceChargeOnReturn).toBe(800);
        expect(again.repairCost).toBe(800);
        expect(again).not.toHaveProperty("chargeTo");
    });

    it("reads a row edited in the mobile app: text amounts, text ticks, lines dropped, and the old mirror keys", () => {
        const editedInApp = { inboundDocketNumber: "R1", docketNumber: "R1", courierName: "DTDC", inboundCourierCharge: "150", courierCharge: "150", serviceChargeOnReturn: "900", repairCost: "1250", chargeTo: "customer", informCustomer: "true", waterDamage: "false", physicalDamage: "true", receiveMode: "courier" };
        const read = readBackFromServiceValues(editedInApp);
        expect(read.carrier.charge).toBe("150");
        expect(read.lines).toEqual([{ name: "Service center repair", cost: "900" }]);
        expect(read.informCustomer).toBe(true);
        expect(read.damage).toEqual({ waterDamage: false, physicalDamage: true });
        // Only the old mirror keys: they are what is billed.
        expect(readBackFromServiceValues({ courierCharge: 60, repairCost: 700 })).toMatchObject({ carrier: { charge: "60" }, lines: [{ name: "Service center repair", cost: "700" }] });
        // The transport challan receive names the person who brought it.
        expect(readBackFromServiceValues({ receiveMode: "hand_carry", personName: "Suresh", inboundCourierCharge: 0 }).carrier).toEqual({ mode: "hand_carry", courierName: "", docketNumber: "", personName: "Suresh", charge: "" });
    });

    it("gives the same row again when opened in the editor and saved unchanged", () => {
        const stored = detailsOf(buildBackFromServiceDetails({ ...values, damage: { waterDamage: true, physicalDamage: false } }, ADD_CUSTOMER));
        const again = detailsOf(buildBackFromServiceDetails(readBackFromServiceValues(stored), { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer" }));
        expect(again).toEqual({ ...stored, personName: "", chargeToReason: "", physicalDamage: false });
    });
});

describe("closed", () => {
    const handover = { ...emptyHandover(), receivedByName: " Rahul ", receivedByPhone: " 9800000001 " };
    const values: CloseValues = {
        resolution: "repaired",
        handoverNotes: " Remote returned ",
        lines: emptyRepairLines(),
        unit: emptyReplacementUnit(),
        customerPayableCharge: "",
        chargeNotes: "",
        whoPays: customerPays,
        handover,
        payment: emptyPayment(),
    };
    const ctx: ClosingContext = { ...ADD_CUSTOMER, serialNumber: "SN1" };

    it("with nothing added at close it names no payer: the bill stays what the earlier entries make it", () => {
        const details = detailsOf(buildCloseDetails(values, ctx));
        expect(details).toEqual({
            handoverNotes: "Remote returned",
            resolution: "repaired",
            partsAndServices: [],
            totalAmount: 0,
            handoverMode: "person",
            receivedByName: "Rahul",
            receivedByPhone: "9800000001",
            paymentMode: "cash",
        });
        expect(checkStatusDetails("closed", details, "SN1")).toBeNull();
        // The hidden choice is not written either, whatever it holds.
        expect(detailsOf(buildCloseDetails({ ...values, whoPays: companyBears }, ctx))).not.toHaveProperty("chargeTo");
    });

    it("writes the extra charges with who pays them, a courier handover and the payment taken", () => {
        const details = detailsOf(buildCloseDetails({
            ...values,
            handoverNotes: "",
            lines: [{ name: "Labour", cost: "300" }],
            handover: { ...emptyHandover(), mode: "courier", courierName: " BlueDart ", docketNumber: " H5 " },
            payment: { amountCollectedNow: "300", paymentMode: "upi", paymentReference: " UPI-1 " },
        }, ctx));
        expect(details).toEqual({
            handoverNotes: "",
            resolution: "repaired",
            partsAndServices: [{ name: "Labour", cost: 300 }],
            totalAmount: 300,
            chargeTo: "customer",
            handoverMode: "courier",
            handoverCourierName: "BlueDart",
            handoverDocketNumber: "H5",
            paymentMode: "upi",
            paymentReference: "UPI-1",
            amountCollectedNow: 300,
        });
        expect(checkStatusDetails("closed", details, "SN1")).toBeNull();
    });

    it("asks who pays when something is added or the estimate is still on the bill", () => {
        expect(closingAsksWhoPays(0, {})).toBe(false);
        expect(closingAsksWhoPays(300, {})).toBe(true);
        expect(closingAsksWhoPays(0, { estimateOnBill: true })).toBe(true);
        expect(closingAmount({ resolution: "repaired", lines: [{ name: "Labour", cost: "300" }], customerPayableCharge: "" })).toBe(300);
        expect(closingAmount({ resolution: "replaced", lines: [{ name: "Labour", cost: "300" }], customerPayableCharge: "50" })).toBe(50);
        // The estimate is on the bill and the customer pays: nothing is written, the estimate stays billed.
        expect(detailsOf(buildCloseDetails(values, { ...ctx, estimateOnBill: true }))).not.toHaveProperty("chargeTo");
        // The company bears it: the row says so, which takes the estimate off.
        const borne = detailsOf(buildCloseDetails({ ...values, whoPays: companyBears }, { ...ctx, defaultPayer: "company", estimateOnBill: true }));
        expect(borne.chargeTo).toBe("company");
        // Against the suggestion a reason is wanted.
        expect(errorOf(buildCloseDetails({ ...values, whoPays: companyBears }, { ...ctx, estimateOnBill: true }))).toBe("Give the reason the company bears this charge.");
        expect(errorOf(buildCloseDetails({ ...values, lines: [{ name: "Labour", cost: "300" }], whoPays: companyBears }, ctx))).toBe("Give the reason the company bears this charge.");
    });

    it("keeps the reason asked for when the customer keeps paying the estimate of a unit in warranty", () => {
        const kept = detailsOf(buildCloseDetails({ ...values, whoPays: { chargeTo: "customer", reason: " Agreed at intake " } }, { ...ctx, defaultPayer: "company", estimateOnBill: true }));
        // Naming the customer would take the estimate off the bill, so only the reason is written.
        expect(kept).not.toHaveProperty("chargeTo");
        expect(kept.chargeToReason).toBe("Agreed at intake");
        expect(errorOf(buildCloseDetails({ ...values, whoPays: customerPays }, { ...ctx, defaultPayer: "company", estimateOnBill: true }))).toBe("Give the reason the customer pays this charge.");
        const row1 = row("c1", "closed", "SN1", kept, 5);
        expect(computeCharges(rma([{ serialNumber: "SN1", serviceCharge: 500, inWarranty: true }], [row1])).amountDue).toBe(500);
    });

    it("does not demand who took the product when an old row that never said it is corrected", () => {
        const old = { handoverNotes: "Given to Rahul", resolution: "repaired", totalAmount: 500 };
        expect(namesHandover(old)).toBe(false);
        expect(namesHandover({ receivedByName: "Rahul" })).toBe(true);
        expect(namesHandover({ handoverMode: "courier", handoverCourierName: "DTDC" })).toBe(true);
        const edit: ClosingContext = { mode: "edit", defaultPayer: "customer", serialNumber: "SN1", handoverRequired: false };
        const again = detailsOf(buildCloseDetails(readCloseValues(old), edit));
        expect(again).toEqual({ handoverNotes: "Given to Rahul", resolution: "repaired", partsAndServices: [{ name: "Parts and service", cost: 500 }], totalAmount: 500 });
        // It can still be added, and a row that names someone must keep doing so. A new row always has to.
        expect(detailsOf(buildCloseDetails({ ...readCloseValues(old), handover }, edit)).receivedByName).toBe("Rahul");
        expect(errorOf(buildCloseDetails(readCloseValues(old), { ...edit, handoverRequired: true }))).toBe("Enter the name of the person taking the product.");
        expect(errorOf(buildCloseDetails({ ...values, handover: emptyHandover() }, { ...ctx, handoverRequired: false }))).toBe("Enter the name of the person taking the product.");
    });

    it("wants to know who takes the product, and checks the lines and the amount collected", () => {
        expect(errorOf(buildCloseDetails({ ...values, handover: emptyHandover() }, ctx))).toBe("Enter the name of the person taking the product.");
        expect(errorOf(buildCloseDetails({ ...values, handover: { ...emptyHandover(), mode: "courier" } }, ctx))).toBe("Enter the courier the product is sent with.");
        expect(errorOf(buildCloseDetails({ ...values, lines: [{ name: "", cost: "5" }] }, ctx))).toBe("Enter the name of the part or service for each cost.");
        expect(errorOf(buildCloseDetails({ ...values, payment: { ...emptyPayment(), amountCollectedNow: "-5" } }, ctx))).toBe("Amount collected must be a number that is zero or more.");
    });

    it("closed as replaced from stock: the replacement keys, the payable charge and its payer", () => {
        const stockOptions = [{ value: "stk1", label: "Split AC - NEW1", serial: "NEW1" }];
        const details = detailsOf(buildCloseDetails({
            ...values, resolution: "replaced", lines: [{ name: "not written", cost: "999" }], unit: { choice: "stock", stockId: "stk1", newSerial: "" }, customerPayableCharge: "500", chargeNotes: " Upgrade ",
        }, { ...ctx, stockOptions }));
        expect(details).toEqual({
            handoverNotes: "Remote returned",
            resolution: "replaced",
            customerPayableCharge: 500,
            chargeNotes: "Upgrade",
            replacementStockId: "stk1",
            replacements: [{ oldSerial: "SN1", newSerial: "NEW1" }],
            chargeTo: "customer",
            handoverMode: "person",
            receivedByName: "Rahul",
            receivedByPhone: "9800000001",
            paymentMode: "cash",
        });
        // The server stores such a close as a same day replacement and checks it as one.
        expect(checkStatusDetails("same_day_replacement", details, "SN1")).toBeNull();
        expect(errorOf(buildCloseDetails({ ...values, resolution: "replaced", unit: { choice: "stock", stockId: "", newSerial: "" } }, { ...ctx, stockOptions }))).toBe("Please select a replacement unit from stock.");
        expect(errorOf(buildCloseDetails({ ...values, resolution: "replaced", unit: { choice: "stock", stockId: "taken", newSerial: "" } }, { ...ctx, stockOptions }))).toBe("Please select a replacement unit from stock.");
    });

    it("reads a row closed from the mobile app: its total is shown as one line, and saving again keeps it", () => {
        const fromApp = { notes: "Given to Rahul", remarks: "Given to Rahul", resolution: "repaired", handoverNotes: "Given to Rahul", repairCost: 500, totalAmount: 500, paymentMode: "cash", paymentReference: "" };
        const read = readCloseValues(fromApp);
        expect(read).toEqual({
            resolution: "repaired",
            handoverNotes: "Given to Rahul",
            lines: [{ name: "Parts and service", cost: "500" }],
            unit: { choice: "manual", stockId: "", newSerial: "" },
            customerPayableCharge: "",
            chargeNotes: "",
            whoPays: { chargeTo: "customer", reason: "" },
            handover: { mode: "person", receivedByName: "", receivedByPhone: "", courierName: "", docketNumber: "" },
        });
        const again = detailsOf(buildCloseDetails({ ...read, handover: { ...read.handover, receivedByName: "Rahul" } }, { mode: "edit", defaultPayer: "company", serialNumber: "SN1" }));
        expect(again.totalAmount).toBe(500);
        expect(again.partsAndServices).toEqual([{ name: "Parts and service", cost: 500 }]);
        // An old row names no payer, and the customer keeps paying: still none.
        expect(again).not.toHaveProperty("chargeTo");
        // The payment keys are not the editor's to write.
        for (const key of PAYMENT_DETAIL_KEYS) expect(again).not.toHaveProperty(key);
    });

    it("reads a row edited in the mobile app: text costs and a text total", () => {
        const editedInApp = { handoverNotes: "ok", partsAndServices: [{ name: "Board", cost: "2000" }], totalAmount: "2000.00", customerPayableCharge: 0, chargeNotes: "", resolution: "repaired", paymentMode: "cash", chargeTo: "customer", handoverMode: "person", receivedByName: "Rahul" };
        const read = readCloseValues(editedInApp);
        expect(read.lines).toEqual([{ name: "Board", cost: "2000" }]);
        expect(read.handover.receivedByName).toBe("Rahul");
        const again = detailsOf(buildCloseDetails(read, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer", serialNumber: "SN1" }));
        expect(again).toEqual({
            handoverNotes: "ok",
            resolution: "repaired",
            partsAndServices: [{ name: "Board", cost: 2000 }],
            totalAmount: 2000,
            chargeTo: "customer",
            chargeToReason: "",
            handoverMode: "person",
            receivedByName: "Rahul",
            receivedByPhone: "",
            handoverCourierName: "",
            handoverDocketNumber: "",
        });
    });

    it("an edit that leaves the customer the estimate again names no payer, and sends the key empty so the old one goes", () => {
        const edit: ClosingContext = { mode: "edit", defaultPayer: "company", serialNumber: "SN1", handoverRequired: false, estimateOnBill: true };
        const close = (whoPays: { chargeTo: "customer" | "company"; reason: string }, cost: string, more: Partial<ClosingContext>) =>
            detailsOf(buildCloseDetails({ ...readCloseValues({ resolution: "repaired" }), lines: cost ? [{ name: "Labour", cost }] : emptyRepairLines(), whoPays }, { ...edit, ...more }));
        // The company bore the estimate; now the customer pays it after all.
        expect(close({ chargeTo: "customer", reason: "Agreed" }, "", { storedChargeTo: "company" })).toMatchObject({ chargeTo: "", chargeToReason: "Agreed" });
        // The charge that stood in place of the estimate is taken off.
        expect(close({ chargeTo: "customer", reason: "Agreed" }, "", { storedChargeTo: "customer", storedAmount: 300 })).toMatchObject({ chargeTo: "" });
        // Nothing about the charge was changed: the payer stays as it is.
        expect(close({ chargeTo: "customer", reason: "Agreed" }, "", { storedChargeTo: "customer", storedAmount: 0 })).toMatchObject({ chargeTo: "customer" });
        expect(close({ chargeTo: "customer", reason: "Agreed" }, "300", { storedChargeTo: "company" })).toMatchObject({ chargeTo: "customer", totalAmount: 300 });
        expect(close({ chargeTo: "company", reason: "" }, "", { storedChargeTo: "company" })).toMatchObject({ chargeTo: "company" });
    });

    it("keeps a payable charge an older repaired row carries, because it is billed", () => {
        const older = { handoverNotes: "ok", resolution: "repaired", partsAndServices: [], totalAmount: "0.00", customerPayableCharge: 250, chargeNotes: "Visit", receivedByName: "Rahul" };
        const read = readCloseValues(older);
        expect(read.customerPayableCharge).toBe("250");
        const again = detailsOf(buildCloseDetails(read, { mode: "edit", defaultPayer: "customer", serialNumber: "SN1" }));
        expect(again.customerPayableCharge).toBe(250);
        expect(again.chargeNotes).toBe("Visit");
        expect(again.totalAmount).toBe(0);
    });

    it("reads who took the product when the mode key is missing", () => {
        expect(readHandover({ handoverCourierName: "BlueDart", handoverDocketNumber: "H1" })).toEqual({ mode: "courier", receivedByName: "", receivedByPhone: "", courierName: "BlueDart", docketNumber: "H1" });
        expect(readHandover({ handoverMode: "courier", receivedByName: "Rahul" }).mode).toBe("courier");
        expect(readHandover({ handoverMode: "nobody", receivedByName: "Rahul" }).mode).toBe("person");
        expect(readHandover(undefined)).toEqual(emptyHandover());
    });
});

describe("same day replacement", () => {
    const values: ReplacementValues = {
        unit: { choice: "manual", stockId: "", newSerial: " NEW9 " },
        customerPayableCharge: "",
        chargeNotes: "",
        whoPays: customerPays,
        handover: { ...emptyHandover(), receivedByName: "Rahul" },
        payment: emptyPayment(),
    };
    const ctx: ClosingContext = { ...ADD_CUSTOMER, serialNumber: "SN1" };

    it("writes the typed serial, the charge and who takes the replacement", () => {
        const details = detailsOf(buildReplacementDetails(values, ctx));
        expect(details).toEqual({
            customerPayableCharge: 0,
            chargeNotes: "",
            replacements: [{ oldSerial: "SN1", newSerial: "NEW9" }],
            handoverMode: "person",
            receivedByName: "Rahul",
            paymentMode: "cash",
        });
        expect(checkStatusDetails("same_day_replacement", details, "SN1")).toBeNull();
        const charged = detailsOf(buildReplacementDetails({ ...values, customerPayableCharge: "750", chargeNotes: "Out of warranty swap", whoPays: { chargeTo: "company", reason: "Dealer scheme" } }, ctx));
        expect(charged.customerPayableCharge).toBe(750);
        expect(charged.chargeTo).toBe("company");
        expect(charged.chargeToReason).toBe("Dealer scheme");
        expect(charged).not.toHaveProperty("resolution");
        expect(charged).not.toHaveProperty("handoverNotes");
    });

    it("refuses no serial, the unit's own serial, a bad charge and nobody taking it", () => {
        expect(errorOf(buildReplacementDetails({ ...values, unit: { choice: "manual", stockId: "", newSerial: " " } }, ctx))).toBe("Please enter the new serial number.");
        expect(errorOf(buildReplacementDetails({ ...values, unit: { choice: "manual", stockId: "", newSerial: "SN1 " } }, ctx))).toBe("The replacement unit cannot have the same serial number as the unit it replaces.");
        expect(errorOf(buildReplacementDetails({ ...values, customerPayableCharge: "-1" }, ctx))).toBe("Payable charge must be a number that is zero or more.");
        expect(errorOf(buildReplacementDetails({ ...values, handover: emptyHandover() }, ctx))).toBe("Enter the name of the person taking the product.");
    });

    it("reads a stored row, also a close recorded as replaced, and saves it back with its handover note", () => {
        const direct = { customerPayableCharge: 750, chargeNotes: "Swap", replacementStockId: "stk1", replacements: [{ oldSerial: "SN1", newSerial: "NEW1" }], chargeTo: "customer", handoverMode: "person", receivedByName: "Rahul", paymentMode: "cash" };
        expect(readReplacementValues(direct)).toEqual({
            unit: { choice: "manual", stockId: "stk1", newSerial: "NEW1" },
            customerPayableCharge: "750",
            chargeNotes: "Swap",
            whoPays: { chargeTo: "customer", reason: "" },
            handover: { mode: "person", receivedByName: "Rahul", receivedByPhone: "", courierName: "", docketNumber: "" },
        });
        const closedAsReplaced = { ...direct, handoverNotes: "Box given", resolution: "replaced", awaitingServiceCenterReturn: true, customerHandedOver: true, closedAsReplaced: true };
        const read = readReplacementValues(closedAsReplaced);
        expect(read.handoverNotes).toBe("Box given");
        expect(read.closedAsReplaced).toBe(true);
        const again = detailsOf(buildReplacementDetails(read, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer", serialNumber: "SN1" }));
        expect(again).toEqual({
            handoverNotes: "Box given",
            resolution: "replaced",
            customerPayableCharge: 750,
            chargeNotes: "Swap",
            // The stock unit is kept by the server; the editor sends the serial pair.
            replacements: [{ oldSerial: "SN1", newSerial: "NEW1" }],
            chargeTo: "customer",
            chargeToReason: "",
            handoverMode: "person",
            receivedByName: "Rahul",
            receivedByPhone: "",
            handoverCourierName: "",
            handoverDocketNumber: "",
        });
    });

    it("reads a replacement from the mobile app, where the charge is there twice", () => {
        const fromApp = { notes: "", remarks: "", repairCost: 300, customerPayableCharge: 300, chargeNotes: "", replacements: [{ oldSerial: "SN1", newSerial: "NEW2" }], paymentMode: "cash", paymentReference: "" };
        const read = readReplacementValues(fromApp);
        expect(read.customerPayableCharge).toBe("300");
        expect(read.unit.newSerial).toBe("NEW2");
        expect(read).not.toHaveProperty("handoverNotes");
    });
});

describe("rejected", () => {
    it("writes the reason, and who takes the unit back only when it is typed", () => {
        expect(detailsOf(buildRejectedDetails({ reason: " Liquid damage ", handover: emptyHandover() }, { mode: "add" }))).toEqual({ reason: "Liquid damage" });
        const taken = detailsOf(buildRejectedDetails({ reason: "Liquid damage", handover: { ...emptyHandover(), receivedByName: "Rahul" } }, { mode: "add" }));
        expect(taken).toEqual({ reason: "Liquid damage", handoverMode: "person", receivedByName: "Rahul" });
        expect(checkStatusDetails("rejected_for_service", taken, "SN1")).toBeNull();
        expect(errorOf(buildRejectedDetails({ reason: "  ", handover: emptyHandover() }, { mode: "add" }))).toBe("Give the reason the unit is rejected.");
    });

    it("reads the reason the mobile app wrote as a note, and an edit can clear who took it", () => {
        expect(readRejectedValues({ notes: "No parts", remarks: "No parts" }).reason).toBe("No parts");
        expect(readRejectedValues({ reason: "Liquid damage", notes: "other" }).reason).toBe("Liquid damage");
        const cleared = detailsOf(buildRejectedDetails({ reason: "Liquid damage", handover: emptyHandover() }, { mode: "edit" }));
        expect(cleared).toEqual({ reason: "Liquid damage", receivedByName: "", receivedByPhone: "", handoverCourierName: "", handoverDocketNumber: "" });
    });
});

describe("the keys each form owns", () => {
    it("every key a form writes is one of its structured keys, so the editor never shows it as free text", () => {
        const stockOptions = [{ value: "stk1", label: "AC - NEW1", serial: "NEW1" }];
        const handover = { ...emptyHandover(), receivedByName: "Rahul", receivedByPhone: "98" };
        const courierHandover = { ...emptyHandover(), mode: "courier" as const, courierName: "DTDC", docketNumber: "H1" };
        const reasoned = { chargeTo: "company" as const, reason: "Goodwill" };
        const damage = { waterDamage: true, physicalDamage: true };
        const lines = [{ name: "Fan", cost: "10" }];
        const written: Record<string, Record<string, any>[]> = {
            gone_for_service: [
                detailsOf(buildGoneForServiceDetails({ serviceCenter: { ...emptyServiceCenter(), selectedId: "sc1" }, carrier: { ...emptyCarrier(), charge: "10" }, whoPays: reasoned }, { mode: "edit", defaultPayer: "customer", centers: CENTERS })),
                detailsOf(buildGoneForServiceDetails({ serviceCenter: { ...emptyServiceCenter(), mode: "manual", name: "X" }, carrier: { ...emptyCarrier(), mode: "hand_carry", personName: "R" }, whoPays: customerPays }, { ...ADD_CUSTOMER, centers: CENTERS })),
            ],
            in_house_repair: [detailsOf(buildInHouseRepairDetails({ engineerName: "R", lines, whoPays: reasoned, damage, notes: "n" }, { mode: "edit", defaultPayer: "customer" }))],
            back_from_service: [
                detailsOf(buildBackFromServiceDetails({ carrier: { ...emptyCarrier(), charge: "5" }, lines, billDetails: "b", finalEstimate: "f", whoPays: customerPays, informCustomer: true, damage }, { mode: "edit", defaultPayer: "customer", storedChargeTo: "customer" })),
                detailsOf(buildBackFromServiceDetails({ carrier: { ...emptyCarrier(), mode: "hand_carry", personName: "R" }, lines, billDetails: "", finalEstimate: "", whoPays: reasoned, informCustomer: false, damage }, ADD_CUSTOMER)),
            ],
            closed: [
                detailsOf(buildCloseDetails({ resolution: "repaired", handoverNotes: "h", lines, unit: emptyReplacementUnit(), customerPayableCharge: "5", otherCharges: "1", chargeNotes: "c", whoPays: reasoned, handover, payment: { amountCollectedNow: "5", paymentMode: "upi", paymentReference: "r" } }, { ...ADD_CUSTOMER, serialNumber: "SN1" })),
                detailsOf(buildCloseDetails({ resolution: "replaced", handoverNotes: "h", lines, unit: { choice: "stock", stockId: "stk1", newSerial: "" }, customerPayableCharge: "5", chargeNotes: "c", whoPays: reasoned, handover: courierHandover }, { mode: "edit", defaultPayer: "customer", serialNumber: "SN1", stockOptions })),
            ],
            same_day_replacement: [detailsOf(buildReplacementDetails({ unit: { choice: "manual", stockId: "", newSerial: "N" }, customerPayableCharge: "5", otherCharges: "1", lines, chargeNotes: "c", whoPays: reasoned, handover, handoverNotes: "h", closedAsReplaced: true }, { mode: "edit", defaultPayer: "customer", serialNumber: "SN1" }))],
            rejected_for_service: [detailsOf(buildRejectedDetails({ reason: "r", handover: courierHandover }, { mode: "edit" }))],
        };
        for (const [status, rows] of Object.entries(written)) {
            const owned = new Set([...structuredDetailKeys(status), ...PAYMENT_DETAIL_KEYS]);
            for (const details of rows) {
                const unknown = Object.keys(details).filter((key) => !owned.has(key));
                expect(unknown, `${status} writes keys it does not own`).toEqual([]);
            }
            // And nothing is listed that no form of the status ever writes (the stock id is kept by the server on an edit).
            const everWritten = new Set(rows.flatMap((details) => Object.keys(details)));
            const neverWritten = structuredDetailKeys(status).filter((key) => !everWritten.has(key) && key !== "replacementStockId");
            expect(neverWritten, `${status} lists keys it never writes`).toEqual(status === "same_day_replacement" ? [] : neverWritten.filter((key) => key === "never"));
        }
        expect(structuredDetailKeys("in_for_service")).toEqual([]);
        expect(HANDOVER_DETAIL_KEYS).toEqual(["handoverMode", "receivedByName", "receivedByPhone", "handoverCourierName", "handoverDocketNumber"]);
        expect(PAYMENT_DETAIL_KEYS).toEqual(["amountCollectedNow", "paymentMode", "paymentReference"]);
    });

    it("every value a form writes is a scalar, except the two lists the mobile app knows", () => {
        const rows = [
            detailsOf(buildInHouseRepairDetails({ engineerName: "R", lines: [{ name: "Fan", cost: "10" }], whoPays: customerPays, damage: { waterDamage: true, physicalDamage: true }, notes: "n" }, ADD_CUSTOMER)),
            detailsOf(buildBackFromServiceDetails({ carrier: emptyCarrier(), lines: [{ name: "Fan", cost: "10" }], billDetails: "b", finalEstimate: "f", whoPays: customerPays, informCustomer: true, damage: noDamageFound() }, ADD_CUSTOMER)),
            detailsOf(buildReplacementDetails({ unit: { choice: "manual", stockId: "", newSerial: "N" }, customerPayableCharge: "5", chargeNotes: "", whoPays: customerPays, handover: { ...emptyHandover(), receivedByName: "R" } }, { ...ADD_CUSTOMER, serialNumber: "SN1" })),
        ];
        for (const details of rows) {
            for (const [key, value] of Object.entries(details)) {
                if (key === "partsAndServices") {
                    expect(value).toEqual([{ name: "Fan", cost: 10 }]);
                } else if (key === "replacements") {
                    expect(value).toEqual([{ oldSerial: "SN1", newSerial: "N" }]);
                } else {
                    expect(["string", "number", "boolean"], `${key} is not a scalar`).toContain(typeof value);
                }
            }
        }
    });
});

describe("carrying the last trip forward", () => {
    const sent = (id: string, minute: number, details: Record<string, any>) => row(id, "gone_for_service", "SN1", { serviceCenterSource: "registered", serviceCenterId: "sc1", serviceCenterName: "Cool Care", docketNumber: "D1", trackingNumber: "D1", courierName: "BlueDart", outboundCourierCharge: 150, ...details }, minute);
    const back = (id: string, minute: number, details: Record<string, any>) => row(id, "back_from_service", "SN1", { inboundDocketNumber: "R1", docketNumber: "R1", courierName: "DTDC", inboundCourierCharge: 100, courierCharge: 100, serviceChargeOnReturn: 800, repairCost: 800, ...details }, minute);

    it("an old row is carried forward whole, as before: only the newest such row is billed", () => {
        const history = [sent("u1", 0, {}), back("u2", 5, {})];
        expect(outboundPrefill(history, "SN1")).toEqual({
            details: history[0].details,
            carrier: { mode: "courier", courierName: "BlueDart", docketNumber: "D1", personName: "", charge: "150" },
            chargeCarried: true,
        });
        const again = [...history, sent("u3", 10, {})];
        expect(inboundPrefill(again, "SN1")).toEqual({
            carrier: { mode: "courier", courierName: "DTDC", docketNumber: "R1", personName: "", charge: "100" },
            lines: [{ name: "Service center repair", cost: "800" }],
            chargesCarried: true,
        });
    });

    it("a completed trip under the strict rules is billed on its own: its docket and amounts are not repeated", () => {
        const history = [sent("u1", 0, { requestedStatus: "gone_for_service" }), back("u2", 5, { requestedStatus: "back_from_service", partsAndServices: [{ name: "Fan", cost: 800 }] })];
        const out = outboundPrefill(history, "SN1");
        expect(out?.chargeCarried).toBe(false);
        expect(out?.carrier).toEqual({ mode: "courier", courierName: "BlueDart", docketNumber: "", personName: "", charge: "" });
        expect(readServiceCenter(out?.details, CENTERS).selectedId).toBe("sc1");
        const secondTrip = [...history, sent("u3", 10, { requestedStatus: "gone_for_service", docketNumber: "D2", trackingNumber: "D2", outboundCourierCharge: 0 })];
        expect(inboundPrefill(secondTrip, "SN1")).toEqual({
            carrier: { mode: "courier", courierName: "DTDC", docketNumber: "", personName: "", charge: "" },
            lines: [{ name: "", cost: "" }],
            chargesCarried: false,
        });
        // What the prefill avoids: both trips are billed, so repeating the first trip's amounts would bill them twice.
        const bothTrips = [...secondTrip, back("u4", 15, { requestedStatus: "back_from_service", inboundCourierCharge: 0, courierCharge: 0, serviceChargeOnReturn: 0, repairCost: 0 })];
        expect(computeCharges(rma([{ serialNumber: "SN1", serviceCharge: 0 }], bothTrips)).amountDue).toBe(150 + 100 + 800);
    });

    it("takes the newest live row of this unit only, and not a row that records a reversed receive", () => {
        const history = [
            sent("u1", 0, { courierName: "First" }),
            sent("u2", 5, { courierName: "Undone", reversed: true }),
            row("u3", "gone_for_service", "SN2", { courierName: "Other unit" }, 6),
            row("u4", "gone_for_service", "SN1", { reversalOfReceiveAt: "2027-01-02T10:07:00.000Z", reversalReason: "Wrong unit" }, 7),
            sent("u5", 8, { courierName: "Voided", voided: "true" }),
        ];
        expect(outboundPrefill(history, "SN1")?.carrier.courierName).toBe("First");
        expect(outboundPrefill(history, " SN1 ")?.carrier.courierName).toBe("First");
        expect(outboundPrefill(history, "SN3")).toBeNull();
        expect(outboundPrefill(undefined, "SN1")).toBeNull();
        expect(inboundPrefill(history, "SN1")).toBeNull();
        expect(outboundPrefill(history, "")).toBeNull();
    });

    it("rows saved in the same moment keep their stored order", () => {
        const history = [sent("u1", 0, { courierName: "Earlier" }), sent("u2", 0, { courierName: "Later" })];
        expect(outboundPrefill(history, "SN1")?.carrier.courierName).toBe("Later");
    });
});

describe("the bill on the closing forms", () => {
    const unitOut = { serialNumber: "SN1", serviceCharge: 500, inWarranty: false, status: "back_from_service" };
    const history = [
        row("u1", "gone_for_service", "SN1", { requestedStatus: "gone_for_service", serviceCenterName: "Cool Care", dispatchMode: "courier", courierName: "BlueDart", docketNumber: "D1", outboundCourierCharge: 150, chargeTo: "company" }, 0),
        row("u2", "back_from_service", "SN1", { requestedStatus: "back_from_service", receiveMode: "hand_carry", personName: "Suresh", inboundCourierCharge: 0, partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }], serviceChargeOnReturn: 1250, repairCost: 1250, chargeTo: "customer" }, 5),
    ];
    const service = rma([unitOut], history, { payments: [{ amount: 400, paymentMode: "cash", collectedAt: "2027-01-02T10:06:00.000Z" }] });
    const ctx: ClosingContext = { mode: "add", defaultPayer: "customer", serialNumber: "SN1", estimateOnBill: false };
    const typed = { resolution: "repaired" as const, lines: emptyRepairLines(), customerPayableCharge: "", whoPays: customerPays };

    it("shows what the earlier entries bill, with the entry each line can be corrected in", () => {
        const view = unitBillView(withPendingEntry(service, "closed", closingPreviewDetails("closed", typed, ctx)), "SN1");
        expect(view.lines.map(billRow)).toEqual([
            { label: "Courier to service center", detail: "Cool Care, BlueDart, docket D1", amountText: "No charge (company)", editId: "u1", pending: false },
            { label: "Service center repair", detail: "Fan motor, Gas refill", amountText: "Rs. 1250.00", editId: "u2", pending: false },
        ]);
        expect(view.customerTotal).toBe(1250);
        expect(view.companyBorne).toBe(150);
        expect(view.rmaTotal).toBe(1250);
        expect(view.received).toBe(400);
        expect(view.balance).toBe(850);
    });

    it("adds what is typed at close as its own line, without an Edit link, and the totals follow", () => {
        const added = { ...typed, lines: [{ name: "Labour", cost: "300" }] };
        const view = unitBillView(withPendingEntry(service, "closed", closingPreviewDetails("closed", added, ctx)), "SN1");
        expect(billRow(view.lines[2])).toEqual({ label: "Parts and service at close", detail: "", amountText: "Rs. 300.00", editId: "", pending: true });
        expect(view.lines[2].sourceUpdateId).toBe(PENDING_ENTRY_ID);
        expect(view.customerTotal).toBe(1550);
        expect(view.balance).toBe(1150);
        // Borne by the company: listed, and in no total.
        const borne = unitBillView(withPendingEntry(service, "closed", closingPreviewDetails("closed", { ...added, whoPays: { chargeTo: "company", reason: "Goodwill" } }, ctx)), "SN1");
        expect(billRow(borne.lines[2]).amountText).toBe("No charge (company)");
        expect(borne.customerTotal).toBe(1250);
        expect(borne.companyBorne).toBe(450);
    });

    it("is what the server bills once the built row is saved", () => {
        const values: CloseValues = { ...typed, lines: [{ name: "Labour", cost: "300" }], handoverNotes: "", unit: emptyReplacementUnit(), chargeNotes: "", handover: { ...emptyHandover(), receivedByName: "Rahul" }, payment: emptyPayment() };
        const preview = unitBillView(withPendingEntry(service, "closed", closingPreviewDetails("closed", values, ctx)), "SN1");
        const saved = { ...service, statusUpdates: [...history, row("u3", "closed", "SN1", { ...detailsOf(buildCloseDetails(values, ctx)), requestedStatus: "closed" }, 9)] };
        const after = getCollectibleBreakdown(saved);
        expect(after.amountDue).toBe(preview.rmaTotal);
        expect(after.balanceDue).toBe(preview.balance);
        expect(after.companyBorne).toBe(preview.companyBorne);
    });

    it("a replacement shows its payable charge, as a same day replacement row", () => {
        const replaced = { resolution: "replaced" as const, lines: [{ name: "ignored", cost: "999" }], customerPayableCharge: "700", whoPays: customerPays };
        const adding = closingPreviewDetails("closed", replaced, ctx);
        expect(adding).toEqual({ item: "SN1", requestedStatus: "closed", customerPayableCharge: 700, chargeTo: "customer" });
        const view = unitBillView(withPendingEntry(service, "same_day_replacement", adding), "SN1");
        expect(billRow(view.lines[2])).toMatchObject({ label: "Replacement charge", amountText: "Rs. 700.00", pending: true });
        expect(view.customerTotal).toBe(1950);
    });

    it("keeps the estimate from intake on the bill of an old RMA until a charge or the company replaces it", () => {
        // In house from the mobile app: no payer on the row, so the estimate is still billed.
        const old = rma([{ ...unitOut, status: "in_house_repair" }], [row("o1", "in_house_repair", "SN1", { engineerName: "Vendor X" }, 0)]);
        expect(billHasEstimate(old, "SN1")).toBe(true);
        const oldCtx: ClosingContext = { ...ctx, estimateOnBill: true };
        expect(closingPreviewDetails("closed", typed, oldCtx)).toEqual({ item: "SN1", requestedStatus: "closed", totalAmount: 0 });
        const untouched = unitBillView(withPendingEntry(old, "closed", closingPreviewDetails("closed", typed, oldCtx)), "SN1");
        expect(untouched.lines.map(billRow)).toEqual([{ label: "Estimate at intake", detail: "", amountText: "Rs. 500.00", editId: "", pending: false }]);
        expect(untouched.customerTotal).toBe(500);
        // The company bears it: the estimate is off the bill.
        const borne = unitBillView(withPendingEntry(old, "closed", closingPreviewDetails("closed", { ...typed, whoPays: { chargeTo: "company", reason: "Goodwill" } }, oldCtx)), "SN1");
        expect(borne.lines).toEqual([]);
        expect(borne.customerTotal).toBe(0);
        // A charge typed at close replaces the estimate, as it always did.
        const charged = unitBillView(withPendingEntry(old, "closed", closingPreviewDetails("closed", { ...typed, lines: [{ name: "Labour", cost: "300" }] }, oldCtx)), "SN1");
        expect(charged.lines.map((line) => line.label)).toEqual(["Parts and service at close"]);
        expect(charged.customerTotal).toBe(300);
        // Once an entry names a payer there is no estimate to ask about.
        expect(billHasEstimate(service, "SN1")).toBe(false);
    });

    it("says when the estimate is off the bill and no repair charge stands in its place", () => {
        const inHouse = (details: Record<string, any>) => rma([{ ...unitOut, status: "in_house_repair" }], [row("o1", "in_house_repair", "SN1", { engineerName: "Ravi", repairCharge: 0, ...details }, 0)]);
        // The customer pays and no part is typed yet: the estimate is still on the bill.
        expect(estimateLeftOffBill(inHouse({ chargeTo: "customer" }), "SN1")).toBe(0);
        expect(unitBillView(inHouse({ chargeTo: "customer" }), "SN1").customerTotal).toBe(500);
        // The company bears the repair: nothing is missing.
        expect(estimateLeftOffBill(inHouse({ chargeTo: "company" }), "SN1")).toBe(0);
        // Still billed, or a charge took its place.
        expect(estimateLeftOffBill(inHouse({}), "SN1")).toBe(0);
        expect(estimateLeftOffBill(inHouse({ chargeTo: "customer", repairCharge: 200 }), "SN1")).toBe(0);
        expect(estimateLeftOffBill(service, "SN1")).toBe(0);
        // Another unit's charge puts every estimate of the RMA aside when it names no payer, and only its own when it does.
        const two = (details: Record<string, any>) => rma([unitOut, { serialNumber: "SN2", serviceCharge: 0 }], [row("o2", "back_from_service", "SN2", { serviceChargeOnReturn: 200, ...details }, 0)]);
        expect(estimateLeftOffBill(two({}), "SN1")).toBe(500);
        expect(estimateLeftOffBill(two({ chargeTo: "customer" }), "SN1")).toBe(0);
        expect(estimateLeftOffBill(undefined, "SN1")).toBe(0);
    });

    it("counts the charge estimated for the whole RMA as an estimate on the bill when this is the last unit not charged yet", () => {
        const one = rma([{ serialNumber: "SN1", serviceCharge: 0 }], [], { overallServiceCharge: 400 });
        expect(billHasEstimate(one, "SN1")).toBe(true);
        const two = (history: any[] = []) => rma([{ serialNumber: "SN1", serviceCharge: 0 }, { serialNumber: "SN2", serviceCharge: 0 }], history, { overallServiceCharge: 400 });
        // SN2 is still open: a charge on SN1 is added to the 400, and the form must not say it replaces it.
        expect(billHasEstimate(two(), "SN1")).toBe(false);
        expect(unitBillView(withPendingEntry(two(), "closed", closingPreviewDetails("closed", { ...typed, lines: [{ name: "Labour", cost: "200" }] }, ctx)), "SN1").rmaTotal).toBe(600);
        expect(billHasEstimate(two([row("o1", "in_house_repair", "SN2", { repairCharge: 100, chargeTo: "customer" }, 0)]), "SN1")).toBe(true);
        expect(billHasEstimate(rma([{ serialNumber: "SN1", serviceCharge: 0 }], []), "SN1")).toBe(false);
    });

    it("counts the changes waiting on the other units: their charges, and the money they collect", () => {
        const two = { ...rma([unitOut, { serialNumber: "SN2", serviceCharge: 300 }], history, { payments: [{ amount: 400 }] }), collectible: { amountCollected: 400 } };
        const waiting = [
            { serialNumber: "sn2", newStatus: "closed", details: { resolution: "repaired", totalAmount: 700, chargeTo: "customer", amountCollectedNow: 1000 } },
            // The form's own unit is never counted from the waiting list.
            { serialNumber: "SN1", newStatus: "closed", details: { totalAmount: 9999, chargeTo: "customer", amountCollectedNow: 9999 } },
        ];
        const view = unitBillView(withPendingEntry(withWaitingChanges(two, waiting, "SN1"), "closed", closingPreviewDetails("closed", typed, ctx)), "SN1");
        expect(view).toMatchObject({ customerTotal: 1250, rmaTotal: 1950, received: 1400, balance: 550 });
        // An RMA that is already paid by the other form's amount leaves nothing to collect here.
        expect(unitBillView(withWaitingChanges(two, [{ ...waiting[0], details: { ...waiting[0].details, amountCollectedNow: 1550 } }], "SN1"), "SN1").balance).toBe(0);
        // A waiting charge that names no payer puts this unit's estimate aside, and the form sees it.
        const open = rma([{ serialNumber: "SN1", serviceCharge: 300 }, { serialNumber: "SN2", serviceCharge: 300 }], []);
        const unnamed = withWaitingChanges(open, [{ serialNumber: "SN2", newStatus: "closed", details: { totalAmount: 500 } }], "SN1");
        expect(billHasEstimate(unnamed, "SN1")).toBe(false);
        expect(estimateLeftOffBill(unnamed, "SN1")).toBe(300);
        // Nothing waiting: the RMA itself, untouched.
        expect(withWaitingChanges(two, [waiting[1]], "SN1")).toBe(two);
        expect(withWaitingChanges(two, undefined, "SN1")).toBe(two);
        expect(two.statusUpdates).toHaveLength(2);
        const replaced = withWaitingChanges(open, [{ serialNumber: "SN2", newStatus: "closed", details: { resolution: "replaced" } }], "SN1");
        expect(replaced.statusUpdates.at(-1)).toMatchObject({ status: "same_day_replacement", details: { item: "SN2", requestedStatus: "closed" } });
    });

    it("shows the additional charge estimated for the whole RMA apart from the unit's own total", () => {
        const view = unitBillView(rma([{ serialNumber: "SN1", serviceCharge: 0 }], [], { overallServiceCharge: 350 }), "SN1");
        expect(view.customerTotal).toBe(0);
        expect(view.overallEstimate).toBe(350);
        expect(view.rmaTotal).toBe(350);
        expect(unitBillView(service, "SN1").overallEstimate).toBe(0);
    });

    it("follows the RMA when an entry is corrected and the RMA is loaded again", () => {
        const corrected = { ...service, statusUpdates: [history[0], { ...history[1], details: { ...history[1].details, partsAndServices: [{ name: "Fan motor", cost: 600 }], serviceChargeOnReturn: 600, repairCost: 600 } }] };
        const pending = (from: any) => unitBillView(withPendingEntry(from, "closed", closingPreviewDetails("closed", { ...typed, lines: [{ name: "Labour", cost: "300" }] }, ctx)), "SN1");
        expect(pending(service).customerTotal).toBe(1550);
        expect(pending(corrected).customerTotal).toBe(900);
        expect(pending(corrected).balance).toBe(500);
    });

    it("offers no Edit for a charge a transport challan posted as a note", () => {
        const noted = rma([{ serialNumber: "SN1", serviceCharge: 0 }], [row("n1", "informationUpdated", "SN1", { outboundCourierCharge: 90 }, 0)]);
        expect(unitBillView(noted, "SN1").lines.map(billRow)).toEqual([expect.objectContaining({ label: "Courier to service center", amountText: "Rs. 90.00", editId: "" })]);
    });

    it("takes the payments from the server's figures when the RMA carries them, and hides them when it has none", () => {
        const fromServer = { ...service, payments: undefined, collectible: { amountCollected: 1000 } };
        const view = unitBillView(fromServer, "SN1");
        expect(view.received).toBe(1000);
        expect(view.balance).toBe(250);
        const bare = { statusUpdates: history, servicedProducts: [{ items: [unitOut] }] };
        const unknown = unitBillView(bare, "SN1");
        expect(unknown.customerTotal).toBe(1250);
        expect(unknown.received).toBeNull();
        expect(unknown.balance).toBeNull();
    });

    it("the entry being added is the newest row even when the clock is behind the history", () => {
        const added = withPendingEntry(service, "closed", { item: "SN1" }, 0);
        expect(added.statusUpdates).toHaveLength(3);
        expect(added.statusUpdates[2].id).toBe(PENDING_ENTRY_ID);
        expect(new Date(added.statusUpdates[2].updatedAt).getTime()).toBeGreaterThan(new Date(history[1].updatedAt).getTime());
        expect(service.statusUpdates).toHaveLength(2);
        expect(withPendingEntry(undefined, "closed", { item: "SN1" }).statusUpdates).toHaveLength(1);
    });
});

describe("what the operator is shown", () => {
    const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    const nothing = () => undefined;
    const tags = (html: string, name: string) => Array.from(html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))).map((m) => m[0]);
    /** The boxes the operator can type in. Radix renders a hidden radio input beside each choice: that is not one. */
    const textBoxes = (html: string) => tags(html, "input").filter((tag) => !/ type="(radio|checkbox)"/.test(tag));
    const checkedRadio = (html: string) =>
        tags(html, "button").filter((tag) => tag.includes('role="radio"') && tag.includes('aria-checked="true"')).map((tag) => / value="([^"]*)"/.exec(tag)?.[1]);
    /** The disabled attribute itself: the class list always holds words like "disabled:opacity-50". */
    const isDisabled = (tag: string) => / disabled(=""|(?=[\s>]))/.test(tag.replace(/ class="[^"]*"/, ""));

    it("who pays: the two choices, the suggestion with its reason, and a Reason box only against the suggestion", () => {
        const suggested = renderToStaticMarkup(createElement(WhoPaysField, { value: companyBears, onChange: nothing, defaultPayer: "company", hint: "In warranty, no damage marked" }));
        expect(text(suggested)).toBe("Who pays Customer pays Company bears it (no charge) Suggested: Company bears it. In warranty, no damage marked.");
        expect(textBoxes(suggested)).toEqual([]);
        expect(checkedRadio(suggested)).toEqual(["company"]);
        const against = renderToStaticMarkup(createElement(WhoPaysField, { value: customerPays, onChange: nothing, defaultPayer: "company", hint: "In warranty, no damage marked", label: "Who pays for the repair" }));
        expect(text(against)).toContain("Who pays for the repair");
        expect(text(against)).toContain("Reason *");
        expect(textBoxes(against)).toHaveLength(1);
        expect(textBoxes(against)[0]).toContain('placeholder="Why does the customer pay?"');
        expect(checkedRadio(against)).toEqual(["customer"]);
        const keptFromStored = renderToStaticMarkup(createElement(WhoPaysField, { value: customerPays, onChange: nothing, defaultPayer: "company", reasonRequired: false }));
        expect(text(keptFromStored)).toContain("Suggested: Company bears it.");
        expect(text(keptFromStored)).not.toContain("Reason *");
        expect(text(keptFromStored)).toContain("Reason");
    });

    it("the carrier: courier name and docket, or the person, and the charge in both", () => {
        const courier = text(renderToStaticMarkup(createElement(CarrierFields, { value: emptyCarrier(), onChange: nothing, direction: "outbound" })));
        expect(courier).toBe("How is it being sent Courier Hand carry (person taking it) Courier Name Docket / Tracking No. Courier / carrying charge (Rs.)");
        const hand = text(renderToStaticMarkup(createElement(CarrierFields, { value: { ...emptyCarrier(), mode: "hand_carry" }, onChange: nothing, direction: "inbound", note: "Carried forward." })));
        expect(hand).toBe("How did it come back Carried forward. Courier Hand carry (person who brought it) Person Name * Return courier / carrying charge (Rs.)");
    });

    it("the repair lines with their total", () => {
        const html = renderToStaticMarkup(createElement(RepairLinesEditor, { lines: [{ name: "Fan motor", cost: "450" }, { name: "Gas refill", cost: "800.5" }], onChange: nothing, title: "Parts used and repair charges", hint: "Leave empty." }));
        expect(text(html)).toBe("Parts used and repair charges Leave empty. Part / Service Name Cost (Rs.) Part / Service Name Cost (Rs.) Add Part / Service Total Rs. 1250.50");
        expect(html).toContain('value="Fan motor"');
        expect(html).toContain('value="800.5"');
    });

    it("who takes the product: a person or a courier, marked optional where it is", () => {
        const person = text(renderToStaticMarkup(createElement(HandoverFields, { value: emptyHandover(), onChange: nothing })));
        expect(person).toBe("Who is taking the product A person collects it Sent by courier Name * Phone");
        const courier = text(renderToStaticMarkup(createElement(HandoverFields, { value: { ...emptyHandover(), mode: "courier" }, onChange: nothing, required: false, title: "Who is taking the product back" })));
        expect(courier).toBe("Who is taking the product back (optional) A person collects it Sent by courier Courier Name Docket / Tracking No.");
    });

    it("damage found: a mark already on the unit is shown ticked and cannot be taken off", () => {
        const html = renderToStaticMarkup(createElement(DamageFoundTicks, { value: { waterDamage: false, physicalDamage: true }, onChange: nothing, unit: { waterDamage: true, physicalDamage: false } }));
        expect(text(html)).toContain("Water damage (already marked)");
        expect(text(html)).toContain("Physical damage");
        expect(text(html)).not.toContain("Physical damage (already marked)");
        const boxes = Array.from(html.matchAll(/<button\b[^>]*role="checkbox"[^>]*>/g)).map((m) => m[0]);
        expect(boxes).toHaveLength(2);
        expect(boxes[0]).toContain('aria-checked="true"');
        expect(boxes.map(isDisabled)).toEqual([true, false]);
        expect(boxes[1]).toContain('aria-checked="true"');
    });

    it("the service center picker: a new center is said to be saved, unless the firm has no saved centers", () => {
        const typed = { ...emptyServiceCenter(), mode: "manual" as const, name: "New Cool" };
        const withModule = text(renderToStaticMarkup(createElement(ServiceCenterPicker, { value: typed, onChange: nothing, centers: CENTERS, centersOn: true })));
        expect(withModule).toBe("Send To Service Center Choose Registered New service center It will be saved so you can pick it next time. Service Center Name * Phone Address");
        const withoutModule = text(renderToStaticMarkup(createElement(ServiceCenterPicker, { value: typed, onChange: nothing, centers: [], centersOn: false })));
        // The entry editor writes a typed center on the entry only, so it does not promise to save it.
        const inEditor = renderToStaticMarkup(createElement(ServiceCenterPicker, { value: { ...emptyServiceCenter(), mode: "manual" }, onChange: () => undefined, centers: CENTERS, centersOn: true, savesNew: false }));
        expect(inEditor).toContain("Manual Entry");
        expect(inEditor).not.toContain("New service center");
        expect(inEditor).not.toContain("It will be saved");
        expect(withoutModule).toBe("Send To Service Center Manual Entry Service Center Name * Phone Address");
        const picked = text(renderToStaticMarkup(createElement(ServiceCenterPicker, { value: { ...emptyServiceCenter(), selectedId: "sc1" }, onChange: nothing, centers: CENTERS, centersOn: true })));
        expect(picked).toContain("Registered Service Center *");
        expect(picked).toContain("Phone: 9811111111");
        expect(picked).toContain("Address: Karol Bagh");
        expect(picked).not.toContain("is not a saved service center");
        // Text that is no saved center stays in the search with a note; the form is not switched by itself.
        const searching = text(renderToStaticMarkup(createElement(ServiceCenterPicker, { value: { ...emptyServiceCenter(), selectedId: "coo" }, onChange: nothing, centers: CENTERS, centersOn: true })));
        expect(searching).toContain("&quot;coo&quot; is not a saved service center.");
        expect(searching).toContain("Registered Service Center *");
    });

    it("the bill: each line, No charge for what the company bears, Edit on history lines, then total, received and balance", () => {
        const history = [
            row("u1", "gone_for_service", "SN1", { requestedStatus: "gone_for_service", courierName: "BlueDart", outboundCourierCharge: 150, chargeTo: "company" }, 0),
            row("u2", "back_from_service", "SN1", { requestedStatus: "back_from_service", partsAndServices: [{ name: "Fan motor", cost: 450 }], serviceChargeOnReturn: 450, chargeTo: "customer" }, 5),
        ];
        const service = rma([{ serialNumber: "SN1", serviceCharge: 0 }, { serialNumber: "SN2", serviceCharge: 0 }], [...history, row("u9", "back_from_service", "SN2", { serviceChargeOnReturn: 200 }, 6)], { payments: [{ amount: 100 }] });
        const view = unitBillView(withPendingEntry(service, "closed", { item: "SN1", totalAmount: 300, chargeTo: "customer" }), "SN1");
        const html = renderToStaticMarkup(createElement(BillForUnit, { view, onEditEntry: nothing }));
        expect(text(html)).toBe(
            "Bill for this unit Courier to service center BlueDart No charge (company) Edit Service center repair Fan motor Rs. 450.00 Edit "
            + "Parts and service at close (being added now) Rs. 300.00 Customer total Rs. 750.00 Borne by company Rs. 150.00 "
            + "Total for the whole RMA Rs. 950.00 Received so far Rs. 100.00 Balance Rs. 850.00"
        );
        // Without a way to open the editor there are no Edit links.
        expect(text(renderToStaticMarkup(createElement(BillForUnit, { view })))).not.toContain("Edit");
        // One unit, nothing borne, no payments known: only what there is.
        const empty = unitBillView({ statusUpdates: [], servicedProducts: [{ items: [{ serialNumber: "SN1", serviceCharge: 0 }] }] }, "SN1");
        expect(text(renderToStaticMarkup(createElement(BillForUnit, { view: empty })))).toBe("Bill for this unit No charges are recorded for this unit. Customer total Rs. 0.00");
    });
});
