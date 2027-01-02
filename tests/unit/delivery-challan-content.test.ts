import { describe, expect, it } from "vitest";
import {
  deliveryChallanChargeRows,
  deliveryChallanHandoverText,
  deliveryChallanUnitContent,
  deliveryChallanUnitText,
} from "@/lib/utils/delivery-challan-content";
import { getCollectibleBreakdown, unitBill, unitHistoryRows } from "@/lib/utils/service-charges";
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
    expect(amountOf(rows, "Total:")).toBe(total);
    // Nothing was paid on these RMAs: the whole total is still owed.
    expect(amountOf(rows, "Received:")).toBe("Rs. 0.00");
    expect(amountOf(rows, "Balance:")).toBe(total);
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
      ["Total:", "Rs. 750.00"],
      ["Received:", "Rs. 0.00"],
      ["Balance:", "Rs. 750.00"],
    ]);
  });

  it("prints other charges on their own line, and only when there are any", () => {
    const rows = deliveryChallanChargeRows(histories[4][1]);
    expect(rows.map((r) => [r.label, r.amount, r.bold])).toEqual([
      ["Service Charges:", "Rs. 450.00", false],
      ["Courier / Delivery Charges:", "Rs. 60.00", false],
      ["Other Charges:", "Rs. 40.00", false],
      ["Total:", "Rs. 550.00", true],
      ["Received:", "Rs. 0.00", false],
      ["Balance:", "Rs. 550.00", true],
    ]);
  });

  it("prints no charges table when nothing is owed", () => {
    expect(deliveryChallanChargeRows(rma({ statusUpdates: [closedRepaired("SN1", [], 1)] }))).toEqual([]);
  });

  it("gives the charge estimated for the whole RMA a row of its own, so the rows and the unit lines add up", () => {
    const request = rma({
      units: [unit("SN1", 300), unit("SN2", 50)],
      overallServiceCharge: 120,
      statusUpdates: [row("gone_for_service", "SN1", { outboundCourierCharge: 80, chargeTo: "customer" }, 0), closedRepaired("SN1", [], 1)],
    });
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount])).toEqual([
      ["Service Charges:", "Rs. 350.00"],
      ["Courier / Delivery Charges:", "Rs. 80.00"],
      ["Additional Service Charge:", "Rs. 120.00"],
      ["Total:", "Rs. 550.00"],
      ["Received:", "Rs. 0.00"],
      ["Balance:", "Rs. 550.00"],
    ]);
    // Once a service charge is recorded no estimate is billed, and the row is gone.
    request.statusUpdates.push(closedRepaired("SN1", [["Fan", 250]], 5));
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount]).slice(0, 3)).toEqual([
      ["Service Charges:", "Rs. 250.00"], ["Courier / Delivery Charges:", "Rs. 80.00"], ["Total:", "Rs. 330.00"],
    ]);
  });

  it("names the estimate of a unit that is not on the challan", () => {
    const request = rma({
      units: [unit("SN1", 300), unit("SN2", 500)],
      statusUpdates: [row("in_house_repair", "SN1", { repairCharge: 300, chargeTo: "customer" }, 0), closedRepaired("SN1", [], 1)],
    });
    request.payments = [{ amount: 300, paymentMode: "cash" }];
    const shown = (serials?: string[]) => deliveryChallanChargeRows(request, serials).map((r) => [r.label, r.amount]);
    const totals = [["Total:", "Rs. 800.00"], ["Received:", "Rs. 300.00"], ["Balance:", "Rs. 500.00"]];
    expect(shown([" sn1 "])).toEqual([
      ["Service Charges:", "Rs. 300.00"], ["Courier / Delivery Charges:", "Rs. 0.00"], ["Estimate for units not on this challan:", "Rs. 500.00"], ...totals,
    ]);
    const together = [["Service Charges:", "Rs. 800.00"], ["Courier / Delivery Charges:", "Rs. 0.00"], ...totals];
    expect(shown(["SN1", "SN2"])).toEqual(together);
    expect(shown()).toEqual(together);
  });

  it("bills the intake estimate when nothing else is recorded", () => {
    const rows = deliveryChallanChargeRows(rma({ units: [unit("SN1", 300)], statusUpdates: [closedRepaired("SN1", [], 1)] }));
    expect(amountOf(rows, "Total:")).toBe("Rs. 300.00");
  });
});

