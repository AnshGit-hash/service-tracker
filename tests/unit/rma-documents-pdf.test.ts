// The RMA slip and the delivery challan drawn by the real generators (tests/ws/setup.ts replaces them
// for every other test). What is printed is decided and tested in rma-slip-content.ts and
// delivery-challan-content.ts; here the documents only have to be drawn without failing and carry those lines.
//
// The tests write no file. To look at the documents, set PDF_SAMPLE_DIR to a folder inside the system's
// temp folder: each test then writes its PDF there. Any other folder is refused, so none ends up in the repo.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { jsPDF } from "jspdf";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DAMAGE_NOTICE } from "@/lib/utils/status-details";

const uploads = vi.hoisted(() => [] as Buffer[]);

// Nothing leaves the machine: the upload is kept in memory and no storage use is recorded.
vi.mock("minio", () => ({
    Client: class {
        async putObject(_bucket: string, _name: string, buffer: Buffer) { uploads.push(buffer); }
        async removeObject() {}
    },
}));
vi.mock("@/lib/entitlements/limits", () => ({ recordStoredFile: async () => undefined }));

const real = () => vi.importActual<typeof import("@/lib/pdf-utils")>("@/lib/pdf-utils");

/** Text of a jsPDF document (its content streams are not compressed). */
const pdfText = (buffer: Buffer) => buffer.toString("latin1").replace(/\\([()\\])/g, "$1");
/** The text of each page, in page order: every page is one content stream. */
const pageTexts = (buffer: Buffer) => pdfText(buffer).split("endstream").slice(0, -1).filter((part) => part.includes("BT"));

const MM = 72 / 25.4;
const PAGE_HEIGHT = 297;
interface Placed { text: string; x: number; y: number; size: number }
/** Every piece of text of a page with its place in mm from the top left corner. */
function placedTexts(page: string): Placed[] {
    const placed: Placed[] = [];
    for (const block of page.match(/BT\n[\s\S]*?\nET/g) ?? []) {
        const size = Number(/ ([\d.]+) Tf/.exec(block)?.[1]);
        const leading = Number(/([\d.]+) TL/.exec(block)?.[1]);
        const start = /(-?[\d.]+) (-?[\d.]+) Td/.exec(block);
        if (!start) throw new Error(`No position in: ${block}`);
        // The lines of one text call follow each other at the leading.
        [...block.matchAll(/^(?:T\* )?\((.*)\) Tj$/gm)].forEach((line, index) => {
            placed.push({ text: line[1], size, x: Number(start[1]) / MM, y: PAGE_HEIGHT - (Number(start[2]) - index * leading) / MM });
        });
    }
    return placed;
}
const FOOTER = "Powered by Smart Care";
const lowestText = (page: string) => Math.max(...placedTexts(page).filter((t) => t.text !== FOOTER).map((t) => t.y));
const count = (text: string, piece: string) => text.split(piece).length - 1;

function keepSample(name: string, buffer: Buffer) {
    const folder = process.env.PDF_SAMPLE_DIR;
    if (!folder) return;
    const inTemp = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(folder));
    if (inTemp === "" || inTemp.startsWith("..") || path.isAbsolute(inTemp)) {
        throw new Error(`PDF_SAMPLE_DIR must be a folder inside ${os.tmpdir()} (got "${folder}").`);
    }
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), buffer);
}

const FIRM = { name: "Cool Point Services", address: "12 Station Road, Golghar, Gorakhpur, Uttar Pradesh 273001", email: "care@coolpoint.test", phone: "9000000001" };
const CONTACT = { name: "Ramesh Kumar", address: "44 Civil Lines, Gorakhpur", phone: "9876543210", email: "ramesh@example.test" };

let minute = 0;
const at = () => new Date(Date.UTC(2026, 11, 20, 10, minute++)).toISOString();
let rowId = 0;
const entry = (status: string, item: string, details: Record<string, any>) => ({
    _id: `pdf-row-${++rowId}`,
    status,
    updatedAt: at(),
    details: { item, ...(status === "informationUpdated" ? {} : { requestedStatus: status }), ...details },
});

