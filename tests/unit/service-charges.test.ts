import { describe, expect, it } from "vitest";
import {
  allocateEvenly,
  computeCharges,
  getCollectibleBreakdown,
  isFlagSet,
  parseAmount,
  unitBill,
  unitHistoryRows,
} from "@/lib/utils/service-charges";
import { readChargeTo } from "@/lib/utils/status-details";
import { closedRepaired, rma, row, sentAndReturned, unit } from "./charge-fixtures";
import {
  computeCharges as legacyComputeCharges,
  getCollectibleBreakdown as legacyGetCollectibleBreakdown,
} from "./helpers/legacy-charges";

const totals = (request: any) => {
  const b = getCollectibleBreakdown(request);
  return {
    service: b.serviceCharge,
    courier: b.courierCharge,
    other: b.otherCharges,
    due: b.amountDue,
    collected: b.amountCollected,
    balance: b.balanceDue,
  };
};

describe("what the customer owes: amounts that must not move", () => {
  it("an RMA with nothing recorded owes nothing", () => {
    expect(totals(rma({}))).toEqual({ service: 0, courier: 0, other: 0, due: 0, collected: 0, balance: 0 });
    expect(totals({})).toEqual({ service: 0, courier: 0, other: 0, due: 0, collected: 0, balance: 0 });
    expect(totals(null)).toEqual({ service: 0, courier: 0, other: 0, due: 0, collected: 0, balance: 0 });
  });

  it("bills the intake estimate while no service charge is recorded", () => {
    const request = rma({ units: [unit("SN1", 300), unit("SN2", 200)], overallServiceCharge: 100 });
    expect(totals(request)).toMatchObject({ service: 600, courier: 0, due: 600, balance: 600 });
    expect(computeCharges(request).usedIntakeEstimate).toBe(true);
  });

  it("adds the courier both ways and the service center's charge", () => {
    const request = rma({ statusUpdates: sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }) });
    expect(totals(request)).toMatchObject({ service: 500, courier: 200, due: 700, balance: 700 });
    const breakdown = getCollectibleBreakdown(request);
    expect(breakdown.docketOutbound).toEqual([
      { serial: "SN1", docketNumber: "OUT-SN1", courierName: "BlueDart", outboundCourierCharge: 80 },
    ]);
    expect(breakdown.returnDetails).toEqual([
      { serial: "SN1", inboundDocketNumber: "IN-SN1", courierName: "DTDC", inboundCourierCharge: 120, serviceChargeOnReturn: 500 },
    ]);
  });

  it("counts a repair amount that was typed only when closing", () => {
    const request = rma({
      statusUpdates: [
        ...sentAndReturned("SN1", { outbound: 0, inbound: 0, service: 0 }),
        closedRepaired("SN1", [["Repair charge", 750]]),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 750, courier: 0, due: 750 });
  });

  it("adds the charge on return and the charge at close together (today's rule)", () => {
    const request = rma({
      statusUpdates: [
        ...sentAndReturned("SN1", { service: 500 }),
        closedRepaired("SN1", [["Fan", 750]]),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 1250, due: 1250 });
  });

  it("counts a replacement's payable charge and other charges", () => {
    const request = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", { customerPayableCharge: 400, otherCharges: 50, chargeNotes: "upgrade" }, 5),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 400, other: 50, due: 450 });
  });

  it("takes only the newest entry when a status was recorded again for a unit", () => {
    const request = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        row("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 5),
        row("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900 }, 6),
        row("back_from_service", "SN1", { inboundCourierCharge: 20, serviceChargeOnReturn: 300 }, 9),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 80, service: 300, due: 380 });
  });

  it("keeps each unit's own charges on an RMA with several units", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        ...sentAndReturned("SN1", { outbound: 50, inbound: 50, service: 200 }, 0),
        ...sentAndReturned("SN2", { outbound: 30, inbound: 40, service: 100 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 170, service: 300, due: 470 });
  });

  it("drops every unit's estimate once any service charge is recorded", () => {
    const request = rma({
      units: [unit("SN1", 300), unit("SN2", 200)],
      overallServiceCharge: 100,
      statusUpdates: sentAndReturned("SN1", { service: 450 }),
    });
    expect(totals(request)).toMatchObject({ service: 450, due: 450 });
    expect(computeCharges(request).usedIntakeEstimate).toBe(false);
  });

  it("keeps the estimate when only courier charges are recorded", () => {
    const request = rma({
      units: [unit("SN1", 300)],
      statusUpdates: sentAndReturned("SN1", { outbound: 80, inbound: 20, service: 0 }),
    });
    expect(totals(request)).toMatchObject({ service: 300, courier: 100, due: 400 });
  });

  it("ignores reversed and voided entries", () => {
    const request = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: 70 }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: 90, serviceChargeOnReturn: 800, reversed: true, voided: true }, 1),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 70, service: 0, due: 70 });
  });

  it("falls back to an older live entry when the newest one is reversed", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1),
        row("back_from_service", "SN1", { inboundCourierCharge: 90, serviceChargeOnReturn: 800, voided: true }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 10, service: 100 });
  });

  it("counts return charges posted for a unit that was already closed or replaced", () => {
    const request = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", { customerPayableCharge: 0 }, 0),
        row("informationUpdated", "SN1", { outboundCourierCharge: 40, chargeSource: "transport_challan_dispatch" }, 1),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, courierCharge: 60, serviceChargeOnReturn: 350, repairCost: 350, chargeSource: "transport_challan_receive" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 100, service: 350, due: 450 });
  });

  it("does not count those posted charges twice when the unit also has a live return entry", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 1),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 60, service: 350 });
  });

  it("counts every entry that names no unit on its own", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", null, { inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1),
        row("back_from_service", null, { inboundCourierCharge: 20, serviceChargeOnReturn: 200 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 30, service: 300 });
  });

  it("reads the older field names when the newer ones are absent, and prefers the newer ones", () => {
    const older = rma({ statusUpdates: [row("back_from_service", "SN1", { courierCharge: 25, repairCost: 500 }, 1)] });
    expect(totals(older)).toMatchObject({ courier: 25, service: 500 });
    const both = rma({
      statusUpdates: [row("back_from_service", "SN1", { inboundCourierCharge: 0, courierCharge: 25, serviceChargeOnReturn: 0, repairCost: 500 }, 1)],
    });
    expect(totals(both)).toMatchObject({ courier: 0, service: 0 });
  });

  it("subtracts payments and never shows a negative balance", () => {
    const request = rma({
      statusUpdates: sentAndReturned("SN1", { outbound: 100, service: 400 }),
      payments: [{ amount: 200, paymentMode: "cash" }, { amount: "150", paymentMode: "upi" }],
    });
    expect(totals(request)).toMatchObject({ due: 500, collected: 350, balance: 150 });
    const overpaid = rma({
      statusUpdates: sentAndReturned("SN1", { service: 400 }),
      payments: [{ amount: 900, paymentMode: "cash" }],
    });
    expect(totals(overpaid)).toMatchObject({ due: 400, collected: 900, balance: 0 });
  });

  it("reads amounts saved as text and treats anything else as zero", () => {
    expect(parseAmount("1,200")).toBe(1200);
    expect(parseAmount("Rs. 450.50")).toBe(0); // has letters: a note, not an amount
    expect(parseAmount("₹450.50")).toBe(450.5);
    expect(parseAmount("SN12345")).toBe(0);
    expect(parseAmount("")).toBe(0);
    expect(parseAmount(null)).toBe(0);
    expect(parseAmount(undefined)).toBe(0);
    expect(parseAmount(Number.NaN)).toBe(0);
    expect(parseAmount("12.5")).toBe(12.5);
    const request = rma({
      statusUpdates: [row("back_from_service", "SN1", { inboundCourierCharge: "1,200", serviceChargeOnReturn: "ask customer" }, 1)],
    });
    expect(totals(request)).toMatchObject({ courier: 1200, service: 0 });
  });

  it("splits a courier charge across units to the paisa", () => {
    expect(allocateEvenly(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(allocateEvenly(90, 3)).toEqual([30, 30, 30]);
    expect(allocateEvenly(50, 0)).toEqual([]);
    expect(allocateEvenly(-5, 2)).toEqual([0, 0]);
  });
});

describe("what the customer owes: cases that were wrong and are now right", () => {
  it("keeps the dispatch courier charge after a transport challan receive is reversed", () => {
    const request = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: 90, docketNumber: "D1", chargeSource: "transport_challan_dispatch" }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: 40, serviceChargeOnReturn: 500, reversed: true, voided: true, reversalReason: "wrong unit" }, 1),
        // The row the reversal writes to put the unit back: it says nothing about the dispatch.
        row("gone_for_service", "SN1", { from: "back_from_service", to: "gone_for_service", note: "Transport receive entry reversed", reversalReason: "wrong unit", reversalOfReceiveAt: "2026-01-01T10:01:00.000Z" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 90, service: 0, due: 90 });
    expect(getCollectibleBreakdown(request).docketOutbound).toEqual([
      { serial: "SN1", docketNumber: "D1", courierName: "", outboundCourierCharge: 90 },
    ]);
  });

  it("treats an entry as reversed when the flag was saved back as the text 'true'", () => {
    const request = rma({
      statusUpdates: [row("back_from_service", "SN1", { inboundCourierCharge: 90, serviceChargeOnReturn: 800, reversed: "true", voided: "true" }, 1)],
    });
    expect(totals(request)).toMatchObject({ courier: 0, service: 0, due: 0 });
  });

  it("takes the entry written last when two entries for a unit were saved at the same moment", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 0, serviceChargeOnReturn: 0 }, 3),
        row("back_from_service", "SN1", { inboundCourierCharge: 0, serviceChargeOnReturn: 1500 }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 1500, due: 1500 });
  });

  it("keeps a closed unit's return charge when a later note is posted for the same unit", () => {
    const request = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", {}, 0),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350, chargeSource: "transport_challan_receive" }, 1),
        row("informationUpdated", "SN1", { note: "Serial corrected", changes: "Serial number corrected." }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 60, service: 350, due: 410 });
  });
});

describe("charge lines", () => {
  it("add up to the totals and name the unit and the entry they came from", () => {
    const updates = [
      ...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }),
      closedRepaired("SN1", [["Fan", 250], ["Labour", 100]]),
    ];
    const charges = computeCharges(rma({ statusUpdates: updates }));
    const sum = (group: string) => charges.lines.filter((l) => l.group === group).reduce((s, l) => s + l.amount, 0);
    expect(sum("service")).toBe(charges.serviceCharge);
    expect(sum("courier")).toBe(charges.courierCharge);
    expect(sum("other")).toBe(charges.otherCharges);
    expect(charges.lines.map((l) => [l.serial, l.kind, l.amount, l.sourceStatus])).toEqual([
      ["SN1", "outbound_courier", 80, "gone_for_service"],
      ["SN1", "return_courier", 120, "back_from_service"],
      ["SN1", "return_service", 500, "back_from_service"],
      ["SN1", "closing_parts", 350, "closed"],
    ]);
    expect(charges.lines.every((l) => typeof l.sourceUpdateId === "string")).toBe(true);
  });

  it("list the intake estimate per unit when that is what is billed", () => {
    const charges = computeCharges(rma({ units: [unit("SN1", 300), unit("SN2", 0)], overallServiceCharge: 100 }));
    expect(charges.lines).toEqual([
      { serial: "SN1", kind: "intake_estimate", group: "service", amount: 300, payer: "customer", label: "Estimate at intake" },
      { serial: "", kind: "intake_overall", group: "service", amount: 100, payer: "customer", label: "Additional service charge (estimate)" },
    ]);
  });
});