describe("delivery challan: Total, Received, Balance", () => {
  const owing950 = (payments: any[]) => rma({
    statusUpdates: [...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }), closedRepaired("SN1", [["Fan", 250]])],
    payments,
  });
  const totals = (request: any) =>
    deliveryChallanChargeRows(request).filter((r) => ["Total:", "Received:", "Balance:"].includes(r.label)).map((r) => [r.label, r.amount]);

  it("shows the whole total as the balance when nothing was collected", () => {
    expect(totals(owing950([]))).toEqual([["Total:", "Rs. 950.00"], ["Received:", "Rs. 0.00"], ["Balance:", "Rs. 950.00"]]);
  });

  it("takes a part payment off the balance", () => {
    expect(totals(owing950([{ amount: 400, paymentMode: "cash" }]))).toEqual([
      ["Total:", "Rs. 950.00"], ["Received:", "Rs. 400.00"], ["Balance:", "Rs. 550.00"],
    ]);
  });

  it("adds up every payment recorded on the RMA, also one saved as text", () => {
    expect(totals(owing950([{ amount: 400, paymentMode: "cash" }, { amount: "550", paymentMode: "upi" }]))).toEqual([
      ["Total:", "Rs. 950.00"], ["Received:", "Rs. 950.00"], ["Balance:", "Rs. 0.00"],
    ]);
  });

  it("never prints a balance below zero", () => {
    expect(totals(owing950([{ amount: 1000, paymentMode: "cash" }]))).toEqual([
      ["Total:", "Rs. 950.00"], ["Received:", "Rs. 1000.00"], ["Balance:", "Rs. 0.00"],
    ]);
  });

  it("prints the same three figures as the balance on screen", () => {
    const request = owing950([{ amount: 123.45, paymentMode: "cash" }]);
    const screen = getCollectibleBreakdown(request);
    expect(totals(request)).toEqual([
      ["Total:", `Rs. ${screen.amountDue.toFixed(2)}`],
      ["Received:", `Rs. ${screen.amountCollected.toFixed(2)}`],
      ["Balance:", `Rs. ${screen.balanceDue.toFixed(2)}`],
    ]);
  });

  it("prints Total, Received and Balance in that order, last, with Total and Balance in bold", () => {
    const rows = deliveryChallanChargeRows(owing950([{ amount: 400, paymentMode: "cash" }]));
    expect(rows.map((r) => [r.label, r.bold])).toEqual([
      ["Service Charges:", false],
      ["Courier / Delivery Charges:", false],
      ["Total:", true],
      ["Received:", false],
      ["Balance:", true],
    ]);
  });

  it("shows what was received when nothing is owed any more", () => {
    const request = rma({ statusUpdates: [closedRepaired("SN1", [], 1)], payments: [{ amount: 200, paymentMode: "cash" }] });
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount])).toEqual([
      ["Total:", "Rs. 0.00"], ["Received:", "Rs. 200.00"], ["Balance:", "Rs. 0.00"],
    ]);
  });

  it("says nothing is to be paid when the company bears all the work, and never prints what the company bore", () => {
    const request = rma({
      statusUpdates: [
        row("back_from_service", "SN1", { inboundCourierCharge: 77, serviceChargeOnReturn: 3333, chargeTo: "company" }, 1),
        row("closed", "SN1", { resolution: "repaired", chargeTo: "company" }, 2),
      ],
    });
    const rows = deliveryChallanChargeRows(request);
    expect(rows.map((r) => [r.label, r.amount])).toEqual([
      ["Total:", "Rs. 0.00"], ["Received:", "Rs. 0.00"], ["Balance:", "Rs. 0.00"],
    ]);
    expect(getCollectibleBreakdown(request).companyBorne).toBe(3410);
    expect(JSON.stringify(rows)).not.toMatch(/3333|3410|77/);
  });

  it("leaves what the company bears out of every figure when the customer pays for the rest", () => {
    const request = rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: 90, chargeTo: "customer" }, 0),
        row("back_from_service", "SN1", { inboundCourierCharge: 77, serviceChargeOnReturn: 3333, chargeTo: "company" }, 1),
        row("closed", "SN1", { resolution: "repaired", totalAmount: 250, chargeTo: "customer" }, 2),
      ],
      payments: [{ amount: 100, paymentMode: "cash" }],
    });
    const rows = deliveryChallanChargeRows(request);
    expect(rows.map((r) => [r.label, r.amount])).toEqual([
      ["Service Charges:", "Rs. 250.00"],
      ["Courier / Delivery Charges:", "Rs. 90.00"],
      ["Total:", "Rs. 340.00"],
      ["Received:", "Rs. 100.00"],
      ["Balance:", "Rs. 240.00"],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/3333|3410|77/);
  });
});

