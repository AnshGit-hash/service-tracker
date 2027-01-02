import { describe, expect, it } from "vitest";
import { collectibleSummaryPairs, historyDetailText } from "@/lib/export-service-requests";
import { formatDetailValue, formatRepairLines } from "@/lib/utils/history-display";
import { getCollectibleBreakdown } from "@/lib/utils/service-charges";
import { closedRepaired, rma, row, sentAndReturned } from "./charge-fixtures";

describe("Excel export of one RMA", () => {
  it("lists the same five amounts as before when the customer pays for everything", () => {
    const old = rma({
      statusUpdates: [...sentAndReturned("SN1", { outbound: 80, inbound: 120, service: 500 }), closedRepaired("SN1", [["Fan", 250]])],
      payments: [{ amount: 400, paymentMode: "cash" }],
    });
    expect(collectibleSummaryPairs(getCollectibleBreakdown(old))).toEqual([
      ["Service Charge (₹)", 750], ["Courier Charge (₹)", 200], ["Amount Due (₹)", 950], ["Amount Collected (₹)", 400], ["Balance Due (₹)", 550],
    ]);
  });

  it("adds what the company bore, outside the customer's amounts", () => {
    const warranty = rma({ statusUpdates: [row("back_from_service", "SN1", { inboundCourierCharge: 60, serviceChargeOnReturn: 900, chargeTo: "company" }, 1)] });
    expect(collectibleSummaryPairs(getCollectibleBreakdown(warranty))).toEqual([
      ["Service Charge (₹)", 0], ["Courier Charge (₹)", 0], ["Amount Due (₹)", 0], ["Amount Collected (₹)", 0], ["Balance Due (₹)", 0],
      ["Borne by Company (₹)", 960],
    ]);
  });

  it("describes a history row, and says when the company bears it", () => {
    expect(historyDetailText({ item: "SN1", courierName: "DTDC", docketNumber: "R1", repairCost: 500 })).toBe("Item: SN1 | Courier: DTDC | Docket: R1 | Repair Cost: ₹500");
    expect(historyDetailText({ item: "SN1", repairCharge: 450, partsAndServices: [{ name: "Fan motor", cost: "450" }], chargeTo: "company" }))
      .toBe("Item: SN1 | In-house Repair: ₹450 | Parts / Work: Fan motor Rs. 450 | Borne by company (no charge)");
    expect(historyDetailText(undefined)).toBe("—");
  });
});

describe("repair lines in the history list", () => {
  it("read as a name and an amount", () => {
    const lines = [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: "800.5" }, { name: "", cost: "" }];
    expect(formatRepairLines(lines)).toBe("Fan motor Rs. 450, Gas refill Rs. 800.50");
    expect(formatDetailValue(lines)).toBe("Fan motor Rs. 450, Gas refill Rs. 800.50");
    expect(formatRepairLines("[object Object]")).toBe("");
    expect(formatDetailValue([{ oldSerial: "A", newSerial: "B" }])).toBe("oldSerial: A; newSerial: B");
  });
});