describe("history rows the delivery challan describes a unit with", () => {
  it("picks the closing entry by status, not whatever was written last", () => {
    const close = closedRepaired("SN1", [["Fan", 250]], 5);
    const updates = [
      ...sentAndReturned("SN1", { service: 100 }, 0),
      close,
      row("informationUpdated", "SN1", { note: "Serial corrected" }, 9),
    ];
    const rows = unitHistoryRows(updates, "SN1");
    expect(rows.closing).toBe(close);
    expect(rows.dispatch?.status).toBe("gone_for_service");
    expect(rows.returned?.status).toBe("back_from_service");
  });

  it("skips reversed entries and the row a receive reversal writes", () => {
    const dispatch = row("gone_for_service", "SN1", { docketNumber: "D1" }, 0);
    const updates = [
      dispatch,
      row("back_from_service", "SN1", { inboundDocketNumber: "R1", reversed: true }, 1),
      row("gone_for_service", "SN1", { note: "reversed", reversalReason: "" }, 2),
    ];
    const rows = unitHistoryRows(updates, "SN1");
    expect(rows.dispatch).toBe(dispatch);
    expect(rows.returned).toBeNull();
  });

  it("falls back to the unit's newest entry when it has no closing entry, and to nothing when it has none", () => {
    const back = row("back_from_service", "SN1", {}, 4);
    expect(unitHistoryRows([row("gone_for_service", "SN1", {}, 1), back], "SN1").closing).toBe(back);
    expect(unitHistoryRows([back], "SN2")).toEqual({ dispatch: null, returned: null, closing: null });
    expect(unitHistoryRows(undefined, "SN1")).toEqual({ dispatch: null, returned: null, closing: null });
  });
});

describe("what the customer owes: more amounts that must not move", () => {
  it("counts charges posted for a closed unit when only one of the two is present", () => {
    const serviceOnly = rma({ statusUpdates: [row("same_day_replacement", "SN1", {}, 0), row("informationUpdated", "SN1", { serviceChargeOnReturn: 350 }, 1)] });
    expect(totals(serviceOnly)).toMatchObject({ service: 350, courier: 0, due: 350 });
    const courierOnly = rma({ statusUpdates: [row("same_day_replacement", "SN1", {}, 0), row("informationUpdated", "SN1", { inboundCourierCharge: 60 }, 1)] });
    expect(totals(courierOnly)).toMatchObject({ service: 0, courier: 60, due: 60 });
  });

  it("does not take a posted entry as a charge when its newer fields are zero", () => {
    const request = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", {}, 0),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 1),
        row("informationUpdated", "SN1", { inboundCourierCharge: 0, courierCharge: 25, serviceChargeOnReturn: 0, repairCost: 500 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 350, courier: 60, due: 410 });
  });

  it("bills posted charges once when they were posted twice, and not at all when reversed", () => {
    const twice = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", {}, 0),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 1),
        row("informationUpdated", "SN1", { inboundCourierCharge: 70, serviceChargeOnReturn: 400 }, 2),
      ],
    });
    expect(totals(twice)).toMatchObject({ service: 400, courier: 70 });
    const reversed = rma({
      statusUpdates: [
        row("same_day_replacement", "SN1", {}, 0),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350, reversed: true, voided: true }, 1),
      ],
    });
    expect(totals(reversed)).toMatchObject({ service: 0, courier: 0 });
  });

  it("keeps one unit's return entry from hiding another unit's posted charges", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1),
        row("same_day_replacement", "SN2", {}, 2),
        row("informationUpdated", "SN2", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 450, courier: 70, due: 520 });
  });

  it("still counts posted charges when the unit's only return entry was reversed", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 90, serviceChargeOnReturn: 800, reversed: true }, 1),
        row("same_day_replacement", "SN1", {}, 2),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 350, courier: 60 });
  });

  it("bills a close or a replacement once when it was recorded twice, and not when reversed", () => {
    const closedTwice = rma({ statusUpdates: [row("closed", "SN1", { totalAmount: 300 }, 1), row("closed", "SN1", { totalAmount: 450 }, 2)] });
    expect(totals(closedTwice)).toMatchObject({ service: 450, due: 450 });
    const replacedTwice = rma({ statusUpdates: [row("same_day_replacement", "SN1", { customerPayableCharge: 400 }, 1), row("same_day_replacement", "SN1", { customerPayableCharge: 250 }, 2)] });
    expect(totals(replacedTwice)).toMatchObject({ service: 250 });
    const reversed = rma({ statusUpdates: [row("closed", "SN1", { totalAmount: 300, reversed: true }, 1)] });
    expect(totals(reversed)).toMatchObject({ service: 0, due: 0 });
  });

  it("bills both when one unit has a closed entry and a replacement entry", () => {
    const request = rma({ statusUpdates: [row("closed", "SN1", { totalAmount: 300 }, 1), row("same_day_replacement", "SN1", { customerPayableCharge: 400 }, 2)] });
    expect(totals(request)).toMatchObject({ service: 700, due: 700 });
  });

  it("never bills amounts on a refused unit's entry", () => {
    const request = rma({ statusUpdates: [row("rejected_for_service", "SN1", { reason: "Beyond repair", totalAmount: 500, customerPayableCharge: 200, otherCharges: 50 }, 1)] });
    expect(totals(request)).toMatchObject({ service: 0, courier: 0, other: 0, due: 0 });
  });

  it("lets a dispatch recorded again with no charge replace the earlier charge", () => {
    const request = rma({ statusUpdates: [row("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0), row("gone_for_service", "SN1", { outboundCourierCharge: 0 }, 5)] });
    expect(totals(request)).toMatchObject({ courier: 0, due: 0 });
    expect(getCollectibleBreakdown(request).docketOutbound).toEqual([{ serial: "SN1", docketNumber: "", courierName: "", outboundCourierCharge: 0 }]);
  });

  it("does not bill or list a reversed dispatch", () => {
    const request = rma({ statusUpdates: [row("gone_for_service", "SN1", { outboundCourierCharge: 100, reversed: true }, 0)] });
    expect(totals(request)).toMatchObject({ courier: 0 });
    expect(getCollectibleBreakdown(request).docketOutbound).toEqual([]);
  });

  it("shows the docket and the carrier from whichever field holds them", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        row("gone_for_service", "SN1", { trackingNumber: "T1", personName: "Ravi", outboundCourierCharge: 10 }, 0),
        row("back_from_service", "SN1", { docketNumber: "R1", personName: "Sunil" }, 1),
        row("gone_for_service", "SN2", { docketNumber: "D2", trackingNumber: "T2", courierName: "BlueDart", personName: "Ravi" }, 2),
        row("back_from_service", "SN2", { inboundDocketNumber: "IN2", docketNumber: "R2", courierName: "DTDC", personName: "Sunil" }, 3),
      ],
    });
    const breakdown = getCollectibleBreakdown(request);
    expect(breakdown.docketOutbound).toEqual([
      { serial: "SN2", docketNumber: "D2", courierName: "BlueDart", outboundCourierCharge: 0 },
      { serial: "SN1", docketNumber: "T1", courierName: "Ravi", outboundCourierCharge: 10 },
    ]);
    expect(breakdown.returnDetails).toEqual([
      { serial: "SN2", inboundDocketNumber: "IN2", courierName: "DTDC", inboundCourierCharge: 0, serviceChargeOnReturn: 0 },
      { serial: "SN1", inboundDocketNumber: "R1", courierName: "Sunil", inboundCourierCharge: 0, serviceChargeOnReturn: 0 },
    ]);
  });

  it("lists return entries first and posted charges after them", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        row("back_from_service", "SN1", { inboundDocketNumber: "IN1", inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1),
        row("same_day_replacement", "SN2", {}, 2),
        row("informationUpdated", "SN2", { inboundDocketNumber: "IN2", courierName: "DTDC", inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 3),
      ],
    });
    expect(getCollectibleBreakdown(request).returnDetails).toEqual([
      { serial: "SN1", inboundDocketNumber: "IN1", courierName: "", inboundCourierCharge: 10, serviceChargeOnReturn: 100 },
      { serial: "SN2", inboundDocketNumber: "IN2", courierName: "DTDC", inboundCourierCharge: 60, serviceChargeOnReturn: 350 },
    ]);
  });

  it("keeps negative amounts as typed but never shows a negative amount due", () => {
    expect(parseAmount("-50")).toBe(-50);
    expect(parseAmount(-5)).toBe(-5);
    const negativeService = rma({ units: [unit("SN1", 300)], statusUpdates: [row("closed", "SN1", { totalAmount: "-100" }, 1)] });
    expect(totals(negativeService)).toMatchObject({ service: 300, due: 300 });
    const charges = computeCharges(negativeService);
    expect(charges.lines).toEqual([{ serial: "SN1", kind: "intake_estimate", group: "service", amount: 300, payer: "customer", label: "Estimate at intake" }]);
    const negativeOther = rma({ statusUpdates: [row("closed", "SN1", { otherCharges: -50 }, 1)] });
    expect(totals(negativeOther)).toMatchObject({ other: -50, due: 0 });
    const negativeCourier = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: -5 }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: "-20", serviceChargeOnReturn: 500 }, 1),
      ],
    });
    expect(totals(negativeCourier)).toMatchObject({ courier: -25, service: 500, due: 475 });
  });

  it("adds intake estimates product by product, so a bill paid exactly in full comes to exactly zero", () => {
    const request = {
      overallServiceCharge: 0,
      servicedProducts: [
        { items: [unit("SN1", 500)] },
        { items: [unit("SN2", 900.4), unit("SN3", 1750.99)] },
      ],
      statusUpdates: [],
      payments: [{ amount: 3151.39, paymentMode: "cash" }],
    };
    expect(totals(request)).toMatchObject({ service: 3151.39, due: 3151.39, balance: 0 });
    const smallest = { servicedProducts: [{ items: [unit("A", 0.1)] }, { items: [unit("B", 0.2), unit("C", 0.3)] }] };
    expect(getCollectibleBreakdown(smallest).serviceCharge).toBe(0.1 + (0.2 + 0.3));
  });

  it("counts entries that name no unit separately, whatever their id looks like", () => {
    const strip = (entry: any) => { const { _id, ...rest } = entry; return rest; };
    const noIds = rma({
      statusUpdates: [
        strip(row("back_from_service", null, { inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1)),
        strip(row("back_from_service", null, { inboundCourierCharge: 20, serviceChargeOnReturn: 200 }, 2)),
      ],
    });
    expect(totals(noIds)).toMatchObject({ courier: 30, service: 300 });
    const emptyIds = rma({
      statusUpdates: [
        { ...row("back_from_service", null, { serviceChargeOnReturn: 500 }, 1), _id: "" },
        { ...row("back_from_service", null, { serviceChargeOnReturn: 300 }, 2), _id: "" },
      ],
    });
    expect(totals(emptyIds)).toMatchObject({ service: 800 });
    const idLikeAPosition = rma({
      statusUpdates: [
        strip(row("back_from_service", null, { serviceChargeOnReturn: 500 }, 1)),
        { ...row("back_from_service", null, { serviceChargeOnReturn: 300 }, 2), _id: "0" },
      ],
    });
    expect(totals(idLikeAPosition)).toMatchObject({ service: 800 });
  });

  it("survives broken entries in the history", () => {
    const request = rma({
      statusUpdates: [
        null,
        { _id: "a", status: "gone_for_service", updatedAt: "2026-01-01T00:00:01Z", details: "oops" },
        { _id: "b", status: "gone_for_service", updatedAt: "2026-01-01T00:00:02Z", details: 5 },
        { _id: "c", status: "back_from_service", updatedAt: "2026-01-01T00:00:03Z" },
        row("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 100 }, 1),
      ] as any,
    });
    expect(totals(request)).toMatchObject({ courier: 10, service: 100, due: 110 });
  });
});