describe("delivery challan text for a unit", () => {
  it("describes the trip out, the trip back and the close", () => {
    const updates = [
      ...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }),
      closedRepaired("SN1", [["Fan", 250], ["Labour", 100]]),
    ];
    const text = deliveryChallanUnitText(unitHistoryRows(updates, "SN1"), "Main board replaced");
    // The close carries the app's default payment mode but no amount was collected: no payment line.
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

  it("prints a replacement with its payable charge and the payment collected with it", () => {
    const updates = [
      row("same_day_replacement", "SN1", {
        replacements: [{ oldSerial: "SN1", newSerial: "SN9" }],
        customerPayableCharge: 400,
        chargeNotes: "upgrade",
        amountCollectedNow: 400,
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

describe("delivery challan: payment mode", () => {
  const closeWith = (payment: Record<string, any>) =>
    deliveryChallanUnitText(unitHistoryRows([row("closed", "SN1", { resolution: "repaired", ...payment }, 1)], "SN1"));

  it("is not printed when nothing was collected, whatever mode the close carries", () => {
    for (const nothing of [{}, { amountCollectedNow: 0 }, { amountCollectedNow: "0" }, { amountCollectedNow: "0.00" }, { amountCollectedNow: "" }, { amountCollectedNow: "abc" }]) {
      expect(closeWith({ paymentMode: "cash", ...nothing })).toBe("Resolution: repaired");
    }
  });

  it("is printed when an amount was collected, also when an edit saved the amount back as text", () => {
    expect(closeWith({ paymentMode: "cash", amountCollectedNow: 500 })).toBe("Resolution: repaired\nPayment Mode: cash");
    expect(closeWith({ paymentMode: "bank_transfer", amountCollectedNow: "1,500.50" })).toBe("Resolution: repaired\nPayment Mode: bank_transfer");
  });

  it("keeps a payment reference that was typed", () => {
    expect(closeWith({ paymentMode: "upi", paymentReference: "UTR123" })).toBe("Resolution: repaired\nPayment Ref: UTR123");
    expect(closeWith({ paymentMode: "upi", paymentReference: "UTR123", amountCollectedNow: 10 })).toBe(
      "Resolution: repaired\nPayment Mode: upi\nPayment Ref: UTR123"
    );
  });
});

describe("delivery challan: why a unit was refused", () => {
  /** A unit that went out on a transport challan (the company bears it) and was then refused. */
  const refused = (details: Record<string, any>) =>
    deliveryChallanUnitContent(rma({
      statusUpdates: [
        row("gone_for_service", "SN1", { outboundCourierCharge: 0, chargeTo: "company" }, 0),
        row("rejected_for_service", "SN1", details, 1),
      ],
    }), "SN1");

  it("prints a unit with only older entries as before: the reason, and no note in its place", () => {
    const older = (details: Record<string, any>) =>
      deliveryChallanUnitContent(rma({ statusUpdates: [row("rejected_for_service", "SN1", details, 1)] }), "SN1");
    expect(older({ reason: "Beyond repair", notes: "a note" })).toBe("Reason: Beyond repair");
    expect(older({ notes: "Customer declined the estimate" })).toBe("Status updated without details.");
  });

  it("reads the reason, else the note, else the remark (the app stores the reason as a note)", () => {
    expect(refused({ reason: "Beyond repair" })).toBe("Reason: Beyond repair");
    expect(refused({ notes: "Customer declined the estimate" })).toBe("Reason: Customer declined the estimate");
    expect(refused({ remarks: "No parts available" })).toBe("Reason: No parts available");
    expect(refused({ reason: "Beyond repair", notes: "a note", remarks: "a remark" })).toBe("Reason: Beyond repair");
    expect(refused({ notes: "a note", remarks: "a remark" })).toBe("Reason: a note");
    expect(refused({ reason: "", notes: "  ", remarks: "No parts available" })).toBe("Reason: No parts available");
  });

  it("ignores the text an edit in the app leaves for an empty value", () => {
    expect(refused({ notes: "null", remarks: "No parts available" })).toBe("Reason: No parts available");
    expect(refused({ remarks: "null" })).toBe("Status updated without details.");
  });

  it("does not print a note as a reason on a unit that was not refused", () => {
    const closed = [row("closed", "SN1", { resolution: "repaired", notes: "Tested for two hours", remarks: "ok" }, 1)];
    expect(deliveryChallanUnitText(unitHistoryRows(closed, "SN1"))).toBe("Resolution: repaired");
  });
});

describe("delivery challan: who took the product", () => {
  it("names the person, with the phone when there is one", () => {
    expect(deliveryChallanHandoverText({ handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: "9876543210" }))
      .toBe("Handed over to: Ramesh Kumar, 9876543210");
    expect(deliveryChallanHandoverText({ handoverMode: "person", receivedByName: " Ramesh Kumar ", receivedByPhone: "" }))
      .toBe("Handed over to: Ramesh Kumar");
    expect(deliveryChallanHandoverText({ handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: 9876543210 }))
      .toBe("Handed over to: Ramesh Kumar, 9876543210");
  });

  it("names the courier, with the docket when there is one", () => {
    expect(deliveryChallanHandoverText({ handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "HD-77" }))
      .toBe("Sent by courier: BlueDart, docket HD-77");
    expect(deliveryChallanHandoverText({ handoverMode: "courier", handoverCourierName: "BlueDart" }))
      .toBe("Sent by courier: BlueDart");
    expect(deliveryChallanHandoverText({ handoverMode: "courier", handoverDocketNumber: "HD-77" }))
      .toBe("Sent by courier: docket HD-77");
  });

  it("follows the chosen way, not a value left over from the other one", () => {
    expect(deliveryChallanHandoverText({ handoverMode: "courier", receivedByName: "Ramesh", handoverCourierName: "BlueDart" }))
      .toBe("Sent by courier: BlueDart");
    expect(deliveryChallanHandoverText({ handoverMode: "person", receivedByName: "Ramesh", handoverCourierName: "BlueDart" }))
      .toBe("Handed over to: Ramesh");
    expect(deliveryChallanHandoverText({ handoverMode: "courier", receivedByName: "Ramesh" })).toBe("");
    expect(deliveryChallanHandoverText({ handoverMode: "person", handoverCourierName: "BlueDart" })).toBe("");
  });

  it("works out the way from the names when the choice itself is missing", () => {
    expect(deliveryChallanHandoverText({ receivedByName: "Ramesh" })).toBe("Handed over to: Ramesh");
    expect(deliveryChallanHandoverText({ handoverCourierName: "DTDC", handoverDocketNumber: "7" })).toBe("Sent by courier: DTDC, docket 7");
  });

  it("prints nothing when it was not recorded", () => {
    for (const nothing of [undefined, null, {}, { handoverMode: "person" }, { handoverMode: "courier" }, { handoverMode: "person", receivedByName: "  " }, { receivedByName: "null" }, { receivedByName: { first: "R" } }, { receivedByPhone: "9876543210" }]) {
      expect(deliveryChallanHandoverText(nothing as any)).toBe("");
    }
  });

  it("is printed for a closed unit and for a refused one, before the payment", () => {
    const closed = [row("closed", "SN1", { resolution: "repaired", handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: "9876543210", amountCollectedNow: 100, paymentMode: "cash" }, 1)];
    expect(deliveryChallanUnitText(unitHistoryRows(closed, "SN1"))).toBe(
      "Resolution: repaired\nHanded over to: Ramesh Kumar, 9876543210\nPayment Mode: cash"
    );
    const refused = [row("rejected_for_service", "SN1", { reason: "Beyond repair", handoverMode: "courier", handoverCourierName: "DTDC", handoverDocketNumber: "X1" }, 1)];
    expect(deliveryChallanUnitText(unitHistoryRows(refused, "SN1"))).toBe("Reason: Beyond repair\nSent by courier: DTDC, docket X1");
  });
});

// --- Units whose entries say who pays ------------------------------------------

/** A history row as the current forms and the server store it. */
const entry = (status: string, item: string, details: Record<string, any>, minute: number) =>
  row(status, item, { requestedStatus: status, ...details }, minute);

const sentByCourier = (item: string, charge: number, chargeTo: string, minute: number, docket = "D-1") =>
  entry("gone_for_service", item, {
    serviceCenterSource: "registered", serviceCenterName: "Zoel India", engineerName: "Zoel India",
    dispatchMode: "courier", courierName: "BlueDart", docketNumber: docket, trackingNumber: docket,
    outboundCourierCharge: charge, chargeTo,
  }, minute);

const backByCourier = (item: string, courier: number, lines: Array<[string, number]>, chargeTo: string, minute: number, docket = "R-1") => {
  const total = lines.reduce((sum, [, cost]) => sum + cost, 0);
  return entry("back_from_service", item, {
    receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: docket, docketNumber: docket,
    inboundCourierCharge: courier, courierCharge: courier,
    partsAndServices: lines.map(([name, cost]) => ({ name, cost })),
    serviceChargeOnReturn: total, repairCost: total, chargeTo,
  }, minute);
};

const contentOf = (request: any, serial = "SN1", remarks = "") => deliveryChallanUnitContent(request, serial, remarks);

/** The amounts a unit's text asks the customer for: the lines that are a label and an amount, nothing else. */
const printedCustomerTotal = (text: string) =>
  text.split("\n").reduce((sum, line) => {
    const amount = /^[^:()]+: Rs\. (\d+\.\d{2})$/.exec(line);
    return amount ? sum + Number(amount[1]) : sum;
  }, 0);

describe("delivery challan: a unit the customer pays for", () => {
  const request = rma({
    statusUpdates: [
      sentByCourier("SN1", 80, "customer", 0),
      backByCourier("SN1", 120, [["Fan motor", 450], ["Gas refill", 800]], "customer", 1),
      entry("closed", "SN1", {
        resolution: "repaired", handoverNotes: "Tested OK.", partsAndServices: [], totalAmount: 0, chargeTo: "customer",
        handoverMode: "person", receivedByName: "Ramesh Kumar", receivedByPhone: "9876543210",
        amountCollectedNow: 1450, paymentMode: "upi", paymentReference: "UTR9",
      }, 2),
    ],
    payments: [{ amount: 1450, paymentMode: "upi" }],
  });

  it("prints every amount, the repair work by name with its cost, and who took the product", () => {
    expect(contentOf(request, "SN1", "Main board checked")).toBe([
      "Outbound Docket: D-1",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 80.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: Rs. 120.00",
      "Service center repair: Rs. 1250.00",
      "Work done: Fan motor (Rs. 450.00), Gas refill (Rs. 800.00)",
      "Service Center Remarks: Main board checked",
      "Resolution: repaired",
      "Notes: Tested OK.",
      "Handed over to: Ramesh Kumar, 9876543210",
      "Payment Mode: upi",
      "Payment Ref: UTR9",
    ].join("\n"));
  });

  it("adds up to the unit's bill and to the total at the foot", () => {
    expect(printedCustomerTotal(contentOf(request))).toBe(1450);
    expect(unitBill(request, "SN1").customerTotal).toBe(1450);
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount])).toEqual([
      ["Service Charges:", "Rs. 1250.00"],
      ["Courier / Delivery Charges:", "Rs. 200.00"],
      ["Total:", "Rs. 1450.00"],
      ["Received:", "Rs. 1450.00"],
      ["Balance:", "Rs. 0.00"],
    ]);
  });

  it("prints extra charges typed at close, with the parts and their costs", () => {
    const withExtras = rma({
      statusUpdates: [
        entry("closed", "SN1", {
          resolution: "repaired", partsAndServices: [{ name: "Fan", cost: "250" }, { name: "Labour", cost: 100.5 }], totalAmount: 350.5,
          otherCharges: 40, chargeTo: "customer", handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "HD-77",
        }, 1),
      ],
    });
    expect(contentOf(withExtras)).toBe([
      "Resolution: repaired",
      "Parts and service at close: Rs. 350.50",
      "Parts: Fan (Rs. 250.00), Labour (Rs. 100.50)",
      "Other charges: Rs. 40.00",
      "Sent by courier: BlueDart, docket HD-77",
    ].join("\n"));
    expect(printedCustomerTotal(contentOf(withExtras))).toBe(unitBill(withExtras, "SN1").customerTotal);
  });

  it("prints a replacement charge", () => {
    const replaced = rma({
      statusUpdates: [
        entry("same_day_replacement", "SN1", {
          replacements: [{ oldSerial: "SN1", newSerial: "SN9" }], customerPayableCharge: 400, chargeNotes: "upgrade", chargeTo: "customer",
          handoverMode: "person", receivedByName: "Ramesh",
        }, 1),
      ],
    });
    expect(contentOf(replaced)).toBe([
      "Replacements: SN1 -> SN9",
      "Replacement charge: Rs. 400.00",
      "Charge Notes: upgrade",
      "Handed over to: Ramesh",
    ].join("\n"));
  });

  it("prints an in-house repair with the parts used", () => {
    const inHouse = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", {
          engineerName: "Ravi", partsAndServices: [{ name: "Capacitor", cost: 150 }, { name: "Service", cost: 300 }], repairCharge: 450, chargeTo: "customer",
        }, 0),
        entry("closed", "SN1", { resolution: "repaired", chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh" }, 1),
      ],
    });
    expect(contentOf(inHouse)).toBe([
      "In-house repair: Rs. 450.00",
      "Work done: Capacitor (Rs. 150.00), Service (Rs. 300.00)",
      "Resolution: repaired",
      "Handed over to: Ramesh",
    ].join("\n"));
    expect(printedCustomerTotal(contentOf(inHouse))).toBe(450);
    expect(amountOf(deliveryChallanChargeRows(inHouse), "Total:")).toBe("Rs. 450.00");
  });

  it("lists the work without costs when the lines do not add up to the amount billed", () => {
    const edited = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", { partsAndServices: [{ name: "Capacitor", cost: 150 }, { name: "Service", cost: 300 }], repairCharge: 500, chargeTo: "customer" }, 0),
      ],
    });
    expect(contentOf(edited)).toBe("In-house repair: Rs. 500.00\nWork done: Capacitor, Service");
  });

  it("lists free work by name when the customer is charged nothing for it", () => {
    const free = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", { partsAndServices: [{ name: "Cleaning", cost: 0 }], repairCharge: 0, chargeTo: "customer" }, 0),
      ],
    });
    expect(contentOf(free)).toBe("Work done: Cleaning");
  });
});

