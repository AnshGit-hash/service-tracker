// The delivery challan over generated RMAs: an old RMA prints the lines it always printed,
// and for an RMA made with the current forms the printed amounts add up to the totals.
import { describe, expect, it } from "vitest";
import { deliveryChallanChargeRows, deliveryChallanUnitContent } from "@/lib/utils/delivery-challan-content";
import { computeCharges, getCollectibleBreakdown, unitBill } from "@/lib/utils/service-charges";
import { getCollectibleBreakdown as legacyBreakdown, parseAmount, unitHistoryRows as legacyUnitHistoryRows } from "./helpers/legacy-charges";
import { deliveryChallanUnitText as legacyUnitText } from "./helpers/legacy-delivery-challan";

/** A small seeded generator (mulberry32), so a failing case can be made again from its seed and number. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tools(random: () => number) {
  const chance = (probability: number) => random() < probability;
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  return { chance, int, pick };
}

const SEEDS = [20260102, 11, 424242];
const CASES_PER_SEED = 1500;

const amountRow = (rows: ReturnType<typeof deliveryChallanChargeRows>, label: string) => {
  const text = rows.find((r) => r.label === label)?.amount;
  return text === undefined ? undefined : Number(text.replace("Rs. ", ""));
};

// --- Old RMAs ----------------------------------------------------------------

/** An RMA with only the keys stored before who-pays existed, in any order, repeated, undone, with amounts as text and "null" text. */
function makeOldRma(random: () => number): any {
  const { chance, int, pick } = tools(random);
  const amount = () => pick<any>([0, "0", "0.00", "", null, "null", "abc", 120, 99.5, "450", "1,200", "75.25", -50, int(1, 3000), int(1, 300000) / 100]);
  const text = (...values: any[]) => pick<any>(["", "null", null, 4521, ...values]);
  const put = (details: any, key: string, probability: number, value: () => any) => {
    if (chance(probability)) details[key] = value();
  };
  const serials = ["SN1", "SN2", "SN3"].slice(0, int(1, 3));
  const statusUpdates: any[] = [];
  for (let position = int(0, 10); position > 0; position -= 1) {
    const status = pick([
      "gone_for_service", "gone_for_service", "back_from_service", "back_from_service", "closed", "closed",
      "same_day_replacement", "rejected_for_service", "in_house_repair", "in_for_service", "informationUpdated",
    ]);
    const details: any = {};
    if (!chance(0.05)) details.item = pick(serials);
    if (status === "gone_for_service" || status === "in_house_repair") {
      put(details, "outboundCourierCharge", 0.6, amount);
      put(details, "docketNumber", 0.6, () => text("D1"));
      put(details, "trackingNumber", 0.6, () => text("T1"));
      put(details, "courierName", 0.6, () => text("BlueDart"));
      put(details, "personName", 0.2, () => text("Ravi"));
      put(details, "dispatchMode", 0.2, () => pick(["courier", "hand_carry"]));
      put(details, "serviceCenterName", 0.7, () => text("Cool Care"));
      put(details, "notes", 0.2, () => text("Sent"));
      if (chance(0.08)) details.reversalOfReceiveAt = "2026-01-01T10:01:00.000Z";
    } else if (status === "back_from_service" || status === "informationUpdated") {
      put(details, "inboundDocketNumber", 0.6, () => text("R1"));
      put(details, "docketNumber", 0.6, () => text("R2"));
      put(details, "courierName", 0.6, () => text("DTDC"));
      put(details, "receiveMode", 0.2, () => pick(["courier", "hand_carry"]));
      put(details, "personName", 0.2, () => text("Ravi"));
      put(details, "inboundCourierCharge", 0.6, amount);
      put(details, "courierCharge", 0.6, amount);
      put(details, "serviceChargeOnReturn", 0.6, amount);
      put(details, "repairCost", 0.6, amount);
      put(details, "finalEstimate", 0.3, () => text("about 500"));
      put(details, "note", 0.3, () => text("Serial corrected"));
    } else {
      put(details, "resolution", 0.6, () => text("repaired", "replaced"));
      put(details, "handoverNotes", 0.5, () => text("Tested"));
      put(details, "partsAndServices", 0.5, () => pick<any>([[], "[object Object]", [{ name: "Fan", cost: amount() }], [{ name: "Fan", cost: "250" }, { cost: 10 }, { name: "Labour" }]]));
      put(details, "replacements", 0.3, () => pick<any>([[], "[object Object]", [{ oldSerial: "SN1", newSerial: "N1" }], [{ newSerial: "N2" }]]));
      put(details, "totalAmount", 0.5, amount);
      put(details, "repairCost", 0.5, amount);
      put(details, "customerPayableCharge", 0.5, amount);
      put(details, "otherCharges", 0.2, amount);
      put(details, "chargeNotes", 0.3, () => text("upgrade"));
      put(details, "reason", 0.3, () => text("Beyond repair"));
      put(details, "notes", 0.3, () => text("Customer declined"));
      put(details, "remarks", 0.2, () => text("ok"));
      put(details, "paymentMode", 0.8, () => text("cash", "upi"));
      put(details, "paymentReference", 0.3, () => text("UTR1"));
      put(details, "amountCollectedNow", 0.4, amount);
    }
    if (chance(0.12)) details.reversed = pick<any>([true, "true"]);
    if (chance(0.06)) details.voided = pick<any>([true, "true"]);
    statusUpdates.push({
      ...(chance(0.95) ? { _id: `r${statusUpdates.length}` } : {}),
      status,
      details,
      updatedAt: new Date(Date.UTC(2026, 0, 1, 10, int(0, 8))).toISOString(),
    });
  }
  return {
    rmaCode: "RMA-OLD",
    overallServiceCharge: chance(0.3) ? pick([100, "250", 49.5]) : 0,
    servicedProducts: [{ productName: "Router", items: serials.map((serialNumber) => ({ serialNumber, serviceCharge: chance(0.4) ? pick<any>([300, "150", 20.25]) : 0, inWarranty: chance(0.5) })) }],
    statusUpdates,
    payments: chance(0.5) ? [{ amount: pick<any>([100, "250", 33.5]), paymentMode: "cash" }] : [],
  };
}