describe("what the customer owes: entry order", () => {
  it("treats an entry with no date, or an unreadable one, as the oldest", () => {
    const undated: any = row("back_from_service", "SN1", { serviceChargeOnReturn: 100 }, 0);
    delete undated.updatedAt;
    const first = rma({ statusUpdates: [undated, row("back_from_service", "SN1", { serviceChargeOnReturn: 300 }, 1)] });
    expect(totals(first)).toMatchObject({ service: 300 });
    const unreadable = { ...row("back_from_service", "SN1", { serviceChargeOnReturn: 100 }, 0), updatedAt: "not a date" };
    const last = rma({ statusUpdates: [row("back_from_service", "SN1", { serviceChargeOnReturn: 300 }, 1), unreadable] });
    expect(totals(last)).toMatchObject({ service: 300 });
  });

  it("reads the reversed flag whatever its case or padding", () => {
    const request = rma({ statusUpdates: [row("back_from_service", "SN1", { serviceChargeOnReturn: 800, reversed: " TRUE " }, 1)] });
    expect(totals(request)).toMatchObject({ service: 0 });
    const notReversed = rma({ statusUpdates: [row("back_from_service", "SN1", { serviceChargeOnReturn: 800, reversed: "false", voided: false }, 1)] });
    expect(totals(notReversed)).toMatchObject({ service: 800 });
  });

  it("names the entry each line came from", () => {
    const out = row("gone_for_service", "SN1", { outboundCourierCharge: 80 }, 0);
    const back = row("back_from_service", "SN1", { inboundCourierCharge: 120 }, 1);
    const charges = computeCharges(rma({ statusUpdates: [out, back] }));
    expect(charges.lines.map((l) => l.sourceUpdateId)).toEqual([out._id, back._id]);
  });
});

describe("history rows the delivery challan describes a unit with: more cases", () => {
  it("describes a unit sent out twice by its newest trip and newest close", () => {
    const secondOut = row("gone_for_service", "SN1", { docketNumber: "D2" }, 2);
    const secondBack = row("back_from_service", "SN1", { inboundDocketNumber: "R2" }, 3);
    const secondClose = row("closed", "SN1", { resolution: "repaired" }, 6);
    const updates = [
      row("gone_for_service", "SN1", { docketNumber: "D1" }, 0),
      row("back_from_service", "SN1", { inboundDocketNumber: "R1" }, 1),
      secondOut,
      secondBack,
      row("closed", "SN1", { resolution: "unrepaired" }, 4),
      secondClose,
    ];
    const rows = unitHistoryRows(updates, "SN1");
    expect(rows.dispatch).toBe(secondOut);
    expect(rows.returned).toBe(secondBack);
    expect(rows.closing).toBe(secondClose);
  });

  it("keeps a replaced or refused unit's closing entry when charges are posted later", () => {
    for (const status of ["same_day_replacement", "rejected_for_service"]) {
      const end = row(status, "SN1", { reason: "x" }, 1);
      const updates = [end, row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 2)];
      expect(unitHistoryRows(updates, "SN1").closing).toBe(end);
    }
  });

  it("skips a reversed dispatch and a reversed close", () => {
    const firstOut = row("gone_for_service", "SN1", { docketNumber: "D1" }, 0);
    expect(unitHistoryRows([firstOut, row("gone_for_service", "SN1", { docketNumber: "D2", reversed: true }, 1)], "SN1").dispatch).toBe(firstOut);
    const firstClose = row("closed", "SN1", { resolution: "repaired" }, 0);
    expect(unitHistoryRows([firstClose, row("closed", "SN1", { resolution: "wrong", voided: true }, 1)], "SN1").closing).toBe(firstClose);
  });

  it("falls back to the unit's newest entry of any kind, and ignores entries that name no unit", () => {
    const reversed = row("back_from_service", "SN1", { reversed: true }, 1);
    expect(unitHistoryRows([row("gone_for_service", "SN1", {}, 0), reversed], "SN1").closing).toBe(reversed);
    const out = row("gone_for_service", "SN1", {}, 0);
    expect(unitHistoryRows([out, row("closed", null, { resolution: "x" }, 5)], "SN1").closing).toBe(out);
  });
});

// --- Step 3: who pays, in-house repairs, earlier trips, the bill of one unit ---

/** A row written under the strict status rules: it carries the status that was asked for. */
const newRow = (status: string, item: string | null, details: Record<string, any> = {}, minute = 0) =>
  row(status, item, { ...details, requestedStatus: status }, minute);

const lineView = (request: any) =>
  computeCharges(request).lines.map((l) => [l.serial, l.kind, l.amount, l.payer]);

describe("who pays: a row the company bears", () => {
  it("is left out of every total and counted as borne by the company", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 80, chargeTo: "company" }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 120, courierCharge: 120, serviceChargeOnReturn: 500, repairCost: 500, chargeTo: "company", chargeToReason: "Goodwill" }, 1),
      ],
    });
    expect(totals(request)).toEqual({ service: 0, courier: 0, other: 0, due: 0, collected: 0, balance: 0 });
    expect(computeCharges(request).companyBorne).toBe(700);
    expect(getCollectibleBreakdown(request).companyBorne).toBe(700);
    expect(lineView(request)).toEqual([
      ["SN1", "outbound_courier", 80, "company"],
      ["SN1", "return_courier", 120, "company"],
      ["SN1", "return_service", 500, "company"],
    ]);
  });

  it("stands beside the customer's rows without touching them", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        newRow("back_from_service", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 500, chargeTo: "company" }, 1),
        newRow("back_from_service", "SN2", { inboundCourierCharge: 40, serviceChargeOnReturn: 300, chargeTo: "customer" }, 2),
      ],
      payments: [{ amount: 100, paymentMode: "cash" }],
    });
    expect(totals(request)).toEqual({ service: 300, courier: 40, other: 0, due: 340, collected: 100, balance: 240 });
    expect(getCollectibleBreakdown(request).companyBorne).toBe(560);
    const charges = computeCharges(request);
    const customerSum = (group: string) =>
      charges.lines.filter((l) => l.payer === "customer" && l.group === group).reduce((s, l) => s + l.amount, 0);
    expect(customerSum("service")).toBe(charges.serviceCharge);
    expect(customerSum("courier")).toBe(charges.courierCharge);
    expect(charges.lines.filter((l) => l.payer === "company").reduce((s, l) => s + l.amount, 0)).toBe(charges.companyBorne);
  });

  it("covers everything typed on a closing row with the one choice", () => {
    const closed = rma({
      statusUpdates: [newRow("closed", "SN1", { totalAmount: 350, customerPayableCharge: 0, otherCharges: 50, chargeTo: "company" }, 1)],
    });
    expect(totals(closed)).toMatchObject({ service: 0, other: 0, due: 0 });
    expect(computeCharges(closed).companyBorne).toBe(400);
    const replaced = rma({
      statusUpdates: [newRow("same_day_replacement", "SN1", { customerPayableCharge: 400, otherCharges: 25, chargeTo: "company" }, 1)],
    });
    expect(totals(replaced)).toMatchObject({ service: 0, other: 0, due: 0 });
    expect(computeCharges(replaced).companyBorne).toBe(425);
  });

  it("covers the dispatch courier and the charges posted for a unit that is already final", () => {
    const request = rma({
      statusUpdates: [
        newRow("same_day_replacement", "SN1", { customerPayableCharge: 200, chargeTo: "customer" }, 0),
        row("informationUpdated", "SN1", { outboundCourierCharge: 40, chargeSource: "transport_challan_dispatch", chargeTo: "company" }, 1),
        row("informationUpdated", "SN1", { inboundCourierCharge: 60, courierCharge: 60, serviceChargeOnReturn: 350, repairCost: 350, chargeSource: "transport_challan_receive", chargeTo: "company" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 200, courier: 0, due: 200 });
    expect(computeCharges(request).companyBorne).toBe(450);
  });

  it("reads the payer only when it is exactly the word, and bills the customer otherwise", () => {
    for (const value of ["Company", "COMPANY", " company ", "firm", true, "true", "", null, "null", 1, ["company"], { is: "company" }]) {
      const request = rma({ statusUpdates: [newRow("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: value }, 1)] });
      expect(totals(request), String(value)).toMatchObject({ service: 500, due: 500 });
      expect(computeCharges(request).companyBorne, String(value)).toBe(0);
      expect(computeCharges(request).lines[0].payer).toBe(readChargeTo(value) ?? "customer");
    }
    for (const value of ["customer", "company"]) {
      const request = rma({ statusUpdates: [newRow("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: value }, 1)] });
      expect(computeCharges(request).lines[0].payer).toBe(readChargeTo(value));
    }
  });

  it("does not count a company row that was undone", () => {
    const request = rma({
      statusUpdates: [newRow("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: "company", reversed: "true" }, 1)],
    });
    expect(computeCharges(request).companyBorne).toBe(0);
    expect(computeCharges(request).lines).toEqual([]);
  });

  it("adds no line for a zero amount, whoever pays", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 0, chargeTo: "company" }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 0, serviceChargeOnReturn: 0, chargeTo: "company" }, 1),
        newRow("closed", "SN1", { totalAmount: 0, customerPayableCharge: 0, chargeTo: "customer" }, 2),
      ],
    });
    expect(computeCharges(request).lines).toEqual([]);
    expect(computeCharges(request).companyBorne).toBe(0);
  });

  it("lists an entry the company bears with no amount in the docket lists", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        newRow("gone_for_service", "SN1", { docketNumber: "D1", courierName: "BlueDart", outboundCourierCharge: 80, chargeTo: "company" }, 0),
        newRow("back_from_service", "SN1", { inboundDocketNumber: "R1", courierName: "DTDC", inboundCourierCharge: 120, serviceChargeOnReturn: 500, chargeTo: "company" }, 1),
        newRow("gone_for_service", "SN2", { docketNumber: "D2", courierName: "BlueDart", outboundCourierCharge: 70, chargeTo: "customer" }, 2),
        newRow("back_from_service", "SN2", { inboundDocketNumber: "R2", courierName: "DTDC", inboundCourierCharge: 30, serviceChargeOnReturn: 200, chargeTo: "customer" }, 3),
      ],
    });
    const breakdown = getCollectibleBreakdown(request);
    expect(breakdown.docketOutbound).toEqual([
      { serial: "SN2", docketNumber: "D2", courierName: "BlueDart", outboundCourierCharge: 70 },
      { serial: "SN1", docketNumber: "D1", courierName: "BlueDart", outboundCourierCharge: 0 },
    ]);
    expect(breakdown.returnDetails).toEqual([
      { serial: "SN2", inboundDocketNumber: "R2", courierName: "DTDC", inboundCourierCharge: 30, serviceChargeOnReturn: 200 },
      { serial: "SN1", inboundDocketNumber: "R1", courierName: "DTDC", inboundCourierCharge: 0, serviceChargeOnReturn: 0 },
    ]);
    // What the lists show adds up to what the customer is asked for.
    const listed =
      breakdown.docketOutbound.reduce((s, d) => s + (d.outboundCourierCharge ?? 0), 0) +
      breakdown.returnDetails.reduce((s, d) => s + (d.inboundCourierCharge ?? 0) + (d.serviceChargeOnReturn ?? 0), 0);
    expect(listed).toBe(breakdown.amountDue);
    expect(breakdown).toMatchObject({ serviceCharge: 200, courierCharge: 100, amountDue: 300, companyBorne: 700 });
  });

  it("keeps the old fields of the breakdown as numbers and adds only the company's share", () => {
    const breakdown = getCollectibleBreakdown(rma({ statusUpdates: [newRow("back_from_service", "SN1", { serviceChargeOnReturn: "500", chargeTo: "company" }, 1)] }));
    expect(Object.keys(breakdown).sort()).toEqual(
      ["amountCollected", "amountDue", "balanceDue", "companyBorne", "courierCharge", "docketOutbound", "otherCharges", "returnDetails", "serviceCharge"].sort()
    );
    for (const key of ["serviceCharge", "courierCharge", "otherCharges", "amountDue", "amountCollected", "balanceDue", "companyBorne"] as const) {
      expect(typeof breakdown[key], key).toBe("number");
    }
    expect(breakdown.companyBorne).toBe(500);
  });
});