describe("delivery challan: a unit the company bears", () => {
  const request = rma({
    units: [{ ...unit("SN1"), inWarranty: true }],
    statusUpdates: [
      entry("gone_for_service", "SN1", {
        serviceCenterSource: "manual", serviceCenterName: "Cool Care", engineerName: "Cool Care",
        dispatchMode: "hand_carry", personName: "Ravi", courierName: "", docketNumber: "", trackingNumber: "",
        outboundCourierCharge: 60, chargeTo: "company",
      }, 0),
      entry("back_from_service", "SN1", {
        receiveMode: "hand_carry", personName: "Ravi", courierName: "", inboundDocketNumber: "", docketNumber: "",
        inboundCourierCharge: 40, courierCharge: 40,
        partsAndServices: [{ name: "Compressor", cost: 3000 }, { name: "Gas refill", cost: 777 }],
        serviceChargeOnReturn: 3777, repairCost: 3777, chargeTo: "company",
      }, 1),
      entry("closed", "SN1", {
        resolution: "repaired", partsAndServices: [{ name: "Remote cell", cost: 55 }], totalAmount: 55, chargeTo: "company",
        handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "HD-77", paymentMode: "cash",
      }, 2),
    ],
  });

  it("prints the work as No charge, with the names and no amount anywhere", () => {
    const text = contentOf(request);
    expect(text).toBe([
      "Hand Carried (Out): Ravi",
      "Courier to service center: No charge",
      "Hand Carried (Return): Ravi",
      "Courier from service center: No charge",
      "Service center repair: No charge",
      "Work done: Compressor, Gas refill",
      "Resolution: repaired",
      "Parts and service at close: No charge",
      "Parts: Remote cell",
      "Sent by courier: BlueDart, docket HD-77",
    ].join("\n"));
    expect(text).not.toMatch(/Rs\.|3000|3777|777|\b55\b|\b60\b|\b40\b/);
  });

  it("asks the customer for nothing", () => {
    expect(printedCustomerTotal(contentOf(request))).toBe(0);
    expect(unitBill(request, "SN1")).toMatchObject({ customerTotal: 0, companyBorne: 3932 });
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount])).toEqual([
      ["Total:", "Rs. 0.00"], ["Received:", "Rs. 0.00"], ["Balance:", "Rs. 0.00"],
    ]);
  });

  it("says No charge for a warranty repair even when no amount and no work were entered", () => {
    const warranty = rma({
      statusUpdates: [
        entry("gone_for_service", "SN1", { dispatchMode: "courier", courierName: "BlueDart", docketNumber: "D-1", outboundCourierCharge: 0, chargeTo: "company" }, 0),
        entry("back_from_service", "SN1", { receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: "R-1", inboundCourierCharge: 0, serviceChargeOnReturn: 0, chargeTo: "company" }, 1),
        entry("closed", "SN1", { resolution: "repaired", totalAmount: 0, chargeTo: "company" }, 2),
      ],
    });
    expect(contentOf(warranty)).toBe([
      "Outbound Docket: D-1",
      "Courier (Out): BlueDart",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Service center repair: No charge",
      "Resolution: repaired",
    ].join("\n"));
    // Nothing owed, nothing received, nothing borne: no charges table, as before.
    expect(deliveryChallanChargeRows(warranty)).toEqual([]);
  });

  it("says No charge for an in-house repair, with or without parts", () => {
    const withParts = rma({
      statusUpdates: [entry("in_house_repair", "SN1", { engineerName: "Ravi", partsAndServices: [{ name: "Fuse", cost: 20 }], repairCharge: 20, chargeTo: "company" }, 0)],
    });
    expect(contentOf(withParts)).toBe("In-house repair: No charge\nWork done: Fuse");
    const without = rma({ statusUpdates: [entry("in_house_repair", "SN1", { engineerName: "Ravi", chargeTo: "company" }, 0)] });
    expect(contentOf(without)).toBe("In-house repair: No charge");
  });

  it("prints a replacement the company bears as No charge", () => {
    const replaced = rma({
      statusUpdates: [
        entry("same_day_replacement", "SN1", { replacements: [{ oldSerial: "SN1", newSerial: "SN9" }], customerPayableCharge: 900, chargeTo: "company" }, 1),
      ],
    });
    expect(contentOf(replaced)).toBe("Replacements: SN1 -> SN9\nReplacement charge: No charge");
  });

  it("splits a unit between the two: the customer pays the courier, the company the repair", () => {
    const split = rma({
      statusUpdates: [
        sentByCourier("SN1", 80, "customer", 0),
        backByCourier("SN1", 120, [["Compressor", 3000]], "company", 1),
        entry("closed", "SN1", { resolution: "repaired", partsAndServices: [{ name: "Remote", cost: 200 }], totalAmount: 200, chargeTo: "customer" }, 2),
      ],
    });
    const text = contentOf(split);
    expect(text).toBe([
      "Outbound Docket: D-1",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 80.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: No charge",
      "Service center repair: No charge",
      "Work done: Compressor",
      "Resolution: repaired",
      "Parts and service at close: Rs. 200.00",
      "Parts: Remote (Rs. 200.00)",
    ].join("\n"));
    expect(printedCustomerTotal(text)).toBe(280);
    expect(unitBill(split, "SN1")).toMatchObject({ customerTotal: 280, companyBorne: 3120 });
    expect(amountOf(deliveryChallanChargeRows(split), "Total:")).toBe("Rs. 280.00");
  });
});

