import { describe, expect, it } from "vitest";
import {
  allocateEvenly,
  computeCharges,
  getCollectibleBreakdown,
  parseAmount,
  unitHistoryRows,
} from "@/lib/utils/service-charges";
import { closedRepaired, rma, row, sentAndReturned, unit } from "./charge-fixtures";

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
      { serial: "SN1", kind: "intake_estimate", group: "service", amount: 300 },
      { serial: "", kind: "intake_overall", group: "service", amount: 100 },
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
    expect(charges.lines).toEqual([{ serial: "SN1", kind: "intake_estimate", group: "service", amount: 300 }]);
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