describe("in-house repair", () => {
  const lines = [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }];

  it("is billed from its repair charge", () => {
    const request = rma({
      statusUpdates: [newRow("in_house_repair", "SN1", { engineerName: "Ravi", partsAndServices: lines, repairCharge: 1250, chargeTo: "customer" }, 1)],
    });
    expect(totals(request)).toMatchObject({ service: 1250, courier: 0, due: 1250 });
    expect(computeCharges(request).usedIntakeEstimate).toBe(false);
    expect(computeCharges(request).lines).toEqual([
      {
        serial: "SN1",
        kind: "in_house_repair",
        group: "service",
        amount: 1250,
        payer: "customer",
        label: "In-house repair",
        detail: "Fan motor, Gas refill",
        sourceStatus: "in_house_repair",
        sourceUpdateId: expect.any(String),
      },
    ]);
  });

  it("is billed from the amount, never from the lines", () => {
    const linesOnly = rma({ statusUpdates: [newRow("in_house_repair", "SN1", { partsAndServices: lines, chargeTo: "customer" }, 1)] });
    expect(totals(linesOnly)).toMatchObject({ service: 0, due: 0 });
    const differs = rma({ statusUpdates: [newRow("in_house_repair", "SN1", { partsAndServices: lines, repairCharge: 300, chargeTo: "customer" }, 1)] });
    expect(totals(differs)).toMatchObject({ service: 300, due: 300 });
  });

  it("counts every live repair entry and not an undone one", () => {
    const request = rma({
      statusUpdates: [
        newRow("in_house_repair", "SN1", { repairCharge: 200 }, 1),
        newRow("in_house_repair", "SN1", { repairCharge: 999, reversed: true }, 2),
        newRow("in_house_repair", "SN1", { repairCharge: 300 }, 5),
        newRow("in_house_repair", "SN1", { repairCharge: 777, voided: "true" }, 6),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 500, due: 500 });
  });

  it("does not read any other amount name on a repair entry", () => {
    const others = { totalAmount: 900, repairCost: 900, serviceChargeOnReturn: 900, customerPayableCharge: 900, otherCharges: 900, outboundCourierCharge: 900, inboundCourierCharge: 900, courierCharge: 900 };
    const withCharge = rma({ statusUpdates: [newRow("in_house_repair", "SN1", { ...others, repairCharge: 100 }, 1)] });
    expect(totals(withCharge)).toMatchObject({ service: 100, courier: 0, other: 0, due: 100 });
    const without = rma({ statusUpdates: [newRow("in_house_repair", "SN1", others, 1)] });
    expect(totals(without)).toMatchObject({ service: 0, courier: 0, other: 0, due: 0 });
  });

  it("adds nothing for an entry made in the mobile app, which has a service center block and no repair charge", () => {
    const request = rma({
      units: [unit("SN1", 300)],
      statusUpdates: [
        newRow("in_house_repair", "SN1", { notes: "", remarks: "", serviceCenterSource: "manual", serviceCenterName: "Ravi", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "Ravi", docketNumber: "", trackingNumber: "", courierName: "" }, 1),
      ],
    });
    // No one chose who pays, so the estimate is still what is billed.
    expect(totals(request)).toMatchObject({ service: 300, due: 300 });
    expect(computeCharges(request).usedIntakeEstimate).toBe(true);
  });

  it("is borne by the company when the entry says so", () => {
    const request = rma({ statusUpdates: [newRow("in_house_repair", "SN1", { partsAndServices: lines, repairCharge: 1250, chargeTo: "company" }, 1)] });
    expect(totals(request)).toMatchObject({ service: 0, due: 0 });
    expect(computeCharges(request).companyBorne).toBe(1250);
  });

  it("is added to the service center's charge and the charges at close", () => {
    const request = rma({
      statusUpdates: [
        newRow("in_house_repair", "SN1", { repairCharge: 200, chargeTo: "customer" }, 0),
        ...sentAndReturned("SN1", { service: 500 }, 1),
        closedRepaired("SN1", [["Labour", 350]], 5),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 1050, due: 1050 });
  });
});

describe("a unit sent to the service center more than once: dispatch courier", () => {
  const twoTrips = (first: typeof row, second: typeof row) => [
    first("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
    first("back_from_service", "SN1", {}, 1),
    second("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
  ];
  const outboundAmounts = (request: any) =>
    computeCharges(request).lines.filter((l) => l.kind === "outbound_courier").map((l) => l.amount);

  it("bills both trips when the entries were written under the strict rules", () => {
    const request = rma({ statusUpdates: twoTrips(newRow, newRow) });
    expect(totals(request)).toMatchObject({ courier: 160, due: 160 });
    expect(outboundAmounts(request)).toEqual([60, 100]);
  });

  it("keeps billing only the newest dispatch for older entries, where recording again was a correction", () => {
    expect(totals(rma({ statusUpdates: twoTrips(row, row) }))).toMatchObject({ courier: 60, due: 60 });
    // The earlier entry is an older one: it stays under the old rule even though the newer one is not.
    expect(totals(rma({ statusUpdates: twoTrips(row, newRow) }))).toMatchObject({ courier: 60, due: 60 });
  });

  it("bills an earlier strict-rules trip when the next dispatch is an older-style entry", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        newRow("back_from_service", "SN1", {}, 1),
        row("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 160 });
  });

  it("does not bill an earlier dispatch when the unit did not come back in between", () => {
    const noReturn = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
      ],
    });
    expect(totals(noReturn)).toMatchObject({ courier: 60 });
    for (const undone of [{ reversed: true }, { voided: "true" }, { reversed: " TRUE ", voided: true }]) {
      const returnUndone = rma({
        statusUpdates: [
          newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
          newRow("back_from_service", "SN1", undone, 1),
          newRow("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
        ],
      });
      expect(totals(returnUndone)).toMatchObject({ courier: 60 });
    }
    // The return has to lie between the two dispatches, not after both.
    const returnAfter = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 1),
        newRow("back_from_service", "SN1", {}, 2),
      ],
    });
    expect(totals(returnAfter)).toMatchObject({ courier: 60 });
  });

  it("does not bill an undone earlier dispatch", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100, reversed: true }, 0),
        newRow("back_from_service", "SN1", {}, 1),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 60 });
  });

  it("bills three trips", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        newRow("back_from_service", "SN1", {}, 1),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60 }, 2),
        newRow("back_from_service", "SN1", {}, 3),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 40 }, 4),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 200 });
  });

  it("does not take the row a receive reversal writes for a second dispatch", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 90 }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 40 }, 1),
        newRow("gone_for_service", "SN1", { note: "Transport receive entry reversed", reversalOfReceiveAt: "2026-01-01T10:01:00.000Z", outboundCourierCharge: 90 }, 2),
      ],
    });
    expect(outboundAmounts(request)).toEqual([90]);
    expect(totals(request)).toMatchObject({ courier: 130 });
  });

  it("counts a dispatch posted for a replaced unit as the next dispatch", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
        newRow("back_from_service", "SN1", {}, 1),
        newRow("same_day_replacement", "SN1", {}, 2),
        row("informationUpdated", "SN1", { outboundCourierCharge: 40, chargeSource: "transport_challan_dispatch" }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 140 });
  });

  it("keeps each unit's trips apart and each trip's own payer", () => {
    const request = rma({
      units: [unit("SN1"), unit("SN2")],
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100, chargeTo: "company" }, 0),
        newRow("gone_for_service", "SN2", { outboundCourierCharge: 30, chargeTo: "customer" }, 0),
        newRow("back_from_service", "SN1", {}, 1),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60, chargeTo: "customer" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 90, due: 90 });
    expect(computeCharges(request).companyBorne).toBe(100);
    expect(getCollectibleBreakdown(request).docketOutbound.map((d) => [d.serial, d.outboundCourierCharge])).toEqual([
      ["SN1", 60],
      ["SN2", 30],
      ["SN1", 0],
    ]);
  });
});

describe("a unit sent to the service center more than once: return charges", () => {
  const twoReturns = (first: typeof row, second: typeof row) => [
    first("gone_for_service", "SN1", {}, 0),
    first("back_from_service", "SN1", { inboundCourierCharge: 10, courierCharge: 10, serviceChargeOnReturn: 900, repairCost: 900 }, 1),
    second("gone_for_service", "SN1", {}, 2),
    second("back_from_service", "SN1", { inboundCourierCharge: 20, courierCharge: 20, serviceChargeOnReturn: 300, repairCost: 300 }, 3),
  ];

  it("bills both returns when the entries were written under the strict rules, each once", () => {
    const request = rma({ statusUpdates: twoReturns(newRow, newRow) });
    expect(totals(request)).toMatchObject({ courier: 30, service: 1200, due: 1230 });
    expect(getCollectibleBreakdown(request).returnDetails.map((d) => [d.inboundCourierCharge, d.serviceChargeOnReturn])).toEqual([
      [20, 300],
      [10, 900],
    ]);
  });

  it("keeps billing only the newest return for older entries", () => {
    expect(totals(rma({ statusUpdates: twoReturns(row, row) }))).toMatchObject({ courier: 20, service: 300, due: 320 });
    expect(totals(rma({ statusUpdates: twoReturns(row, newRow) }))).toMatchObject({ courier: 20, service: 300, due: 320 });
  });

  it("does not bill an earlier return when the unit did not go out again in between", () => {
    const again = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", {}, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900 }, 1),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 20, serviceChargeOnReturn: 300 }, 3),
      ],
    });
    expect(totals(again)).toMatchObject({ courier: 20, service: 300 });
    const dispatchUndone = rma({
      statusUpdates: [
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900 }, 1),
        newRow("gone_for_service", "SN1", { reversed: true }, 2),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 20, serviceChargeOnReturn: 300 }, 3),
      ],
    });
    expect(totals(dispatchUndone)).toMatchObject({ courier: 20, service: 300 });
  });

  it("does not take the row a receive reversal writes for the unit going out again", () => {
    // Marked back by hand, received on the challan (which carries the hand-typed amounts), the
    // receive reversed and done again: the hand-made entry must not be billed beside the receive.
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 50, chargeSource: "transport_challan_dispatch" }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900 }, 1),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900, chargeSource: "transport_challan_receive", reversed: true, voided: true }, 2),
        newRow("gone_for_service", "SN1", { note: "Transport receive entry reversed", reversalOfReceiveAt: "2026-01-01T10:02:00.000Z" }, 3),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900, chargeSource: "transport_challan_receive" }, 4),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 60, service: 900, due: 960 });
  });

  it("bills the one return once while the unit is out for the second time", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 50 }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900 }, 1),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 50 }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 110, service: 900, due: 1010 });
  });

  it("keeps each return's own payer", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", {}, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900, chargeTo: "company" }, 1),
        newRow("gone_for_service", "SN1", {}, 2),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 20, serviceChargeOnReturn: 300, chargeTo: "customer" }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 20, service: 300, due: 320 });
    expect(computeCharges(request).companyBorne).toBe(910);
  });
});