describe("delivery challan: old RMAs over generated histories", () => {
  it("prints every unit as it always did, but for a payment mode with nothing collected", () => {
    const seen = { units: 0, withText: 0, modeDropped: 0, modeKept: 0, tables: 0 };
    for (const seed of SEEDS) {
      const random = seededRandom(seed);
      for (let number = 0; number < CASES_PER_SEED; number += 1) {
        const request = makeOldRma(random);
        const place = `seed ${seed}, case ${number}`;
        for (const { serialNumber } of request.servicedProducts[0].items) {
          const rows = legacyUnitHistoryRows(request.statusUpdates, serialNumber);
          const remarks = rows.returned && number % 3 === 0 ? "Board changed" : "";
          const collected = parseAmount(rows.closing?.details?.amountCollectedNow) > 0;
          const before = legacyUnitText(rows, remarks);
          let expected = before;
          if (!collected) {
            expected = before.split("\n").filter((line) => !line.startsWith("Payment Mode: ")).join("\n") || "Status updated without details.";
          }
          expect(deliveryChallanUnitContent(request, serialNumber, remarks), place).toBe(expected);
          seen.units += 1;
          if (expected.includes(": ")) seen.withText += 1;
          if (expected !== before) seen.modeDropped += 1;
          else if (before.includes("Payment Mode: ")) seen.modeKept += 1;
        }

        // The totals block holds the same amounts as before, with what was received and what is left.
        const table = deliveryChallanChargeRows(request);
        const before = legacyBreakdown(request);
        if (table.length > 0) {
          seen.tables += 1;
          expect(amountRow(table, "Total:"), place).toBe(Number(before.amountDue.toFixed(2)));
          expect(amountRow(table, "Received:"), place).toBe(Number(before.amountCollected.toFixed(2)));
          expect(amountRow(table, "Balance:"), place).toBe(Number(before.balanceDue.toFixed(2)));
        } else {
          expect(before.amountDue, place).toBe(0);
        }
      }
    }
    // The generator really reached the cases this test is for.
    for (const [name, times] of Object.entries(seen)) expect(times, name).toBeGreaterThan(300);
  });
});

// --- RMAs made with the current forms -------------------------------------------