describe("delivery challan: a unit with two trips to the service center", () => {
  const request = rma({
    statusUpdates: [
      sentByCourier("SN1", 50, "customer", 0, "D-1"),
      backByCourier("SN1", 20, [["Board repair", 300]], "customer", 1, "R-1"),
      sentByCourier("SN1", 70, "customer", 2, "D-2"),
      backByCourier("SN1", 30, [["Board replaced", 900]], "company", 3, "R-2"),
      entry("closed", "SN1", { resolution: "repaired", chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh" }, 4),
    ],
  });

  it("prints both trips in the order they happened, each with its own charges", () => {
    expect(contentOf(request, "SN1", "Second visit: board replaced")).toBe([
      "Outbound Docket: D-1",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 50.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: Rs. 20.00",
      "Service center repair: Rs. 300.00",
      "Work done: Board repair (Rs. 300.00)",
      "Outbound Docket: D-2",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 70.00",
      "Return Docket: R-2",
      "Courier (Return): DTDC",
      "Courier from service center: No charge",
      "Service center repair: No charge",
      "Work done: Board replaced",
      "Service Center Remarks: Second visit: board replaced",
      "Resolution: repaired",
      "Handed over to: Ramesh",
    ].join("\n"));
  });

  it("adds up to the unit's bill and to the total", () => {
    expect(printedCustomerTotal(contentOf(request))).toBe(440);
    expect(unitBill(request, "SN1").customerTotal).toBe(440);
    expect(amountOf(deliveryChallanChargeRows(request), "Total:")).toBe("Rs. 440.00");
  });

  it("prints both trips when the app recorded them (no payer named, but both are billed)", () => {
    const trip = (minute: number, docket: string, out: number, back: number, service: number) => [
      entry("gone_for_service", "SN1", { docketNumber: docket, trackingNumber: docket, courierName: "BlueDart", outboundCourierCharge: out }, minute),
      entry("back_from_service", "SN1", { inboundDocketNumber: `R-${docket}`, courierName: "", inboundCourierCharge: back, serviceChargeOnReturn: service }, minute + 1),
    ];
    const fromApp = rma({
      statusUpdates: [...trip(0, "A1", 50, 20, 300), ...trip(2, "A2", 70, 30, 900), row("closed", "SN1", { repairCost: 0, totalAmount: 0, paymentMode: "cash" }, 5)],
    });
    expect(contentOf(fromApp)).toBe([
      "Outbound Docket: A1", "Courier (Out): BlueDart", "Courier to service center: Rs. 50.00",
      "Return Docket: R-A1", "Courier from service center: Rs. 20.00", "Service center repair: Rs. 300.00",
      "Outbound Docket: A2", "Courier (Out): BlueDart", "Courier to service center: Rs. 70.00",
      "Return Docket: R-A2", "Courier from service center: Rs. 30.00", "Service center repair: Rs. 900.00",
    ].join("\n"));
    expect(printedCustomerTotal(contentOf(fromApp))).toBe(1370);
    expect(amountOf(deliveryChallanChargeRows(fromApp), "Total:")).toBe("Rs. 1370.00");
  });

  it("prints two in-house repairs, each with its charge", () => {
    const twice = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", { partsAndServices: [{ name: "Fuse", cost: 20 }], repairCharge: 20, chargeTo: "customer" }, 0),
        entry("in_for_service", "SN1", {}, 1),
        entry("in_house_repair", "SN1", { partsAndServices: [{ name: "Fan", cost: 250 }], repairCharge: 250, chargeTo: "company" }, 2),
      ],
    });
    expect(contentOf(twice)).toBe([
      "In-house repair: Rs. 20.00",
      "Work done: Fuse (Rs. 20.00)",
      "In-house repair: No charge",
      "Work done: Fan",
    ].join("\n"));
  });
});