describe("trips of a unit that is already final, borne by the company", () => {
  const sendNote = (serial: string, amount: number, minute: number) =>
    row("informationUpdated", serial, { outboundCourierCharge: amount, chargeSource: "transport_challan_dispatch", chargeTo: "company" }, minute);
  const receiveNote = (serial: string, courier: number, repair: number, minute: number, chargeTo = "company") =>
    row("informationUpdated", serial, { inboundCourierCharge: courier, courierCharge: courier, serviceChargeOnReturn: repair, repairCost: repair, chargeSource: "transport_challan_receive", ...(chargeTo ? { chargeTo } : {}) }, minute);
  const of = (statusUpdates: any[]) => rma({ units: [unit("SN1", 0)], statusUpdates });

  it("never take the customer's own courier off the bill: replaced while away, then sent on a challan", () => {
    const before = [
      newRow("gone_for_service", "SN1", { outboundCourierCharge: 200, chargeTo: "customer" }, 1),
      newRow("same_day_replacement", "SN1", { customerPayableCharge: 500, chargeTo: "customer" }, 2),
    ];
    expect(totals(of(before))).toMatchObject({ service: 500, courier: 200, due: 700 });
    const after = of([...before, sendNote("SN1", 50, 3)]);
    expect(totals(after)).toMatchObject({ service: 500, courier: 200, due: 700 });
    expect(computeCharges(after).companyBorne).toBe(50);
  });

  it("leave an old RMA's figures as they were, whatever the trips cost", () => {
    const old = [
      row("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 1),
      row("back_from_service", "SN1", { inboundCourierCharge: 40, serviceChargeOnReturn: 300 }, 2),
      row("same_day_replacement", "SN1", {}, 3),
    ];
    expect(totals(of(old))).toMatchObject({ due: 440 });
    const trips = of([...old, sendNote("SN1", 50, 4), receiveNote("SN1", 50, 200, 5), sendNote("SN1", 60, 6), receiveNote("SN1", 10, 0, 7)]);
    expect(totals(trips)).toMatchObject({ due: 440 });
    // Every trip is a cost: 50 + 50 + 200 + 60 + 10.
    expect(computeCharges(trips).companyBorne).toBe(370);
    // Every one is in the lists of trips on the RMA screen, where the company's cost is not an amount to collect.
    expect(getCollectibleBreakdown(trips).docketOutbound.map((d) => d.outboundCourierCharge)).toEqual([100, 0, 0]);
    expect(getCollectibleBreakdown(trips).returnDetails.map((d) => d.inboundCourierCharge)).toEqual([40, 0, 0]);
  });

  it("do not replace an older receive note the customer was billed for", () => {
    const old = [row("same_day_replacement", "SN1", {}, 1), receiveNote("SN1", 60, 350, 2, "")];
    expect(totals(of(old))).toMatchObject({ service: 350, courier: 60, due: 410 });
    expect(totals(of([...old, sendNote("SN1", 50, 3), receiveNote("SN1", 50, 200, 4)]))).toMatchObject({ service: 350, courier: 60, due: 410 });
  });

  it("do not make a completed trip count twice", () => {
    const request = of([
      newRow("gone_for_service", "SN1", { outboundCourierCharge: 100, chargeTo: "customer" }, 1),
      newRow("back_from_service", "SN1", { inboundCourierCharge: 40, serviceChargeOnReturn: 500, chargeTo: "customer" }, 2),
      newRow("same_day_replacement", "SN1", {}, 3),
      sendNote("SN1", 50, 4),
      receiveNote("SN1", 50, 200, 5),
    ]);
    expect(totals(request)).toMatchObject({ service: 500, courier: 140, due: 640 });
    expect(computeCharges(request).companyBorne).toBe(300);
  });

  it("no longer count once they are struck out", () => {
    const struck = { ...sendNote("SN1", 50, 3) };
    struck.details = { ...struck.details, voided: true };
    expect(computeCharges(of([newRow("same_day_replacement", "SN1", {}, 1), struck])).companyBorne).toBe(0);
  });
});

describe("the intake estimate once someone has chosen who pays", () => {
  const twoUnits = (statusUpdates: any[]) =>
    rma({ units: [unit("SN1", 300), unit("SN2", 200)], overallServiceCharge: 100, statusUpdates });

  it("stops billing the estimate of a unit whose charge is decided and keeps the others", () => {
    const request = twoUnits([newRow("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: "company" }, 1)]);
    expect(totals(request)).toMatchObject({ service: 300, due: 300 });
    expect(computeCharges(request).companyBorne).toBe(500);
    expect(computeCharges(request).usedIntakeEstimate).toBe(true);
    expect(lineView(request)).toEqual([
      ["SN1", "return_service", 500, "company"],
      ["SN2", "intake_estimate", 200, "customer"],
      ["", "intake_overall", 100, "customer"],
    ]);
  });

  it("drops the charge for the whole RMA only when every unit is decided", () => {
    const request = twoUnits([
      newRow("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: "company" }, 1),
      newRow("in_house_repair", "SN2", { repairCharge: 150, chargeTo: "company" }, 2),
    ]);
    expect(totals(request)).toMatchObject({ service: 0, due: 0 });
    expect(computeCharges(request).companyBorne).toBe(650);
    expect(computeCharges(request).lines.filter((l) => l.payer === "customer")).toEqual([]);
  });

  it("is decided by the company bearing the work, even with nothing to pay, or by a real charge to the customer", () => {
    const amountKey: Record<string, string> = { in_house_repair: "repairCharge", back_from_service: "serviceChargeOnReturn", closed: "totalAmount", same_day_replacement: "customerPayableCharge" };
    for (const [status, key] of Object.entries(amountKey)) {
      expect(totals(twoUnits([newRow(status, "SN1", { chargeTo: "company" }, 1)])), `${status} company`).toMatchObject({ service: 300, due: 300 });
      // "Customer pays" with no amount yet: nobody has charged anything, so the estimate stays.
      expect(totals(twoUnits([newRow(status, "SN1", { chargeTo: "customer", [key]: 0 }, 1)])), `${status} customer, no amount`).toMatchObject({ service: 600, due: 600 });
      // A real charge takes the place of this unit's estimate (300) and of no other.
      expect(totals(twoUnits([newRow(status, "SN1", { chargeTo: "customer", [key]: 50 }, 1)])), `${status} customer, 50`).toMatchObject({ service: 350, due: 350 });
    }
  });

  it("keeps the estimates when only the return courier is charged", () => {
    expect(totals(twoUnits([newRow("back_from_service", "SN1", { chargeTo: "customer", inboundCourierCharge: 80, serviceChargeOnReturn: 0 }, 1)]))).toMatchObject({ service: 600, courier: 80, due: 680 });
  });

  it("does not bill a refused unit's estimate beside another unit's charge", () => {
    const refused = newRow("rejected_for_service", "SN2", { reason: "No part" }, 2);
    const charged = newRow("back_from_service", "SN1", { serviceChargeOnReturn: 450, chargeTo: "customer" }, 1);
    // SN2 is past its estimate (200), so the charge for the whole RMA (100) goes too.
    expect(lineView(twoUnits([charged, refused]))).toEqual([["SN1", "return_service", 450, "customer"]]);
    expect(totals(twoUnits([charged, refused]))).toMatchObject({ service: 450, due: 450 });
    expect(totals(twoUnits([newRow("back_from_service", "SN1", { chargeTo: "company" }, 1), refused]))).toMatchObject({ service: 0, due: 0 });
    // Reopened, its estimate is back.
    expect(totals(twoUnits([charged, { ...refused, details: { ...refused.details, reversed: true } }]))).toMatchObject({ service: 750, due: 750 });
    // Older RMAs: refused, then opened again by picking another status, or refused twice and reopened once.
    const again = (status: string, details = {}) => row(status, "SN2", details, 3);
    expect(totals(twoUnits([charged, refused, again("in_for_service")]))).toMatchObject({ service: 750 });
    expect(totals(twoUnits([charged, refused, again("rejected_for_service", { reversed: true }), again("informationUpdated", { restoredStatus: "in_for_service" })]))).toMatchObject({ service: 750 });
    // Refused and then set to closed when it was collected: still no repair to pay for.
    expect(totals(twoUnits([charged, refused, again("closed")]))).toMatchObject({ service: 450 });
    // Nothing decided on the RMA: billed as it always was.
    expect(totals(twoUnits([refused]))).toMatchObject({ service: 600, due: 600 });
  });

  it("keeps the charge for the whole RMA until the last unit is charged", () => {
    const first = newRow("in_house_repair", "SN1", { chargeTo: "customer", repairCharge: 50 }, 1);
    const second = newRow("in_house_repair", "SN2", { chargeTo: "customer", repairCharge: 70 }, 2);
    expect(lineView(twoUnits([first]))).toEqual([["SN1", "in_house_repair", 50, "customer"], ["SN2", "intake_estimate", 200, "customer"], ["", "intake_overall", 100, "customer"]]);
    expect(totals(twoUnits([first, second]))).toMatchObject({ service: 120, due: 120 });
  });

  it("is not decided by a transport challan trip of a unit that is already final", () => {
    const request = twoUnits([
      newRow("same_day_replacement", "SN1", {}, 0),
      row("informationUpdated", "SN1", { inboundCourierCharge: 60, courierCharge: 60, chargeSource: "transport_challan_receive", chargeTo: "company" }, 1),
    ]);
    expect(totals(request)).toMatchObject({ service: 600, courier: 0, due: 600 });
    expect(computeCharges(request).companyBorne).toBe(60);
  });

  it("does not take anything else for a decision", () => {
    const notDecisions: any[][] = [
      [newRow("gone_for_service", "SN1", { outboundCourierCharge: 0, chargeTo: "company" }, 1)],
      [newRow("in_for_service", "SN1", { chargeTo: "company" }, 1)],
      [newRow("rejected_for_service", "SN1", { reason: "Beyond repair", chargeTo: "company" }, 1)],
      [row("informationUpdated", "SN1", { note: "Serial corrected", chargeTo: "company" }, 1)],
      [row("informationUpdated", "SN1", { outboundCourierCharge: 0, chargeSource: "transport_challan_dispatch", chargeTo: "company" }, 1)],
      [newRow("back_from_service", "SN1", { chargeTo: "Company" }, 1)],
      [newRow("back_from_service", "SN1", { chargeTo: "" }, 1)],
      [newRow("back_from_service", "SN1", { chargeTo: true }, 1)],
      [newRow("back_from_service", "SN1", {}, 1)],
      [newRow("back_from_service", "SN1", { chargeTo: "company", reversed: true }, 1)],
      [newRow("back_from_service", "SN1", { chargeTo: "company", voided: "true" }, 1)],
      [newRow("back_from_service", null, { chargeTo: "company" }, 1)],
      [newRow("back_from_service", "SN9", { chargeTo: "company" }, 1)],
    ];
    notDecisions.forEach((statusUpdates, position) => {
      expect(totals(twoUnits(statusUpdates)), `case ${position}`).toMatchObject({ service: 600, due: 600 });
    });
  });

  it("bills no estimate at all once a row that names no payer has a service charge, as before", () => {
    const request = twoUnits([newRow("back_from_service", "SN1", { serviceChargeOnReturn: 450 }, 1)]);
    expect(totals(request)).toMatchObject({ service: 450, due: 450 });
    // Also beside a charge that names one.
    const mixed = twoUnits([newRow("back_from_service", "SN1", { serviceChargeOnReturn: 450 }, 1), newRow("in_house_repair", "SN1", { repairCharge: 10, chargeTo: "customer" }, 2)]);
    expect(totals(mixed)).toMatchObject({ service: 460, due: 460 });
    expect(computeCharges(request).usedIntakeEstimate).toBe(false);
    expect(computeCharges(request).lines.map((l) => l.kind)).toEqual(["return_service"]);
  });

  it("matches the unit whatever the spacing or case of the serial", () => {
    const request = rma({
      units: [unit("ab  12", 300), unit("SN2", 200)],
      statusUpdates: [newRow("back_from_service", " AB 12 ", { chargeTo: "company" }, 1)],
    });
    expect(totals(request)).toMatchObject({ service: 200, due: 200 });
  });

  it("keeps the charge for the whole RMA when the RMA lists no units", () => {
    const request = { overallServiceCharge: 100, servicedProducts: [], statusUpdates: [newRow("back_from_service", "SN1", { chargeTo: "company" }, 1)] };
    expect(totals(request)).toMatchObject({ service: 100, due: 100 });
  });

  it("decides both units when two units share a serial", () => {
    const request = rma({
      units: [unit("NA", 300), unit("NA", 200)],
      overallServiceCharge: 100,
      statusUpdates: [newRow("in_house_repair", "NA", { repairCharge: 0, chargeTo: "company" }, 1)],
    });
    expect(totals(request)).toMatchObject({ service: 0, due: 0 });
  });
});

describe("two names for one amount are never added together", () => {
  it("on a return entry, whoever pays", () => {
    for (const chargeTo of ["customer", "company"]) {
      const request = rma({
        statusUpdates: [newRow("back_from_service", "SN1", { inboundCourierCharge: 120, courierCharge: 120, serviceChargeOnReturn: 500, repairCost: 500, chargeTo }, 1)],
      });
      const charges = computeCharges(request);
      expect(charges.lines.map((l) => l.amount)).toEqual([120, 500]);
      expect(charges.serviceCharge + charges.courierCharge + charges.companyBorne).toBe(620);
    }
  });

  it("on a close made in the mobile app, which writes the amount as repair cost too", () => {
    const repaired = rma({ statusUpdates: [newRow("closed", "SN1", { resolution: "repaired", repairCost: 500, totalAmount: 500, paymentMode: "cash" }, 1)] });
    expect(totals(repaired)).toMatchObject({ service: 500, due: 500 });
    const replaced = rma({ statusUpdates: [newRow("same_day_replacement", "SN1", { resolution: "replaced", repairCost: 400, customerPayableCharge: 400, replacements: [{ oldSerial: "SN1", newSerial: "N1" }] }, 1)] });
    expect(totals(replaced)).toMatchObject({ service: 400, due: 400 });
    const onlyRepairCost = rma({ statusUpdates: [newRow("closed", "SN1", { repairCost: 500 }, 1)] });
    expect(totals(onlyRepairCost)).toMatchObject({ service: 0, due: 0 });
  });

  it("when the mobile app closes with nothing typed, the earlier entries stay billed", () => {
    const request = rma({
      statusUpdates: [
        newRow("back_from_service", "SN1", { inboundCourierCharge: 120, courierCharge: 120, serviceChargeOnReturn: 500, chargeTo: "customer" }, 1),
        newRow("closed", "SN1", { resolution: "repaired", repairCost: 0, totalAmount: 0, paymentMode: "cash", paymentReference: "" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 500, courier: 120, due: 620 });
  });
});

describe("entries saved back by the mobile app, where every value is text", () => {
  it("reads amounts, ticks and the payer from text", () => {
    const request = rma({
      units: [unit("SN1", 300), unit("SN2", 200)],
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: "80", dispatchMode: "courier", chargeTo: "customer", requestedStatus: "gone_for_service", reversed: "false", voided: "false" }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: "150", courierCharge: "150", serviceChargeOnReturn: "800", repairCost: "800", chargeTo: "company", informCustomer: "true", receiveMode: "courier", requestedStatus: "back_from_service" }, 1),
        row("in_house_repair", "SN2", { repairCharge: "450.50", chargeTo: "customer", waterDamage: "true", requestedStatus: "in_house_repair" }, 2),
        row("closed", "SN2", { totalAmount: "350.00", partsAndServices: [{ name: "Fan", cost: "250" }, { name: "Labour", cost: "100" }], customerPayableCharge: 0, chargeNotes: "", chargeTo: "customer", requestedStatus: "closed" }, 3),
      ],
    });
    expect(totals(request)).toMatchObject({ service: 800.5, courier: 80, due: 880.5 });
    expect(computeCharges(request).companyBorne).toBe(950);
    expect(computeCharges(request).lines.every((l) => typeof l.amount === "number")).toBe(true);
  });

  it("bills from the amount when the app has dropped the lines or turned them into text", () => {
    const dropped = rma({ statusUpdates: [row("in_house_repair", "SN1", { repairCharge: "200", chargeTo: "customer", requestedStatus: "in_house_repair" }, 1)] });
    expect(totals(dropped)).toMatchObject({ service: 200 });
    expect(computeCharges(dropped).lines[0].detail).toBeUndefined();
    const garbled = rma({ statusUpdates: [row("back_from_service", "SN1", { serviceChargeOnReturn: "200", partsAndServices: "[{name: Fan, cost: 200}]", chargeTo: "company", requestedStatus: "back_from_service" }, 1)] });
    expect(computeCharges(garbled).companyBorne).toBe(200);
    expect(computeCharges(garbled).lines[0].detail).toBeUndefined();
  });

  it("treats the text 'null' as nothing", () => {
    const request = rma({
      units: [unit("SN1", 300)],
      statusUpdates: [row("in_house_repair", "SN1", { repairCharge: "null", chargeTo: "null", requestedStatus: "in_house_repair" }, 1)],
    });
    // Not an amount and not a payer: the estimate is still billed, to the customer.
    expect(totals(request)).toMatchObject({ service: 300, due: 300 });
    expect(computeCharges(request).companyBorne).toBe(0);
  });

  it("does not count an undone entry whose mark came back as text", () => {
    const request = rma({
      statusUpdates: [
        row("in_house_repair", "SN1", { repairCharge: "450", chargeTo: "company", reversed: "true", requestedStatus: "in_house_repair" }, 1),
        row("in_house_repair", "SN1", { repairCharge: "100", chargeTo: "company", reversed: "false", requestedStatus: "in_house_repair" }, 2),
      ],
    });
    expect(computeCharges(request).companyBorne).toBe(100);
  });

  it("still sees two trips when the amounts are text", () => {
    const request = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: "100", requestedStatus: "gone_for_service" }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: "10", requestedStatus: "back_from_service" }, 1),
        row("gone_for_service", "SN1", { outboundCourierCharge: "60", requestedStatus: "gone_for_service" }, 2),
      ],
    });
    expect(totals(request)).toMatchObject({ courier: 170 });
  });

  it("reads a tick as set only for true or the text 'true'", () => {
    for (const value of [true, "true", "TRUE", " true "]) expect(isFlagSet(value)).toBe(true);
    for (const value of [false, "false", "", "yes", "1", 1, 0, null, undefined, {}, []]) expect(isFlagSet(value)).toBe(false);
  });
});

