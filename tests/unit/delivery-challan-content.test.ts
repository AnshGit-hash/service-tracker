import { describe, expect, it } from "vitest";
import { deliveryChallanChargeRows, deliveryChallanUnitText } from "@/lib/utils/delivery-challan-content";
import { getCollectibleBreakdown, unitHistoryRows } from "@/lib/utils/service-charges";
import { closedRepaired, rma, row, sentAndReturned, unit } from "./charge-fixtures";

const amountOf = (rows: ReturnType<typeof deliveryChallanChargeRows>, label: string) =>
  rows.find((r) => r.label === label)?.amount;

/**
 * Histories with the totals the challan must print: [service, courier, total].
 * Most of them used to give the challan a different total from the screen.
 */
const histories: Array<[string, any, [string, string, string]]> = [
  ["a unit sent out and closed", rma({
    statusUpdates: [...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }), closedRepaired("SN1", [["Fan", 250]])],
  }), ["Rs. 750.00", "Rs. 200.00", "Rs. 950.00"]],
  ["a status recorded twice for one unit", rma({
    statusUpdates: [
      row("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 0),
      row("gone_for_service", "SN1", { outboundCourierCharge: 100 }, 1),
      row("back_from_service", "SN1", { inboundCourierCharge: 50, serviceChargeOnReturn: 600 }, 2),
      row("back_from_service", "SN1", { inboundCourierCharge: 50, serviceChargeOnReturn: 600 }, 3),
      closedRepaired("SN1", [], 4),
    ],
  }), ["Rs. 600.00", "Rs. 150.00", "Rs. 750.00"]],
  ["a later note on a closed unit", rma({
    statusUpdates: [closedRepaired("SN1", [["Fan", 250]], 1), row("informationUpdated", "SN1", { note: "Serial corrected" }, 2)],
  }), ["Rs. 250.00", "Rs. 0.00", "Rs. 250.00"]],
  ["courier recorded but no service charge, with an intake estimate", rma({
    units: [unit("SN1", 300)],
    statusUpdates: [...sentAndReturned("SN1", { outbound: 80, inbound: 20 }), closedRepaired("SN1", [], 5)],
  }), ["Rs. 300.00", "Rs. 100.00", "Rs. 400.00"]],
  ["return charges posted for a replaced unit that also came back", rma({
    statusUpdates: [
      row("back_from_service", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 1),
      row("informationUpdated", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 350 }, 2),
      row("same_day_replacement", "SN1", { customerPayableCharge: 100, otherCharges: 40 }, 3),
    ],
  }), ["Rs. 450.00", "Rs. 60.00", "Rs. 550.00"]],
  ["an amount saved with a comma", rma({
    statusUpdates: [row("closed", "SN1", { totalAmount: "1,200", customerPayableCharge: "abc" }, 1)],
  }), ["Rs. 1200.00", "Rs. 0.00", "Rs. 1200.00"]],
  ["two units, one still open", rma({
    units: [unit("SN1"), unit("SN2")],
    statusUpdates: [...sentAndReturned("SN1", { outbound: 50, service: 200 }), ...sentAndReturned("SN2", { outbound: 30, service: 100 }, 3), closedRepaired("SN1", [], 8)],
  }), ["Rs. 300.00", "Rs. 80.00", "Rs. 380.00"]],
];

describe("delivery challan charges", () => {
  it.each(histories)("prints the right totals, the same as the balance on screen: %s", (_name, request, [service, courier, total]) => {
    const rows = deliveryChallanChargeRows(request);
    expect(amountOf(rows, "Service Charges:")).toBe(service);
    expect(amountOf(rows, "Courier / Delivery Charges:")).toBe(courier);
    expect(amountOf(rows, "Total Amount to Collect:")).toBe(total);
    const screen = getCollectibleBreakdown(request);
    expect(`Rs. ${screen.serviceCharge.toFixed(2)}`).toBe(service);
    expect(`Rs. ${screen.courierCharge.toFixed(2)}`).toBe(courier);
    expect(`Rs. ${screen.amountDue.toFixed(2)}`).toBe(total);
    const other = amountOf(rows, "Other Charges:");
    expect(other).toBe(screen.otherCharges !== 0 ? `Rs. ${screen.otherCharges.toFixed(2)}` : undefined);
  });

  it("no longer doubles the bill when a status was recorded twice", () => {
    const rows = deliveryChallanChargeRows(histories[1][1]);
    expect(rows.map((r) => [r.label, r.amount])).toEqual([
      ["Service Charges:", "Rs. 600.00"],
      ["Courier / Delivery Charges:", "Rs. 150.00"],
      ["Total Amount to Collect:", "Rs. 750.00"],
    ]);
  });

  it("prints other charges on their own line, and only when there are any", () => {
    const rows = deliveryChallanChargeRows(histories[4][1]);
    expect(rows.map((r) => [r.label, r.amount, r.bold])).toEqual([
      ["Service Charges:", "Rs. 450.00", false],
      ["Courier / Delivery Charges:", "Rs. 60.00", false],
      ["Other Charges:", "Rs. 40.00", false],
      ["Total Amount to Collect:", "Rs. 550.00", true],
    ]);
  });

  it("prints no charges table when nothing is owed", () => {
    expect(deliveryChallanChargeRows(rma({ statusUpdates: [closedRepaired("SN1", [], 1)] }))).toEqual([]);
  });

  it("bills the intake estimate when nothing else is recorded", () => {
    const rows = deliveryChallanChargeRows(rma({ units: [unit("SN1", 300)], statusUpdates: [closedRepaired("SN1", [], 1)] }));
    expect(amountOf(rows, "Total Amount to Collect:")).toBe("Rs. 300.00");
  });
});