/** A unit's life on the current forms: trips and in-house repairs, then a close, a replacement or a refusal. Some rows are then edited by the app. */
function makeNewRma(random: () => number): any {
  const { chance, int, pick } = tools(random);
  const amount = () => pick([0, 0, 60, 120.5, 450, int(1, 3000), int(1, 300000) / 100]);
  let minute = 0;
  let id = 0;
  const statusUpdates: any[] = [];
  const add = (status: string, item: string, details: any) => {
    let stored: any = { item, requestedStatus: status, ...details };
    // The app's edit sheet turns every scalar into text, an empty one into "null" or "".
    if (chance(0.25)) {
      stored = Object.fromEntries(Object.entries(stored).map(([key, value]) => {
        if (key === "item" || key === "chargeTo" || Array.isArray(value)) return [key, value];
        return [key, value === "" ? pick(["null", ""]) : String(value)];
      }));
      if (chance(0.3)) delete stored.partsAndServices;
    }
    if (chance(0.05)) stored.reversed = true;
    statusUpdates.push({ _id: `n${id += 1}`, status, details: stored, updatedAt: new Date(Date.UTC(2026, 11, 1, 10, minute += 1)).toISOString() });
  };
  const work = () => Array.from({ length: int(0, 3) }, () => ({ name: pick(["Fan motor", "Gas refill", "PCB"]), cost: chance(0.3) ? String(amount()) : amount() }));
  const sum = (lines: any[]) => Math.round(lines.reduce((total, line) => total + Number(line.cost), 0) * 100) / 100;
  const payer = () => pick(["customer", "company"]);

  const units = ["U1", "U2", "U3"].slice(0, int(1, 3)).map((serialNumber) => {
    const allCompany = chance(0.25);
    const pays = () => (allCompany ? "company" : payer());
    for (let trip = int(0, 2); trip > 0; trip -= 1) {
      const out = pick(["courier", "hand_carry"]);
      add("gone_for_service", serialNumber, {
        serviceCenterName: "Cool Care", dispatchMode: out, outboundCourierCharge: amount(), chargeTo: pays(),
        ...(out === "courier" ? { courierName: "BlueDart", docketNumber: "D1", trackingNumber: "D1", personName: "" } : { personName: "Ravi", courierName: "", docketNumber: "", trackingNumber: "" }),
      });
      const back = pick(["courier", "hand_carry"]);
      const lines = work();
      const courier = amount();
      add("back_from_service", serialNumber, {
        receiveMode: back, inboundCourierCharge: courier, courierCharge: courier, partsAndServices: lines, serviceChargeOnReturn: sum(lines), repairCost: sum(lines), chargeTo: pays(),
        ...(back === "courier" ? { courierName: "DTDC", inboundDocketNumber: "R1", docketNumber: "R1", personName: "" } : { personName: "Ravi", courierName: "", inboundDocketNumber: "", docketNumber: "" }),
      });
    }
    for (let repair = int(0, 2); repair > 0; repair -= 1) {
      const lines = work();
      add("in_house_repair", serialNumber, { engineerName: "Suresh", partsAndServices: lines, repairCharge: sum(lines), chargeTo: pays(), notes: "" });
    }
    const handover = chance(0.5)
      ? { handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: "9876543210" }
      : { handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "HD1" };
    const ending = pick(["closed", "same_day_replacement", "rejected_for_service"]);
    if (ending === "rejected_for_service") add(ending, serialNumber, { ...(chance(0.5) ? { reason: "Beyond repair" } : { notes: "Beyond repair" }), ...handover });
    else if (ending === "closed") {
      const lines = work();
      add(ending, serialNumber, { resolution: "repaired", handoverNotes: "", partsAndServices: lines, totalAmount: sum(lines), otherCharges: chance(0.2) ? amount() : 0, chargeTo: pays(), paymentMode: "cash", amountCollectedNow: 0, ...handover });
    } else {
      add(ending, serialNumber, { replacements: [{ oldSerial: serialNumber, newSerial: "N1" }], customerPayableCharge: amount(), chargeNotes: "", chargeTo: pays(), paymentMode: "cash", paymentReference: "", ...handover });
      if (chance(0.3)) {
        statusUpdates.push({ _id: `n${id += 1}`, status: "informationUpdated", updatedAt: new Date(Date.UTC(2026, 11, 1, 10, minute += 1)).toISOString(),
          details: { item: serialNumber, note: "Sent on challan TC-1", outboundCourierCharge: amount(), chargeTo: "company" } });
      }
    }
    return { serialNumber, serviceCharge: chance(0.5) ? pick([300, 150.25]) : 0, inWarranty: allCompany };
  });
  return {
    rmaCode: "RMA-NEW",
    overallServiceCharge: chance(0.4) ? pick([100, 75.5]) : 0,
    servicedProducts: [{ productName: "AC", items: units }],
    statusUpdates,
    payments: chance(0.5) ? [{ amount: pick([100, 250.75]), paymentMode: "cash" }] : [],
  };
}