describe("the bill of one unit", () => {
  const out = newRow("gone_for_service", "SN1", { serviceCenterName: "Cool Care", dispatchMode: "courier", courierName: "BlueDart", docketNumber: "D1", trackingNumber: "D1", outboundCourierCharge: 80, chargeTo: "company" }, 0);
  const back = newRow("back_from_service", "SN1", {
    receiveMode: "hand_carry",
    personName: "Sunil",
    inboundCourierCharge: 120,
    courierCharge: 120,
    partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }],
    serviceChargeOnReturn: 1250,
    repairCost: 1250,
    chargeTo: "customer",
  }, 1);
  const inHouse = newRow("in_house_repair", "SN1", { engineerName: "Ravi", partsAndServices: [{ name: "Cleaning", cost: 100 }], repairCharge: 100, chargeTo: "company" }, 2);
  const close = newRow("closed", "SN1", { resolution: "repaired", partsAndServices: [{ name: "Labour", cost: "150" }], totalAmount: "150.00", otherCharges: 25, chargeTo: "customer" }, 3);
  const otherUnit = newRow("back_from_service", "SN2", { serviceChargeOnReturn: 300, chargeTo: "customer" }, 4);
  // Stored out of order on purpose: the bill goes by the time of each entry.
  const request = rma({
    units: [unit("SN1", 300), unit("SN2", 200)],
    overallServiceCharge: 100,
    statusUpdates: [close, otherUnit, back, out, inHouse],
  });

  it("lists the unit's lines oldest entry first, in plain words", () => {
    const bill = unitBill(request, "SN1");
    expect(bill.lines.map((l) => [l.label, l.detail, l.amount, l.payer])).toEqual([
      ["Courier to service center", "Cool Care, BlueDart, docket D1", 80, "company"],
      ["Courier from service center", "Hand carry by Sunil", 120, "customer"],
      ["Service center repair", "Fan motor, Gas refill", 1250, "customer"],
      ["In-house repair", "Cleaning", 100, "company"],
      ["Parts and service at close", "Labour", 150, "customer"],
      ["Other charges", undefined, 25, "customer"],
    ]);
    expect(bill.customerTotal).toBe(1545);
    expect(bill.companyBorne).toBe(180);
    expect(bill.lines.map((l) => l.sourceUpdateId)).toEqual([out._id, back._id, back._id, inHouse._id, close._id, close._id]);
    expect(bill.lines.map((l) => l.sourceStatus)).toEqual(["gone_for_service", "back_from_service", "back_from_service", "in_house_repair", "closed", "closed"]);
  });

  it("has only that unit's lines, and no line for the whole RMA", () => {
    expect(unitBill(request, "SN2").lines.map((l) => [l.serial, l.label, l.amount])).toEqual([["SN2", "Service center repair", 300]]);
    expect(unitBill(request, "SN2")).toMatchObject({ customerTotal: 300, companyBorne: 0 });
    expect(unitBill(request, "SN9")).toEqual({ lines: [], customerTotal: 0, companyBorne: 0 });
    expect(unitBill(request, "")).toEqual({ lines: [], customerTotal: 0, companyBorne: 0 });
    expect(unitBill(request, undefined)).toEqual({ lines: [], customerTotal: 0, companyBorne: 0 });
    expect(unitBill(null, "SN1")).toEqual({ lines: [], customerTotal: 0, companyBorne: 0 });
  });

  it("finds the unit whatever the spacing or case of the serial", () => {
    expect(unitBill(request, " sn1 ")).toEqual(unitBill(request, "SN1"));
  });

  it("is made of the same lines as the RMA's charges, and the units add up to the amount due", () => {
    const charges = computeCharges(request);
    const first = unitBill(request, "SN1");
    const second = unitBill(request, "SN2");
    for (const line of [...first.lines, ...second.lines]) expect(charges.lines).toContainEqual(line);
    expect(first.lines.length + second.lines.length).toBe(charges.lines.length);
    expect(first.customerTotal + second.customerTotal).toBe(charges.amountDue);
    expect(first.companyBorne + second.companyBorne).toBe(charges.companyBorne);
  });

  it("puts the intake estimate first and leaves out the charge for the whole RMA", () => {
    const estimated = rma({
      units: [unit("SN1", 300), unit("SN2", 200)],
      overallServiceCharge: 100,
      statusUpdates: [row("gone_for_service", "SN1", { outboundCourierCharge: 80, personName: "Ravi" }, 0)],
    });
    const bill = unitBill(estimated, "SN1");
    expect(bill.lines.map((l) => [l.label, l.detail, l.amount, l.payer])).toEqual([
      ["Estimate at intake", undefined, 300, "customer"],
      ["Courier to service center", "Hand carry by Ravi", 80, "customer"],
    ]);
    expect(bill.customerTotal).toBe(380);
    const charges = computeCharges(estimated);
    expect(bill.customerTotal + unitBill(estimated, "SN2").customerTotal + 100).toBe(charges.amountDue);
  });

  it("lists two trips in the order they happened", () => {
    const trips = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 100, docketNumber: "D1" }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 10, serviceChargeOnReturn: 900, billDetails: "INV-7" }, 1),
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 60, docketNumber: "D2" }, 2),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 20, serviceChargeOnReturn: 300, serviceCenterRemarks: "Board replaced" }, 3),
      ],
    });
    expect(unitBill(trips, "SN1").lines.map((l) => [l.kind, l.amount, l.detail])).toEqual([
      ["outbound_courier", 100, "Docket D1"],
      ["return_courier", 10, undefined],
      ["return_service", 900, "Bill INV-7"],
      ["outbound_courier", 60, "Docket D2"],
      ["return_courier", 20, undefined],
      ["return_service", 300, "Board replaced"],
    ]);
    expect(unitBill(trips, "SN1").customerTotal).toBe(1390);
  });

  it("orders entries saved at the same moment by the order they were written", () => {
    const sameMoment = rma({
      statusUpdates: [
        newRow("in_house_repair", "SN1", { repairCharge: 100 }, 3),
        newRow("closed", "SN1", { totalAmount: 50 }, 3),
      ],
    });
    expect(unitBill(sameMoment, "SN1").lines.map((l) => l.kind)).toEqual(["in_house_repair", "closing_parts"]);
  });

  it("leaves out an entry that names no unit, which stays in the RMA's totals", () => {
    const noUnit = rma({ statusUpdates: [newRow("back_from_service", null, { serviceChargeOnReturn: 500 }, 1)] });
    expect(unitBill(noUnit, "SN1").lines).toEqual([]);
    expect(totals(noUnit)).toMatchObject({ service: 500 });
  });

  it("does not change the RMA it reads", () => {
    const before = JSON.stringify(request);
    unitBill(request, "SN1");
    computeCharges(request);
    getCollectibleBreakdown(request);
    expect(JSON.stringify(request)).toBe(before);
  });
});