describe("delivery challan text for a unit", () => {
  it("describes the trip out, the trip back and the close", () => {
    const updates = [
      ...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }),
      closedRepaired("SN1", [["Fan", 250], ["Labour", 100]]),
    ];
    const text = deliveryChallanUnitText(unitHistoryRows(updates, "SN1"), "Main board replaced");
    expect(text).toBe([
      "Outbound Docket: OUT-SN1",
      "Courier (Out): BlueDart",
      "Return Docket: IN-SN1",
      "Courier (Return): DTDC",
      "Return Courier Charge: Rs. 120.00",
      "Service Charge (Return): Rs. 500.00",
      "Service Center Remarks: Main board replaced",
      "Resolution: repaired",
      "Notes: Handed over to customer.",
      "Parts: Fan (Rs. 250), Labour (Rs. 100)",
      "Payment Mode: cash",
    ].join("\n"));
  });

  it("keeps the resolution and parts when a later note exists for the unit", () => {
    const updates = [closedRepaired("SN1", [["Fan", 250]], 1), row("informationUpdated", "SN1", { note: "Serial corrected" }, 2)];
    const text = deliveryChallanUnitText(unitHistoryRows(updates, "SN1"));
    expect(text).toContain("Resolution: repaired");
    expect(text).toContain("Parts: Fan (Rs. 250)");
  });

  it("does not print a receive that was reversed", () => {
    const updates = [
      row("gone_for_service", "SN1", { docketNumber: "D1" }, 0),
      row("back_from_service", "SN1", { inboundDocketNumber: "R1", serviceChargeOnReturn: 500, reversed: true }, 1),
      row("rejected_for_service", "SN1", { reason: "Beyond repair" }, 2),
    ];
    const text = deliveryChallanUnitText(unitHistoryRows(updates, "SN1"));
    expect(text).toBe("Outbound Docket: D1\nReason: Beyond repair");
  });

  it("prints a replacement with its payable charge", () => {
    const updates = [
      row("same_day_replacement", "SN1", {
        replacements: [{ oldSerial: "SN1", newSerial: "SN9" }],
        customerPayableCharge: 400,
        chargeNotes: "upgrade",
        paymentMode: "upi",
        paymentReference: "UTR123",
      }, 1),
    ];
    expect(deliveryChallanUnitText(unitHistoryRows(updates, "SN1"))).toBe([
      "Replacements: SN1 -> SN9",
      "Payable Charge: Rs. 400.00",
      "Charge Notes: upgrade",
      "Payment Mode: upi",
      "Payment Ref: UTR123",
    ].join("\n"));
  });

  it("copes with values an edit saved back as plain text", () => {
    const updates = [
      row("back_from_service", "SN1", { inboundCourierCharge: "abc", serviceChargeOnReturn: "1,200" }, 0),
      row("closed", "SN1", { partsAndServices: "[object Object]", replacements: "[object Object]", customerPayableCharge: "n/a" }, 1),
    ];
    const text = deliveryChallanUnitText(unitHistoryRows(updates, "SN1"));
    expect(text).toBe("Service Charge (Return): Rs. 1200.00");
    expect(text).not.toContain("NaN");
  });

  it("reads the older field names, and prefers the newer ones when both are there", () => {
    const older = [
      row("gone_for_service", "SN1", { trackingNumber: "T1" }, 0),
      row("back_from_service", "SN1", { docketNumber: "R1", courierCharge: 25, repairCost: 500 }, 1),
    ];
    expect(deliveryChallanUnitText(unitHistoryRows(older, "SN1"))).toBe(
      "Outbound Docket: T1\nReturn Docket: R1\nReturn Courier Charge: Rs. 25.00\nService Charge (Return): Rs. 500.00"
    );
    const both = [
      row("back_from_service", "SN1", { inboundDocketNumber: "IN1", docketNumber: "R1", inboundCourierCharge: 0, courierCharge: 25, serviceChargeOnReturn: 0, repairCost: 500 }, 1),
    ];
    expect(deliveryChallanUnitText(unitHistoryRows(both, "SN1"))).toBe("Return Docket: IN1");
  });

  it("prints no line for a zero amount, whether it is stored as a number or as text", () => {
    for (const zero of [0, "0", "0.00", ""]) {
      const updates = [
        row("back_from_service", "SN1", { inboundDocketNumber: "IN1", inboundCourierCharge: zero, courierCharge: zero, serviceChargeOnReturn: zero, repairCost: zero }, 0),
        row("same_day_replacement", "SN1", { customerPayableCharge: zero, chargeNotes: "free" }, 1),
      ];
      expect(deliveryChallanUnitText(unitHistoryRows(updates, "SN1"))).toBe("Return Docket: IN1\nCharge Notes: free");
    }
  });

  it("says so when there is nothing to print", () => {
    expect(deliveryChallanUnitText(unitHistoryRows([], "SN1"))).toBe("Details not available.");
    expect(deliveryChallanUnitText(unitHistoryRows([row("closed", "SN1", {}, 1)], "SN1"))).toBe("Status updated without details.");
  });
});