/** The sum of a unit's lines that are a label and an amount ("Work done: ..." only explains one of them). */
const printedAmounts = (text: string) => {
  let paise = 0;
  for (const line of text.split("\n")) {
    const amount = /^[^:()]+: Rs\. (-?\d+\.\d{2})$/.exec(line);
    if (amount) paise += Math.round(Number(amount[1]) * 100);
  }
  return paise;
};

describe("delivery challan: RMAs made with the current forms, over generated histories", () => {
  it("prints amounts that add up to the totals, and no amount on a unit the company bears", () => {
    const seen = { units: 0, companyOnly: 0, withOverall: 0, withEstimate: 0, replacedWithHandover: 0, refusedWithHandover: 0 };
    for (const seed of SEEDS) {
      const random = seededRandom(seed);
      for (let number = 0; number < CASES_PER_SEED; number += 1) {
        const request = makeNewRma(random);
        const place = `seed ${seed}, case ${number}`;
        const charges = computeCharges(request);
        let printed = 0;
        let everyUnitFromItsBill = true;
        for (const { serialNumber } of request.servicedProducts[0].items) {
          const ofUnit = request.statusUpdates.filter((u: any) => u.details.item === serialNumber && !u.details.reversed);
          const text = deliveryChallanUnitContent(request, serialNumber);
          const bill = unitBill(request, serialNumber);
          seen.units += 1;
          expect(text, place).not.toMatch(/null|undefined|NaN|\[object/);
          expect(text, place).not.toContain("Payment Mode");

          // A unit that was only refused has no entry that says who pays and prints the old way.
          if (!ofUnit.some((u: any) => u.details.chargeTo)) everyUnitFromItsBill = false;
          else {
            expect(printedAmounts(text), `${place}: ${serialNumber}\n${text}`).toBe(Math.round(bill.customerTotal * 100));
            printed += printedAmounts(text);
          }
          if (bill.companyBorne > 0 && bill.customerTotal === 0) {
            seen.companyOnly += 1;
            expect(text, place).toContain("No charge");
            if (ofUnit.every((u: any) => u.details.chargeTo !== "customer")) expect(text, place).not.toContain("Rs.");
          }
          const last = ofUnit.filter((u: any) => ["closed", "same_day_replacement", "rejected_for_service"].includes(u.status)).pop();
          if (last) {
            expect(text, place).toMatch(/Handed over to: Ramesh Kumar, 9876543210|Sent by courier: BlueDart, docket HD1/);
            if (last.status === "same_day_replacement") seen.replacedWithHandover += 1;
            if (last.status === "rejected_for_service") seen.refusedWithHandover += 1;
          }
        }

        const table = deliveryChallanChargeRows(request);
        const screen = getCollectibleBreakdown(request);
        if (table.length === 0) {
          expect(screen.amountDue, place).toBe(0);
          expect(printed, place).toBe(0);
          continue;
        }
        const total = Math.round(amountRow(table, "Total:")! * 100);
        const overall = Math.round((amountRow(table, "Additional Service Charge:") ?? 0) * 100);
        expect(total, place).toBe(Math.round(Number(screen.amountDue.toFixed(2)) * 100));
        if (everyUnitFromItsBill) expect(printed + overall, place).toBe(total);
        // The rows above the total add up to it.
        const above = ["Service Charges:", "Courier / Delivery Charges:", "Additional Service Charge:", "Other Charges:"]
          .reduce((sum, label) => sum + Math.round((amountRow(table, label) ?? 0) * 100), 0);
        expect(above, place).toBe(total);
        if (overall > 0) seen.withOverall += 1;
        if (charges.lines.some((line) => line.kind === "intake_estimate")) seen.withEstimate += 1;
      }
    }
    for (const [name, times] of Object.entries(seen)) expect(times, name).toBeGreaterThan(50);
  });
});