describe("charge lines: labels and the entry they came from", () => {
  it("names every kind of amount in plain words", () => {
    const request = rma({
      statusUpdates: [
        newRow("gone_for_service", "SN1", { outboundCourierCharge: 1 }, 0),
        newRow("back_from_service", "SN1", { inboundCourierCharge: 2, serviceChargeOnReturn: 3 }, 1),
        newRow("in_house_repair", "SN1", { repairCharge: 4 }, 2),
        newRow("closed", "SN1", { totalAmount: 5, otherCharges: 6 }, 3),
        newRow("same_day_replacement", "SN2", { customerPayableCharge: 7, chargeNotes: " Upgrade to a newer model " }, 4),
      ],
    });
    const byKind = Object.fromEntries(computeCharges(request).lines.map((l) => [l.kind, l.label]));
    expect(byKind).toEqual({
      outbound_courier: "Courier to service center",
      return_courier: "Courier from service center",
      return_service: "Service center repair",
      in_house_repair: "In-house repair",
      closing_parts: "Parts and service at close",
      closing_payable: "Replacement charge",
      closing_other: "Other charges",
    });
    expect(computeCharges(request).lines.find((l) => l.kind === "closing_payable")?.detail).toBe("Upgrade to a newer model");
    const estimate = computeCharges(rma({ units: [unit("SN1", 300)], overallServiceCharge: 100 }));
    expect(estimate.lines.map((l) => [l.kind, l.label])).toEqual([
      ["intake_estimate", "Estimate at intake"],
      ["intake_overall", "Additional service charge (estimate)"],
    ]);
  });

  it("names the entry by `id` in the browser, where the row has no `_id`", () => {
    const asBrowser = (entry: any) => {
      const { _id, ...rest } = entry;
      return { ...rest, id: _id };
    };
    const out = row("gone_for_service", "SN1", { outboundCourierCharge: 80 }, 0);
    const back = row("back_from_service", "SN1", { inboundCourierCharge: 120 }, 1);
    const charges = computeCharges(rma({ statusUpdates: [asBrowser(out), asBrowser(back)] }));
    expect(charges.lines.map((l) => l.sourceUpdateId)).toEqual([out._id, back._id]);
    expect(unitBill(rma({ statusUpdates: [asBrowser(out), asBrowser(back)] }), "SN1").lines.map((l) => l.sourceUpdateId)).toEqual([out._id, back._id]);
  });

  it("prefers `_id`, turns an id into text, and leaves it out when the row has neither", () => {
    const both = { ...row("back_from_service", "SN1", { inboundCourierCharge: 120 }, 1), _id: "stored-id", id: "browser-id" };
    expect(computeCharges(rma({ statusUpdates: [both] })).lines[0].sourceUpdateId).toBe("stored-id");
    const objectId = { ...row("back_from_service", "SN1", { inboundCourierCharge: 120 }, 1), _id: { toString: () => "65f0c0c0c0c0c0c0c0c0c0c0" } };
    expect(computeCharges(rma({ statusUpdates: [objectId] })).lines[0].sourceUpdateId).toBe("65f0c0c0c0c0c0c0c0c0c0c0");
    const { _id, ...neither } = row("back_from_service", "SN1", { inboundCourierCharge: 120 }, 1);
    expect(computeCharges(rma({ statusUpdates: [neither] })).lines[0].sourceUpdateId).toBeUndefined();
  });

  it("says how the unit travelled from whichever fields hold it", () => {
    const detailOf = (details: Record<string, any>) =>
      computeCharges(rma({ statusUpdates: [row("gone_for_service", "SN1", { outboundCourierCharge: 10, ...details }, 0)] })).lines[0].detail;
    expect(detailOf({ courierName: "BlueDart", docketNumber: "D1" })).toBe("BlueDart, docket D1");
    expect(detailOf({ courierName: "BlueDart" })).toBe("BlueDart");
    expect(detailOf({ trackingNumber: "T1" })).toBe("Docket T1");
    expect(detailOf({ dispatchMode: "hand_carry", personName: "Ravi", courierName: "" })).toBe("Hand carry by Ravi");
    expect(detailOf({ dispatchMode: "hand_carry", personName: "" })).toBe("Hand carry");
    expect(detailOf({ dispatchMode: "courier", courierName: "", personName: "Ravi", docketNumber: "" })).toBeUndefined();
    expect(detailOf({})).toBeUndefined();
  });
});

// --- Old RMAs must come to exactly what they came to before -------------------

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

const OLD_ROW_STATUSES = [
  "gone_for_service", "gone_for_service", "gone_for_service",
  "back_from_service", "back_from_service", "back_from_service",
  "closed", "closed",
  "same_day_replacement",
  "rejected_for_service",
  "in_house_repair",
  "in_for_service",
  "informationUpdated", "informationUpdated",
];

/**
 * An RMA as they were stored before this step: only the old detail keys (no
 * `chargeTo`, no `requestedStatus`, no `repairCharge`), with everything real
 * histories have and a few things they should not: statuses in any order and
 * repeated, undone rows, charge notes, amounts as text, several units, payments,
 * rows with no unit, no date, no id, or no details at all.
 */