describe("delivery challan: entries an edit in the app saved back as text", () => {
  it("still reads the amounts, the payer and the flags", () => {
    const request = rma({
      statusUpdates: [
        entry("gone_for_service", "SN1", { dispatchMode: "hand_carry", personName: "Ravi", outboundCourierCharge: "60", chargeTo: "customer" }, 0),
        // The app drops the repair lines of a return and turns every other value into text.
        entry("back_from_service", "SN1", {
          receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: "R-1", inboundCourierCharge: "120", courierCharge: "120",
          serviceChargeOnReturn: "1,250", repairCost: "1250", chargeTo: "customer", informCustomer: "true", waterDamage: "false",
        }, 1),
        entry("closed", "SN1", {
          resolution: "repaired", partsAndServices: [{ name: "Fan", cost: "250" }], totalAmount: "250.00", chargeTo: "company",
          handoverMode: "person", receivedByName: "Ramesh", receivedByPhone: "null", amountCollectedNow: "1430", paymentMode: "cash",
        }, 2),
      ],
    });
    expect(contentOf(request)).toBe([
      "Hand Carried (Out): Ravi",
      "Courier to service center: Rs. 60.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: Rs. 120.00",
      "Service center repair: Rs. 1250.00",
      "Resolution: repaired",
      "Parts and service at close: No charge",
      "Parts: Fan",
      "Handed over to: Ramesh",
      "Payment Mode: cash",
    ].join("\n"));
    expect(printedCustomerTotal(contentOf(request))).toBe(unitBill(request, "SN1").customerTotal);
  });

  it("prints no line for an empty value the app saved back as \"null\"", () => {
    const request = rma({
      statusUpdates: [
        entry("gone_for_service", "SN1", { dispatchMode: "courier", courierName: "null", docketNumber: "null", trackingNumber: "T-5", personName: "null", outboundCourierCharge: "null", chargeTo: "customer" }, 0),
        entry("back_from_service", "SN1", { courierName: "null", personName: "Ravi", inboundDocketNumber: "null", docketNumber: "null", serviceChargeOnReturn: "null", chargeTo: "customer" }, 1),
        entry("same_day_replacement", "SN1", {
          resolution: "null", handoverNotes: "null", chargeNotes: "null", reason: "null", paymentMode: "null", paymentReference: "null", amountCollectedNow: "100",
          replacements: [{ oldSerial: null, newSerial: "SN9" }, null, { oldSerial: "SN1" }], chargeTo: "customer", handoverMode: "null", receivedByName: "Ramesh", receivedByPhone: "null",
        }, 2),
      ],
    });
    expect(contentOf(request)).toBe("Outbound Docket: T-5\nHand Carried (Return): Ravi\nReplacements: SN9\nHanded over to: Ramesh");
  });

  it("does not choke on repair lines turned into text, and never prints NaN", () => {
    const request = rma({
      statusUpdates: [
        entry("back_from_service", "SN1", { partsAndServices: "[{name: Fan, cost: 200}]", serviceChargeOnReturn: "200", chargeTo: "customer" }, 0),
        entry("closed", "SN1", { partsAndServices: "[object Object]", replacements: "[object Object]", totalAmount: "abc", customerPayableCharge: "n/a", chargeTo: "customer" }, 1),
      ],
    });
    const text = contentOf(request);
    expect(text).toBe("Service center repair: Rs. 200.00");
    expect(text).not.toContain("NaN");
  });

  it("skips empty repair lines and names a line that has only a cost", () => {
    const request = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", {
          partsAndServices: [{ name: "", cost: "" }, { name: "Fan", cost: "250" }, { cost: 50 }, null, "junk"], repairCharge: 300, chargeTo: "customer",
        }, 0),
      ],
    });
    expect(contentOf(request)).toBe("In-house repair: Rs. 300.00\nWork done: Fan (Rs. 250.00), Item (Rs. 50.00)");
  });

  it("treats a payer that is not exactly customer or company as no payer at all", () => {
    for (const chargeTo of ["Company", "null", "", true, 1]) {
      const updates = [row("back_from_service", "SN1", { inboundDocketNumber: "R1", serviceChargeOnReturn: 500, chargeTo }, 0)];
      // Billed to the customer and printed the way it always was.
      expect(contentOf(rma({ statusUpdates: updates }))).toBe("Return Docket: R1\nService Charge (Return): Rs. 500.00");
    }
  });
});

describe("delivery challan: charges posted after a unit was closed or replaced", () => {
  it("prints what a transport challan posted for a replaced unit", () => {
    const request = rma({
      statusUpdates: [
        entry("same_day_replacement", "SN1", { replacements: [{ oldSerial: "SN1", newSerial: "SN9" }], customerPayableCharge: 0, chargeTo: "company" }, 0),
        row("informationUpdated", "SN1", { note: "Sent on challan TC-1", outboundCourierCharge: 90, chargeTo: "company", chargeSource: "transport_challan_dispatch" }, 1),
        row("informationUpdated", "SN1", { note: "Received on challan TC-1", inboundCourierCharge: 60, courierCharge: 60, serviceChargeOnReturn: 350, repairCost: 350, chargeTo: "company", chargeSource: "transport_challan_receive" }, 2),
      ],
    });
    expect(contentOf(request)).toBe([
      "Courier to service center: No charge",
      "Courier from service center: No charge",
      "Service center repair: No charge",
      "Replacements: SN1 -> SN9",
    ].join("\n"));
    expect(amountOf(deliveryChallanChargeRows(request), "Total:")).toBe("Rs. 0.00");
  });

  it("prints them with their amounts when the customer pays", () => {
    const request = rma({
      statusUpdates: [
        entry("closed", "SN1", { resolution: "repaired", chargeTo: "customer" }, 0),
        row("informationUpdated", "SN1", { note: "Received on challan TC-1", inboundCourierCharge: 60, serviceChargeOnReturn: 350, chargeTo: "customer" }, 1),
      ],
    });
    const text = contentOf(request);
    expect(text).toBe("Courier from service center: Rs. 60.00\nService center repair: Rs. 350.00\nResolution: repaired");
    expect(printedCustomerTotal(text)).toBe(unitBill(request, "SN1").customerTotal);
  });
});