const unitOf = (serialNumber: string, extra: Record<string, any> = {}) => ({
    serialNumber,
    problemDescription: "Not cooling",
    purchaseDate: "2026-03-01",
    inWarranty: false,
    serviceCharge: 0,
    status: "closed",
    closedAt: new Date(Date.UTC(2026, 11, 22)).toISOString(),
    ...extra,
});

/** A long list of repair lines: it has to wrap inside its cell. */
const LONG_WORK = [
    ["Compressor replaced", 4200], ["Gas refill R32", 1800], ["Capacitor 45 MFD", 350], ["Fan motor (outdoor unit)", 1450],
    ["PCB repair with relay change", 900], ["Copper pipe 3 m with insulation", 1200], ["Drain pipe cleaning", 150],
    ["Thermostat sensor", 280], ["Remote control", 320], ["Service and labour", 600],
].map(([name, cost]) => ({ name, cost }));
const LONG_WORK_TOTAL = LONG_WORK.reduce((sum, line) => sum + (line.cost as number), 0);

function challanRma() {
    minute = 0;
    return {
        _id: "rma-1",
        rmaCode: "RMA-2612-0042",
        createdAt: new Date(Date.UTC(2026, 11, 18)).toISOString(),
        overallServiceCharge: 0,
        servicedProducts: [
            { productName: "Split AC 1.5 Ton", modelNo: "CP-18INV", items: [unitOf("AC1001"), unitOf("AC1002", { inWarranty: true })] },
            { productName: "Water Purifier", modelNo: "AquaPure 7", items: [unitOf("WP2001", { inWarranty: true, physicalDamage: true }), unitOf("WP2002")] },
        ],
        statusUpdates: [
            // AC1001: out of warranty, the customer pays for a long list of work.
            entry("gone_for_service", "AC1001", { serviceCenterSource: "registered", serviceCenterName: "Zoel India", dispatchMode: "courier", courierName: "BlueDart", docketNumber: "BD-778812", trackingNumber: "BD-778812", outboundCourierCharge: 180, chargeTo: "customer" }),
            entry("back_from_service", "AC1001", { receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: "DT-55120", docketNumber: "DT-55120", inboundCourierCharge: 220, courierCharge: 220, partsAndServices: LONG_WORK, serviceChargeOnReturn: LONG_WORK_TOTAL, repairCost: LONG_WORK_TOTAL, billDetails: "ZI/2612/118", chargeTo: "customer", informCustomer: true }),
            entry("closed", "AC1001", { resolution: "repaired", handoverNotes: "Cooling tested for two hours.", partsAndServices: [{ name: "Wall bracket", cost: 450 }], totalAmount: 450, chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: "9876543210", amountCollectedNow: 5000, paymentMode: "upi", paymentReference: "UTR884201" }),
            // AC1002: in warranty, two trips, everything borne by the company, sent back by courier.
            entry("gone_for_service", "AC1002", { serviceCenterSource: "manual", serviceCenterName: "Cool Care", dispatchMode: "hand_carry", personName: "Ravi", outboundCourierCharge: 100, chargeTo: "company" }),
            entry("back_from_service", "AC1002", { receiveMode: "hand_carry", personName: "Ravi", inboundCourierCharge: 100, courierCharge: 100, partsAndServices: [{ name: "PCB repair", cost: 900 }], serviceChargeOnReturn: 900, repairCost: 900, chargeTo: "company" }),
            entry("gone_for_service", "AC1002", { serviceCenterSource: "registered", serviceCenterName: "Cool Care", dispatchMode: "courier", courierName: "BlueDart", docketNumber: "BD-779001", trackingNumber: "BD-779001", outboundCourierCharge: 180, chargeTo: "company" }),
            entry("back_from_service", "AC1002", { receiveMode: "courier", courierName: "BlueDart", inboundDocketNumber: "BD-779450", docketNumber: "BD-779450", inboundCourierCharge: 180, courierCharge: 180, partsAndServices: [{ name: "PCB replaced", cost: 3200 }], serviceChargeOnReturn: 3200, repairCost: 3200, chargeTo: "company" }),
            entry("closed", "AC1002", { resolution: "repaired", chargeTo: "company", handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "BD-780012", paymentMode: "cash" }),
            // WP2001: in warranty but marked with physical damage, repaired in-house, the customer pays.
            entry("in_house_repair", "WP2001", { engineerName: "Suresh", partsAndServices: [{ name: "Filter housing", cost: 650 }, { name: "Service", cost: 200 }], repairCharge: 850, chargeTo: "customer", physicalDamage: true }),
            entry("closed", "WP2001", { resolution: "repaired", chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh Kumar" }),
            // WP2002: older entries, as the mobile app stores them.
            { _id: "pdf-old-1", status: "gone_for_service", updatedAt: at(), details: { item: "WP2002", docketNumber: "OLD-1", trackingNumber: "OLD-1", courierName: "DTDC", outboundCourierCharge: 60 } },
            { _id: "pdf-old-2", status: "back_from_service", updatedAt: at(), details: { item: "WP2002", inboundDocketNumber: "OLD-2", docketNumber: "OLD-2", courierName: "DTDC", inboundCourierCharge: 60, courierCharge: 60, serviceChargeOnReturn: 400, repairCost: 400 } },
            { _id: "pdf-old-3", status: "rejected_for_service", updatedAt: at(), details: { item: "WP2002", notes: "Customer declined the estimate", paymentMode: "cash" } },
        ],
        payments: [{ amount: 5000, paymentMode: "upi", paymentReference: "UTR884201", collectedAt: at() }],
    };
}

beforeEach(() => {
    uploads.length = 0;
});

describe("delivery challan PDF", () => {
    it("is drawn for units of every kind and carries their lines and the totals", async () => {
        const { generateDeliveryChallan } = await real();
        await generateDeliveryChallan(null, FIRM, CONTACT, challanRma(), "Anita", ["AC1001", "AC1002", "WP2001", "WP2002"]);
        expect(uploads).toHaveLength(1);
        keepSample("sample-delivery-challan.pdf", uploads[0]);
        const text = pdfText(uploads[0]);

        // The customer's unit: amounts, and the long list of work wrapped over several lines.
        expect(text).toContain("Courier to service center: Rs. 180.00");
        expect(text).toContain(`Service center repair: Rs. ${LONG_WORK_TOTAL.toFixed(2)}`);
        expect(text).toContain("Compressor replaced (Rs. 4200.00)");
        expect(text).toContain("Service and labour (Rs.");
        expect(text).toContain("Handed over to: Ramesh Kumar, 9876543210");
        expect(text).toContain("Payment Mode: upi");
        // The company's unit: no amount of it is printed.
        expect(text).toContain("Hand Carried (Out): Ravi");
        expect(text).toContain("Service center repair: No charge");
        expect(text).toContain("Work done: PCB replaced");
        expect(text).toContain("Sent by courier: BlueDart, docket BD-780012");
        expect(text).not.toContain("3200.00");
        expect(text).not.toContain("Payment Mode: cash");
        // In-house, and the older unit printed the old way.
        expect(text).toContain("In-house repair: Rs. 850.00");
        expect(text).toContain("Service Charge (Return): Rs. 400.00");
        // Totals: service 11250 + 450 + 850 + 400, courier 180 + 220 + 60 + 60.
        expect(text).toContain("Total:");
        expect(text).toContain("Rs. 13470.00");
        expect(text).toContain("Received:");
        expect(text).toContain("Rs. 5000.00");
        expect(text).toContain("Balance:");
        expect(text).toContain("Rs. 8470.00");
        expect(text).not.toContain("Total Amount to Collect");
        expect(text.match(/Customer Signature/g)).toHaveLength(1);
    });

    it("names the estimate of a unit that is still in the shop", async () => {
        const { generateDeliveryChallan } = await real();
        const request = challanRma();
        request.servicedProducts[0].items = [unitOf("SHOP1"), unitOf("SHOP2", { serviceCharge: 500 })];
        request.servicedProducts.splice(1);
        request.statusUpdates = [
            entry("in_house_repair", "SHOP1", { engineerName: "Suresh", partsAndServices: [{ name: "Fan", cost: 300 }], repairCharge: 300, chargeTo: "customer" }),
            entry("closed", "SHOP1", { resolution: "repaired", handoverMode: "person", receivedByName: "Ramesh Kumar" }),
        ];
        await generateDeliveryChallan(null, FIRM, CONTACT, request, "Anita", ["SHOP1"]);
        const text = pdfText(uploads[0]);
        expect(text).toContain("Estimate for units not on this challan:");
        expect(text).toContain("Rs. 500.00");
    });

    it("keeps the signatures on the page when the tables run long", async () => {
        const { generateDeliveryChallan } = await real();
        const request = challanRma();
        const serials: string[] = [];
        for (let i = 1; i <= 9; i += 1) {
            const serial = `LONG${i}`;
            serials.push(serial);
            request.servicedProducts[0].items.push(unitOf(serial));
            request.statusUpdates.push(
                entry("in_house_repair", serial, { engineerName: "Suresh", partsAndServices: LONG_WORK, repairCharge: LONG_WORK_TOTAL, chargeTo: "customer" }),
                entry("closed", serial, { resolution: "repaired", handoverNotes: "Tested.", chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh Kumar" })
            );
        }
        await generateDeliveryChallan(null, FIRM, CONTACT, request, "Anita", serials);
        keepSample("sample-delivery-challan-long.pdf", uploads[0]);
        const text = pdfText(uploads[0]);
        const pages = pageTexts(uploads[0]);
        expect(pages.length).toBeGreaterThan(1);
        // A unit is not cut in two by a page break: its first and last lines are on the same page.
        for (const page of pages) {
            expect(count(page, "In-house repair: Rs.")).toBe(count(page, "Handed over to: Ramesh Kumar"));
        }
        expect(pages.reduce((sum, page) => sum + count(page, "In-house repair: Rs."), 0)).toBe(9);
        // Total, Received and Balance are on one page, and so are the receipt line and the signatures.
        const totalsPage = pages.findIndex((page) => page.includes("Total:"));
        expect(pages[totalsPage]).toContain("Received:");
        expect(pages[totalsPage]).toContain("Balance:");
        const lastPage = pages[pages.length - 1];
        expect(count(text, "Received the above mentioned product")).toBe(1);
        expect(count(text, "Customer Signature")).toBe(1);
        expect(lastPage).toContain("Received the above mentioned product");
        expect(lastPage).toContain("Issued By: Anita");
        expect(lastPage).toContain("Customer Signature");
    });

    it("never cuts the last unit, the totals or the signatures, whatever room is left on the page", async () => {
        const { generateDeliveryChallan } = await real();
        let moved = 0;
        // The close note grows line by line, so the end of the tables passes every place on the page.
        for (let lines = 1; lines <= 64; lines += 1) {
            uploads.length = 0;
            const request: any = challanRma();
            request.servicedProducts = [{ productName: "Split AC", modelNo: "X", items: [unitOf("FIT1"), unitOf("FIT2")] }];
            request.statusUpdates = [
                entry("closed", "FIT1", { resolution: "repaired", handoverNotes: Array.from({ length: lines }, (_, i) => `note ${i + 1}`).join("\n"), chargeTo: "customer", handoverMode: "person", receivedByName: "First Taker" }),
                entry("closed", "FIT2", { resolution: "repaired", partsAndServices: [{ name: "Bracket", cost: 450 }], totalAmount: 450, chargeTo: "customer", handoverMode: "person", receivedByName: "Second Taker" }),
            ];
            await generateDeliveryChallan(null, FIRM, CONTACT, request, "Anita", ["FIT1", "FIT2"]);
            if (lines === 38) keepSample("sample-delivery-challan-page-end.pdf", uploads[0]);
            const pages = pageTexts(uploads[0]);
            const place = `${lines} lines`;
            const pageOf = (text: string) => {
                const at = pages.map((page, index) => (placedTexts(page).some((t) => t.text === text) ? index : -1)).filter((index) => index >= 0);
                expect(at, `${place}: ${text}`).toHaveLength(1);
                return at[0];
            };
            if (pages.length > 1) moved += 1;
            // Nothing runs into the footer line, and the signatures stay well above it.
            for (const page of pages) expect(lowestText(page), place).toBeLessThanOrEqual(PAGE_HEIGHT - 14);
            const signature = placedTexts(pages[pages.length - 1]).find((t) => t.text === "Customer Signature")!;
            expect(signature.y, place).toBeLessThanOrEqual(PAGE_HEIGHT - 20);
            expect(pageOf("Customer Signature"), place).toBe(pageOf("Received the above mentioned product(s) in good condition."));
            expect(pageOf("Customer Signature"), place).toBe(pageOf("Issued By: Anita"));
            // The totals are whole, and so is the second unit.
            expect(pageOf("Courier / Delivery Charges:"), place).toBe(pageOf("Balance:"));
            if (lines <= 50) expect(pageOf("SN: FIT2"), place).toBe(pageOf("Handed over to: Second Taker"));
            // The first unit starts under the title, and is whole while it fits on one page.
            const titlePage = pages.findIndex((page) => placedTexts(page).some((t) => t.text === "Resolution Details"));
            expect(pageOf("SN: FIT1"), place).toBe(titlePage);
            if (lines <= 50) expect(pageOf("Handed over to: First Taker"), place).toBe(titlePage);
        }
        expect(moved).toBeGreaterThan(20);
    });

    it("is drawn for an RMA with only older entries, with the new totals block", async () => {
        const { generateDeliveryChallan } = await real();
        const request = challanRma();
        request.statusUpdates = request.statusUpdates.filter((update: any) => update.details.item === "WP2002");
        request.payments = [];
        await generateDeliveryChallan(null, FIRM, CONTACT, request, "Anita", ["WP2002"]);
        keepSample("sample-delivery-challan-older-entries.pdf", uploads[0]);
        const text = pdfText(uploads[0]);
        expect(text).toContain("Outbound Docket: OLD-1");
        expect(text).toContain("Return Courier Charge: Rs. 60.00");
        expect(text).toContain("Service Charges:");
        expect(text).toContain("Rs. 520.00");
        expect(text).toContain("Received:");
        expect(text).not.toContain("No charge");
    });
});

describe("RMA slip PDF", () => {
    const slipRma = (marked: boolean) => ({
        rmaCode: "RMA-2612-0042",
        createdAt: new Date(Date.UTC(2026, 11, 18)).toISOString(),
        overallServiceCharge: 100,
        servicedProducts: [
            {
                productName: "Split AC 1.5 Ton", modelNo: "CP-18INV",
                items: [
                    unitOf("AC1001", { status: "in_for_service", inWarranty: true, serviceCharge: 0, waterDamage: marked, problemDescription: "Not cooling, water dripping from the indoor unit since the last service" }),
                    unitOf("AC1002", { status: "in_for_service", inWarranty: true, serviceCharge: 250 }),
                ],
            },
            { productName: "Water Purifier", modelNo: "AquaPure 7", items: [unitOf("WP2001", { status: "in_for_service", inWarranty: false, serviceCharge: 0, waterDamage: marked, physicalDamage: marked, problemDescription: "" })] },
        ],
    });

    it("marks the damaged units and prints the notice", async () => {
        const { generateRmaSlip } = await real();
        await generateRmaSlip(null, FIRM, CONTACT, slipRma(true), "Anita");
        expect(uploads).toHaveLength(1);
        keepSample("sample-rma-slip.pdf", uploads[0]);
        const text = pdfText(uploads[0]);
        expect(text).toContain("Water damage");
        expect(text).toContain("Water and physical damage");
        // The notice is wrapped over lines: its first and last words are there.
        expect(text).toContain(`* ${DAMAGE_NOTICE.slice(0, 40)}`);
        expect(text).toContain(DAMAGE_NOTICE.slice(-30));
        expect(text).toContain("* This is just an estimate.");
        expect(text).toContain("Generated By: Anita");
        expect(text.match(/Customer Signature/g)).toHaveLength(1);
    });

    it("keeps the notice between the page margins", async () => {
        const { generateRmaSlip } = await real();
        await generateRmaSlip(null, FIRM, CONTACT, slipRma(true), "Anita");
        const texts = placedTexts(pageTexts(uploads[0])[0]);
        const first = texts.findIndex((t) => t.text.startsWith("* Units marked"));
        const last = texts.findIndex((t) => t.text !== "" && DAMAGE_NOTICE.endsWith(t.text));
        const notice = texts.slice(first, last + 1);
        expect(notice.map((t) => t.text).join(" ")).toBe(`* ${DAMAGE_NOTICE}`);
        const ruler = new jsPDF();
        ruler.setFont("helvetica", "italic");
        for (const line of notice) {
            ruler.setFontSize(line.size);
            expect(line.x).toBeCloseTo(14, 1);
            expect(line.x + ruler.getTextWidth(line.text)).toBeLessThanOrEqual(210 - 14.2);
        }
    });

    it("keeps the notes and the signatures above the footer on a slip with many units", async () => {
        const { generateRmaSlip } = await real();
        let moved = 0;
        for (let units = 12; units <= 40; units += 1) {
            uploads.length = 0;
            const request = slipRma(true);
            for (let i = 1; i <= units; i += 1) request.servicedProducts[0].items.push(unitOf(`MANY${i}`, { serviceCharge: 10 }));
            await generateRmaSlip(null, FIRM, CONTACT, request, "Anita");
            if (units === 19) keepSample("sample-rma-slip-many-units.pdf", uploads[0]);
            const pages = pageTexts(uploads[0]);
            if (pages.length > 1) moved += 1;
            for (const page of pages) expect(lowestText(page), `${units} units`).toBeLessThanOrEqual(PAGE_HEIGHT - 14);
            const signature = placedTexts(pages[pages.length - 1]).find((t) => t.text === "Customer Signature")!;
            expect(signature.y, `${units} units`).toBeLessThanOrEqual(PAGE_HEIGHT - 20);
        }
        expect(moved).toBeGreaterThan(5);
    });

    it("prints neither a mark nor the notice when no unit is marked", async () => {
        const { generateRmaSlip } = await real();
        await generateRmaSlip(null, FIRM, CONTACT, slipRma(false), "Anita");
        keepSample("sample-rma-slip-no-damage.pdf", uploads[0]);
        const text = pdfText(uploads[0]);
        expect(text).not.toMatch(/damage/i);
        expect(text).toContain("* This is just an estimate.");
        expect(text).toContain("Generated By: Anita");
    });

    it("prints the notice when no charge was estimated", async () => {
        const { generateRmaSlip } = await real();
        const request = slipRma(true);
        request.overallServiceCharge = 0;
        request.servicedProducts[0].items[1].serviceCharge = 0;
        await generateRmaSlip(null, FIRM, CONTACT, request, "Anita");
        const text = pdfText(uploads[0]);
        expect(text).not.toContain("* This is just an estimate.");
        expect(text).toContain(`* ${DAMAGE_NOTICE.slice(0, 40)}`);
    });
});