function makeOldRma(random: () => number): any {
  const chance = (probability: number) => random() < probability;
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const amount = (): any => {
    const roll = random();
    if (roll < 0.22) return 0;
    if (roll < 0.42) return int(1, 2000);
    if (roll < 0.57) return int(1, 200000) / 100;
    if (roll < 0.67) return String(int(1, 2000));
    if (roll < 0.75) return (int(1, 200000) / 100).toFixed(2);
    if (roll < 0.79) return "1,200";
    if (roll < 0.82) return -int(1, 300);
    if (roll < 0.85) return String(-int(1, 300));
    if (roll < 0.88) return "";
    if (roll < 0.91) return null;
    if (roll < 0.94) return pick(["ask customer", "Rs. 450.50", "SN12345", "null"]);
    return pick([0.1, 0.2, 0.3, 33.33, 33.34, 1750.99, 900.4]);
  };
  const put = (details: Record<string, any>, key: string, probability: number, value: () => any = amount) => {
    if (chance(probability)) details[key] = value();
  };
  const text = (values: string[]) => () => pick(values);

  const serials = ["SN1", "SN2", "SN3", "SN4"].slice(0, int(1, 4));
  if (serials.length > 1 && chance(0.05)) serials[1] = serials[0];
  const units = serials.map((serialNumber) => ({
    serialNumber: chance(0.03) ? pick(["", undefined as any]) : serialNumber,
    serviceCharge: chance(0.5) ? amount() : 0,
    status: "in_for_service",
    inWarranty: chance(0.5),
  }));
  const split = units.length > 1 && chance(0.4) ? int(1, units.length - 1) : units.length;
  const servicedProducts = [{ productName: "Router", items: units.slice(0, split) }];
  if (split < units.length) servicedProducts.push({ productName: "Switch", items: units.slice(split) });

  const statusUpdates: any[] = [];
  const rowCount = int(0, 12);
  for (let position = 0; position < rowCount; position += 1) {
    if (chance(0.01)) {
      statusUpdates.push(null);
      continue;
    }
    const status = pick(OLD_ROW_STATUSES);
    const details: Record<string, any> = {};
    if (!chance(0.08)) details.item = chance(0.03) ? "SN9" : pick(serials);

    if (status === "gone_for_service") {
      put(details, "outboundCourierCharge", 0.8);
      put(details, "docketNumber", 0.5, text(["", "D1", "D2"]));
      put(details, "trackingNumber", 0.5, text(["", "T1"]));
      put(details, "courierName", 0.5, text(["", "BlueDart"]));
      put(details, "personName", 0.2, text(["", "Ravi"]));
      put(details, "serviceCenterName", 0.6, text(["Cool Care"]));
      put(details, "engineerName", 0.6, text(["Cool Care"]));
      // The row a receive reversal writes.
      if (chance(0.1)) details.reversalOfReceiveAt = "2026-01-01T10:01:00.000Z";
      if (chance(0.05)) details.reversalReason = pick(["", "wrong unit"]);
    } else if (status === "back_from_service") {
      put(details, "inboundCourierCharge", 0.7);
      put(details, "courierCharge", 0.7);
      put(details, "serviceChargeOnReturn", 0.7);
      put(details, "repairCost", 0.7);
      put(details, "inboundDocketNumber", 0.5, text(["", "R1"]));
      put(details, "docketNumber", 0.5, text(["", "R2"]));
      put(details, "courierName", 0.4, text(["", "DTDC"]));
      put(details, "personName", 0.2, text(["", "Sunil"]));
      // A note that looks like an amount: it must never be billed.
      put(details, "finalEstimate", 0.3, text(["500", "about 1,200", ""]));
      put(details, "billDetails", 0.2, text(["INV-1"]));
    } else if (status === "closed" || status === "same_day_replacement" || status === "rejected_for_service") {
      put(details, "totalAmount", 0.6);
      put(details, "customerPayableCharge", 0.5);
      put(details, "otherCharges", 0.3);
      put(details, "repairCost", 0.5);
      put(details, "amountCollectedNow", 0.2);
      put(details, "resolution", 0.6, text(["repaired", "replaced"]));
      put(details, "paymentMode", 0.6, text(["cash", "upi"]));
      put(details, "reason", 0.2, text(["Beyond repair"]));
      if (chance(0.3)) details.partsAndServices = [{ name: "Fan", cost: amount() }, { name: "Labour", cost: amount() }];
      if (chance(0.2)) details.replacements = [{ oldSerial: details.item ?? "SN1", newSerial: "N1" }];
    } else if (status === "in_house_repair") {
      put(details, "serviceCenterName", 0.6, text(["Ravi"]));
      put(details, "engineerName", 0.6, text(["Ravi"]));
      // Amounts under names an in-house entry was never billed from.
      put(details, "totalAmount", 0.3);
      put(details, "repairCost", 0.3);
      put(details, "serviceChargeOnReturn", 0.2);
      put(details, "outboundCourierCharge", 0.2);
    } else if (status === "informationUpdated") {
      const kind = random();
      if (kind < 0.3) {
        put(details, "outboundCourierCharge", 0.9);
        details.chargeSource = "transport_challan_dispatch";
      } else if (kind < 0.7) {
        put(details, "inboundCourierCharge", 0.7);
        put(details, "courierCharge", 0.6);
        put(details, "serviceChargeOnReturn", 0.7);
        put(details, "repairCost", 0.6);
        details.chargeSource = "transport_challan_receive";
      } else if (kind < 0.8) {
        put(details, "outboundCourierCharge", 0.8);
        put(details, "inboundCourierCharge", 0.8);
        put(details, "serviceChargeOnReturn", 0.8);
      } else {
        details.note = "Serial corrected";
      }
    } else {
      details.notes = "Service request created.";
    }

    if (chance(0.15)) details.reversed = pick([true, "true", " TRUE "]);
    else if (chance(0.1)) details.reversed = pick([false, "false"]);
    if (chance(0.08)) details.voided = pick([true, "true"]);
    else if (chance(0.05)) details.voided = pick([false, "false"]);

    const at = new Date(Date.UTC(2026, 0, 1, 10, int(0, 6)));
    const entry: any = { status, details };
    const idRoll = random();
    if (idRoll < 0.9) entry._id = `r${position}`;
    else if (idRoll < 0.95) entry._id = "";
    const dateRoll = random();
    if (dateRoll < 0.65) entry.updatedAt = at.toISOString();
    else if (dateRoll < 0.95) entry.updatedAt = at;
    else if (dateRoll < 0.975) entry.updatedAt = "not a date";
    const brokenRoll = random();
    if (brokenRoll < 0.01) entry.details = "oops";
    else if (brokenRoll < 0.02) delete entry.details;
    statusUpdates.push(entry);
  }

  const payments = Array.from({ length: chance(0.5) ? int(1, 3) : 0 }, () => ({
    amount: pick([int(1, 1500), int(1, 150000) / 100, String(int(1, 1500)), 0]),
    paymentMode: pick(["cash", "upi"]),
  }));

  const request: any = { rmaCode: "RMA-OLD", servicedProducts, statusUpdates, payments };
  if (!chance(0.1)) request.overallServiceCharge = chance(0.5) ? amount() : 0;
  return request;
}

describe("old RMAs come to exactly what they came to before", () => {
  const SEEDS = [20260102, 7, 987654321];
  const CASES_PER_SEED = 8000;

  const stripNewFields = (line: any) => {
    const { payer, label, detail, ...rest } = line;
    return rest;
  };

  function compareWithBefore(request: any) {
    const before = legacyComputeCharges(request);
    const now = computeCharges(request);
    for (const key of ["serviceCharge", "courierCharge", "otherCharges", "amountDue"] as const) {
      if (!Object.is(now[key], before[key])) throw new Error(`${key}: was ${before[key]}, is ${now[key]}`);
    }
    expect(now.usedIntakeEstimate).toBe(before.usedIntakeEstimate);
    expect(now.lines.map(stripNewFields)).toEqual(before.lines);
    expect(now.lines.every((line) => line.payer === "customer")).toBe(true);
    expect(now.companyBorne).toBe(0);
    expect(now.sources.outbound).toEqual(before.sources.outbound);
    expect(now.sources.returned).toEqual(before.sources.returned);
    expect(now.sources.terminalReceive).toEqual(before.sources.terminalReceive);
    expect(now.sources.closing).toEqual(before.sources.closing);

    const breakdownBefore = legacyGetCollectibleBreakdown(request);
    const { companyBorne, ...breakdownNow } = getCollectibleBreakdown(request);
    for (const key of ["serviceCharge", "courierCharge", "otherCharges", "amountDue", "amountCollected", "balanceDue"] as const) {
      if (!Object.is(breakdownNow[key], breakdownBefore[key])) throw new Error(`collectible.${key}: was ${breakdownBefore[key]}, is ${breakdownNow[key]}`);
    }
    expect(breakdownNow).toEqual(breakdownBefore);
    expect(companyBorne).toBe(0);
    return now;
  }

  it(`over ${SEEDS.length * CASES_PER_SEED} generated RMAs that use only the old keys`, () => {
    const seen = {
      cases: 0,
      billedFromHistory: 0,
      billedFromEstimate: 0,
      withCourier: 0,
      withOther: 0,
      withUndoneRow: 0,
      withPostedCharges: 0,
      withRepeatedStatus: 0,
      withSeveralUnits: 0,
      withTextAmount: 0,
      partlyPaid: 0,
      withInHouseRow: 0,
    };
    for (const seed of SEEDS) {
      const random = seededRandom(seed);
      for (let number = 0; number < CASES_PER_SEED; number += 1) {
        const request = makeOldRma(random);
        const stored = JSON.stringify(request);
        // The generator must stay on old keys, or this test proves nothing.
        if (/"(chargeTo|chargeToReason|requestedStatus|repairCharge)"/.test(stored)) {
          throw new Error(`seed ${seed}, case ${number}: the generator wrote a new key`);
        }
        let now;
        try {
          now = compareWithBefore(request);
        } catch (error) {
          // To replay: seededRandom(seed), then makeOldRma() `number + 1` times; the last one is this RMA.
          throw new Error(`Old RMA changed. seed ${seed}, case ${number}\n${(error as Error).message}\n${stored}`);
        }
        const rows: any[] = request.statusUpdates.filter((u: any) => u && typeof u.details === "object");
        seen.cases += 1;
        if (now.usedIntakeEstimate) seen.billedFromEstimate += 1;
        else seen.billedFromHistory += 1;
        if (now.courierCharge !== 0) seen.withCourier += 1;
        if (now.otherCharges !== 0) seen.withOther += 1;
        if (rows.some((u) => isFlagSet(u.details.reversed) || isFlagSet(u.details.voided))) seen.withUndoneRow += 1;
        if (now.sources.terminalReceive.length > 0) seen.withPostedCharges += 1;
        const unitStatuses = rows.map((u) => `${u.details.item}|${u.status}`);
        if (new Set(unitStatuses).size < unitStatuses.length) seen.withRepeatedStatus += 1;
        if (request.servicedProducts.reduce((count: number, p: any) => count + p.items.length, 0) > 1) seen.withSeveralUnits += 1;
        if (/"(outboundCourierCharge|inboundCourierCharge|serviceChargeOnReturn|totalAmount)":"\d/.test(stored)) seen.withTextAmount += 1;
        const breakdown = getCollectibleBreakdown(request);
        if (breakdown.amountCollected > 0 && breakdown.balanceDue > 0) seen.partlyPaid += 1;
        if (rows.some((u) => u.status === "in_house_repair")) seen.withInHouseRow += 1;
      }
    }
    // The generated RMAs really do cover the cases named above.
    expect(seen.cases).toBe(SEEDS.length * CASES_PER_SEED);
    expect(seen.cases).toBeGreaterThanOrEqual(20000);
    expect(seen.billedFromHistory).toBeGreaterThan(5000);
    expect(seen.billedFromEstimate).toBeGreaterThan(5000);
    expect(seen.withCourier).toBeGreaterThan(5000);
    expect(seen.withOther).toBeGreaterThan(1000);
    expect(seen.withUndoneRow).toBeGreaterThan(5000);
    expect(seen.withPostedCharges).toBeGreaterThan(2000);
    expect(seen.withRepeatedStatus).toBeGreaterThan(5000);
    expect(seen.withSeveralUnits).toBeGreaterThan(10000);
    expect(seen.withTextAmount).toBeGreaterThan(5000);
    expect(seen.partlyPaid).toBeGreaterThan(2000);
    expect(seen.withInHouseRow).toBeGreaterThan(3000);
  }, 120_000);

  it("makes the same RMAs again from the same seed", () => {
    const first = seededRandom(42);
    const second = seededRandom(42);
    for (let number = 0; number < 50; number += 1) {
      expect(JSON.stringify(makeOldRma(first))).toBe(JSON.stringify(makeOldRma(second)));
    }
    expect(JSON.stringify(makeOldRma(seededRandom(1)))).not.toBe(JSON.stringify(makeOldRma(seededRandom(2))));
  });

  it("would notice a change: the same check fails for an RMA that has a new key", () => {
    const changed = rma({ statusUpdates: [row("back_from_service", "SN1", { serviceChargeOnReturn: 500, chargeTo: "company" }, 1)] });
    expect(() => compareWithBefore(changed)).toThrow();
    const inHouse = rma({ statusUpdates: [row("in_house_repair", "SN1", { repairCharge: 500 }, 1)] });
    expect(() => compareWithBefore(inHouse)).toThrow();
  });
});