describe("delivery challan: what is left out", () => {
  it("does not print an entry that was undone", () => {
    const request = rma({
      statusUpdates: [
        sentByCourier("SN1", 80, "customer", 0),
        { ...backByCourier("SN1", 120, [["Fan motor", 450]], "customer", 1), details: { ...backByCourier("SN1", 120, [["Fan motor", 450]], "customer", 1).details, reversed: "true", voided: true } },
        row("informationUpdated", "SN1", { note: "Undone: SN1 was Back from Service and is Gone for Service again." }, 2),
      ],
    });
    expect(contentOf(request)).toBe("Outbound Docket: D-1\nCourier (Out): BlueDart\nCourier to service center: Rs. 80.00");
  });

  it("prints nothing of a close that was undone when the unit has no other entry", () => {
    const closed = entry("closed", "SN1", { resolution: "repaired", partsAndServices: [{ name: "Board", cost: 900 }], totalAmount: 900, chargeTo: "company", reversed: true, voided: true }, 1);
    expect(contentOf(rma({ statusUpdates: [closed] }))).toBe("Status updated without details.");
  });

  it("does not print an undone close as the close", () => {
    const closed = entry("closed", "SN1", { resolution: "repaired", totalAmount: 500, chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh" }, 1);
    const request = rma({
      statusUpdates: [
        entry("in_house_repair", "SN1", { partsAndServices: [{ name: "Fan", cost: 250 }], repairCharge: 250, chargeTo: "customer" }, 0),
        { ...closed, details: { ...closed.details, reversed: true, voided: true } },
      ],
    });
    expect(contentOf(request)).toBe("In-house repair: Rs. 250.00\nWork done: Fan (Rs. 250.00)");
  });

  it("does not print the service center, the engineer or the reason for who pays", () => {
    const request = rma({
      statusUpdates: [
        entry("gone_for_service", "SN1", { serviceCenterName: "Zoel India", serviceCenterPhone: "9598640640", serviceCenterAddress: "Shivpur", engineerName: "Zoel India", dispatchMode: "courier", courierName: "BlueDart", outboundCourierCharge: 10, chargeTo: "company", chargeToReason: "Goodwill" }, 0),
        entry("in_house_repair", "SN1", { engineerName: "Ravi", notes: "Dry solder", repairCharge: 0, chargeTo: "company", chargeToReason: "Goodwill" }, 1),
      ],
    });
    expect(contentOf(request)).toBe("Courier (Out): BlueDart\nCourier to service center: No charge\nIn-house repair: No charge");
  });

  it("does not take a carrier's name from the other way of carrying", () => {
    const request = rma({
      statusUpdates: [
        entry("gone_for_service", "SN1", { dispatchMode: "hand_carry", personName: "Ravi", courierName: "BlueDart", docketNumber: "D-9", outboundCourierCharge: 0, chargeTo: "customer" }, 0),
        entry("back_from_service", "SN1", { receiveMode: "courier", personName: "Ravi", courierName: "DTDC", inboundDocketNumber: "R-9", chargeTo: "customer" }, 1),
      ],
    });
    expect(contentOf(request)).toBe("Hand Carried (Out): Ravi\nReturn Docket: R-9\nCourier (Return): DTDC");
  });

  it("says so when there is nothing to print", () => {
    expect(contentOf(rma({ statusUpdates: [] }))).toBe("Details not available.");
    expect(contentOf(rma({ statusUpdates: [entry("closed", "SN1", { chargeTo: "customer" }, 1)] }))).toBe("Status updated without details.");
    expect(contentOf({})).toBe("Details not available.");
    expect(contentOf(null)).toBe("Details not available.");
  });
});

describe("delivery challan: an RMA with older entries", () => {
  /** Histories without any who-pays entry, with the unit text they have always printed. */
  const older: Array<[string, any[], string, string]> = [
    ["sent, returned and closed", [
      ...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }),
      closedRepaired("SN1", [["Fan", 250], ["Labour", 100]]),
    ], "Main board replaced", [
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
    ].join("\n")],
    ["replaced on the same day", [
      row("same_day_replacement", "SN1", { replacements: [{ oldSerial: "SN1", newSerial: "SN9" }], customerPayableCharge: 400, chargeNotes: "upgrade", paymentReference: "UTR123" }, 1),
    ], "", "Replacements: SN1 -> SN9\nPayable Charge: Rs. 400.00\nCharge Notes: upgrade\nPayment Ref: UTR123"],
    ["a receive that was reversed, then refused", [
      row("gone_for_service", "SN1", { docketNumber: "D1" }, 0),
      row("back_from_service", "SN1", { inboundDocketNumber: "R1", serviceChargeOnReturn: 500, reversed: true }, 1),
      row("rejected_for_service", "SN1", { reason: "Beyond repair" }, 2),
    ], "", "Outbound Docket: D1\nReason: Beyond repair"],
    ["older field names", [
      row("gone_for_service", "SN1", { trackingNumber: "T1" }, 0),
      row("back_from_service", "SN1", { docketNumber: "R1", courierCharge: 25, repairCost: 500 }, 1),
    ], "", "Outbound Docket: T1\nReturn Docket: R1\nReturn Courier Charge: Rs. 25.00\nService Charge (Return): Rs. 500.00"],
    ["a status recorded twice", [
      row("gone_for_service", "SN1", { docketNumber: "D1", outboundCourierCharge: 100 }, 0),
      row("gone_for_service", "SN1", { docketNumber: "D2", outboundCourierCharge: 100 }, 1),
      row("back_from_service", "SN1", { inboundDocketNumber: "R1", inboundCourierCharge: 50, serviceChargeOnReturn: 600 }, 2),
      row("back_from_service", "SN1", { inboundDocketNumber: "R2", inboundCourierCharge: 50, serviceChargeOnReturn: 600 }, 3),
      closedRepaired("SN1", [], 4),
    ], "", [
      "Outbound Docket: D2",
      "Return Docket: R2",
      "Return Courier Charge: Rs. 50.00",
      "Service Charge (Return): Rs. 600.00",
      "Resolution: repaired",
      "Notes: Handed over to customer.",
    ].join("\n")],
    ["sent and received on a transport challan by hand", [
      row("gone_for_service", "SN1", { challanNumber: "TC-1", serviceCenterSource: "registered", serviceCenterName: "Zoel India", dispatchMode: "hand_carry", courierName: "", docketNumber: "", trackingNumber: "", personName: "Ravi", outboundCourierCharge: 40, chargeSource: "transport_challan_dispatch" }, 0),
      row("back_from_service", "SN1", { challanNumber: "TC-1", repairCost: 300, serviceCenterAction: "repaired", receiveMode: "hand_carry", courierName: "", inboundDocketNumber: "", docketNumber: "", personName: "Ravi", inboundCourierCharge: 0, courierCharge: 0, serviceChargeOnReturn: 300, chargeSource: "transport_challan_receive" }, 1),
      row("closed", "SN1", { repairCost: 0, totalAmount: 0, paymentMode: "cash" }, 2),
    ], "Fuse changed", "Service Charge (Return): Rs. 300.00\nService Center Remarks: Fuse changed"],
    ["repaired in house from the app", [
      row("in_house_repair", "SN1", { serviceCenterSource: "manual", serviceCenterName: "Ravi", engineerName: "Ravi", docketNumber: "", trackingNumber: "", courierName: "" }, 0),
      row("closed", "SN1", { repairCost: 500, totalAmount: 500, paymentMode: "cash" }, 1),
    ], "", "Status updated without details."],
    ["closed with an estimate taken at intake", [closedRepaired("SN1", [], 1)], "", "Resolution: repaired\nNotes: Handed over to customer."],
    ["nothing recorded", [], "", "Details not available."],
  ];

  it.each(older)("prints the unit exactly as it always did: %s", (_name, statusUpdates, remarks, expected) => {
    const request = rma({ units: [unit("SN1", 300)], statusUpdates });
    expect(contentOf(request, "SN1", remarks)).toBe(expected);
    expect(contentOf(request, "SN1", remarks)).toBe(deliveryChallanUnitText(unitHistoryRows(statusUpdates, "SN1"), remarks));
  });

  it("prints an older unit the old way beside a unit whose entries say who pays", () => {
    const request = rma({
      units: [unit("OLD1"), unit("NEW1")],
      statusUpdates: [
        ...sentAndReturned("OLD1", { outbound: 80, inbound: 120, service: 500 }),
        closedRepaired("OLD1", [["Fan", 250]], 5),
        sentByCourier("NEW1", 80, "customer", 6),
        backByCourier("NEW1", 120, [["Fan motor", 500]], "company", 7),
        entry("closed", "NEW1", { resolution: "repaired", chargeTo: "customer", handoverMode: "person", receivedByName: "Ramesh" }, 8),
      ],
    });
    expect(contentOf(request, "OLD1")).toBe([
      "Outbound Docket: OUT-OLD1",
      "Courier (Out): BlueDart",
      "Return Docket: IN-OLD1",
      "Courier (Return): DTDC",
      "Return Courier Charge: Rs. 120.00",
      "Service Charge (Return): Rs. 500.00",
      "Resolution: repaired",
      "Notes: Handed over to customer.",
      "Parts: Fan (Rs. 250)",
    ].join("\n"));
    expect(contentOf(request, "NEW1")).toBe([
      "Outbound Docket: D-1",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 80.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: No charge",
      "Service center repair: No charge",
      "Work done: Fan motor",
      "Resolution: repaired",
      "Handed over to: Ramesh",
    ].join("\n"));
    // OLD1: 80 + 120 + 500 + 250. NEW1: 80. The repair of NEW1 is the company's.
    expect(deliveryChallanChargeRows(request).map((r) => [r.label, r.amount])).toEqual([
      ["Service Charges:", "Rs. 750.00"],
      ["Courier / Delivery Charges:", "Rs. 280.00"],
      ["Total:", "Rs. 1030.00"],
      ["Received:", "Rs. 0.00"],
      ["Balance:", "Rs. 1030.00"],
    ]);
  });

  it("prints a unit from its bill once any of its entries says who pays, older entries included", () => {
    const request = rma({
      units: [unit("SN1", 300)],
      statusUpdates: [
        // Sent from the app (no payer), received on the web, closed from the app with an amount and no lines.
        row("gone_for_service", "SN1", { docketNumber: "D1", trackingNumber: "D1", courierName: "BlueDart", outboundCourierCharge: 80 }, 0),
        backByCourier("SN1", 120, [["Fan motor", 500]], "customer", 1),
        row("closed", "SN1", { repairCost: 150, totalAmount: 150, paymentMode: "cash" }, 2),
      ],
    });
    const text = contentOf(request);
    expect(text).toBe([
      "Outbound Docket: D1",
      "Courier (Out): BlueDart",
      "Courier to service center: Rs. 80.00",
      "Return Docket: R-1",
      "Courier (Return): DTDC",
      "Courier from service center: Rs. 120.00",
      "Service center repair: Rs. 500.00",
      "Work done: Fan motor (Rs. 500.00)",
      "Parts and service at close: Rs. 150.00",
    ].join("\n"));
    expect(printedCustomerTotal(text)).toBe(850);
    expect(amountOf(deliveryChallanChargeRows(request), "Total:")).toBe("Rs. 850.00");
  });

  it("prints the estimate of a unit replaced or closed with the current form and nothing typed", () => {
    const handedOver = { requestedStatus: "same_day_replacement", customerPayableCharge: 0, replacements: [{ oldSerial: "SN1", newSerial: "SN9" }], handoverMode: "person", receivedByName: "Meera" };
    const request = rma({ units: [unit("SN1", 350)], statusUpdates: [row("same_day_replacement", "SN1", handedOver, 1)] });
    const text = contentOf(request);
    expect(text).toBe("Estimate at intake: Rs. 350.00\nReplacements: SN1 -> SN9\nHanded over to: Meera");
    expect(printedCustomerTotal(text)).toBe(350);
    expect(amountOf(deliveryChallanChargeRows(request), "Total:")).toBe("Rs. 350.00");

    // The same close saved before this form, or from the app, prints as it always did.
    const older = rma({ units: [unit("SN1", 350)], statusUpdates: [row("same_day_replacement", "SN1", { ...handedOver, handoverMode: undefined, receivedByName: undefined }, 1)] });
    expect(contentOf(older)).toBe("Replacements: SN1 -> SN9");
    // Closed in the app, beside another unit whose charge names a payer: the total has both, so both are printed.
    const beside = rma({ units: [unit("SN1", 350), unit("SN2", 0)], statusUpdates: [...older.statusUpdates, row("in_house_repair", "SN2", { repairCharge: 100, chargeTo: "customer" }, 2)] });
    expect(contentOf(beside)).toBe("Estimate at intake: Rs. 350.00\nReplacements: SN1 -> SN9");
    // No estimate taken at intake: nothing to print.
    expect(contentOf(rma({ units: [unit("SN1", 0)], statusUpdates: [row("same_day_replacement", "SN1", handedOver, 1)] }))).toBe("Replacements: SN1 -> SN9\nHanded over to: Meera");
  });

  it("prints the estimate taken at intake while it is what the unit is billed", () => {
    const request = rma({
      units: [unit("SN1", 300)],
      statusUpdates: [
        sentByCourier("SN1", 80, "customer", 0),
        row("closed", "SN1", { repairCost: 0, totalAmount: 0, paymentMode: "cash" }, 1),
      ],
    });
    const text = contentOf(request);
    expect(text).toBe("Estimate at intake: Rs. 300.00\nOutbound Docket: D-1\nCourier (Out): BlueDart\nCourier to service center: Rs. 80.00");
    expect(printedCustomerTotal(text)).toBe(unitBill(request, "SN1").customerTotal);
    expect(amountOf(deliveryChallanChargeRows(request), "Total:")).toBe("Rs. 380.00");
  });
});
