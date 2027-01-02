import { describe, expect, it } from "vitest";
import * as statusDetails from "@/lib/utils/status-details";
import {
  DAMAGE_NOTICE,
  HIDDEN_DETAIL_KEYS,
  damageLabel,
  defaultChargeTo,
  detailKeyLabel,
  detailValueLabel,
  hiddenDetailKeysFor,
  readChargeTo,
  readRepairLines,
  repairLinesTotal,
} from "@/lib/utils/status-details";

describe("who pays", () => {
  it("reads a payer only when it is exactly one of the two words", () => {
    expect(readChargeTo("customer")).toBe("customer");
    expect(readChargeTo("company")).toBe("company");
    for (const value of ["Company", "COMPANY", " company", "company ", "", "null", "true", "firm", null, undefined, true, 1, {}, ["company"]]) {
      expect(readChargeTo(value)).toBeUndefined();
    }
  });

  it("is the company for a unit in warranty with no damage marked", () => {
    expect(defaultChargeTo({ inWarranty: true })).toBe("company");
    expect(defaultChargeTo({ inWarranty: true, waterDamage: false, physicalDamage: false })).toBe("company");
    expect(defaultChargeTo({ inWarranty: "true", waterDamage: "false", physicalDamage: "false" })).toBe("company");
  });

  it("is the customer out of warranty, or when damage is marked", () => {
    expect(defaultChargeTo({ inWarranty: false })).toBe("customer");
    expect(defaultChargeTo({})).toBe("customer");
    expect(defaultChargeTo(null)).toBe("customer");
    expect(defaultChargeTo(undefined)).toBe("customer");
    expect(defaultChargeTo({ inWarranty: "false" })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: true, waterDamage: true })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: true, physicalDamage: true })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: true, waterDamage: "true" })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: true, physicalDamage: " TRUE " })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: false, waterDamage: true, physicalDamage: true })).toBe("customer");
  });

  it("does not take a loose value for a warranty tick", () => {
    // "false" is a non-empty string: reading it by truthiness would make the company pay.
    expect(defaultChargeTo({ inWarranty: "false" })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: "yes" })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: 1 })).toBe("customer");
    expect(defaultChargeTo({ inWarranty: true, waterDamage: "false", physicalDamage: "no" })).toBe("company");
  });
});

describe("repair lines", () => {
  it("reads the rows with a name and a cost, cost as a number", () => {
    expect(readRepairLines([{ name: "Fan motor", cost: 450 }, { name: " Gas refill ", cost: "800" }])).toEqual([
      { name: "Fan motor", cost: 450 },
      { name: "Gas refill", cost: 800 },
    ]);
    expect(readRepairLines([{ name: "Board", cost: "1,200.50" }, { name: "Labour", cost: "150.00" }])).toEqual([
      { name: "Board", cost: 1200.5 },
      { name: "Labour", cost: 150 },
    ]);
  });

  it("keeps a free line and a cost with no name, and drops empty rows and extra fields", () => {
    expect(
      readRepairLines([
        { name: "Cleaning", cost: 0 },
        { name: "Inspection" },
        { name: "", cost: 300 },
        { name: "", cost: "" },
        { name: "  ", cost: 0 },
        {},
        { name: "Fan", cost: 200, payer: "company", note: "x" },
      ])
    ).toEqual([
      { name: "Cleaning", cost: 0 },
      { name: "Inspection", cost: 0 },
      { name: "", cost: 300 },
      { name: "Fan", cost: 200 },
    ]);
  });

  it("never gives a negative or unreadable cost", () => {
    expect(readRepairLines([{ name: "Discount", cost: -50 }, { name: "Note", cost: "ask customer" }, { name: "Odd", cost: Number.NaN }])).toEqual([
      { name: "Discount", cost: 0 },
      { name: "Note", cost: 0 },
      { name: "Odd", cost: 0 },
    ]);
    expect(readRepairLines([{ name: "Third of a rupee", cost: 0.333333 }])).toEqual([{ name: "Third of a rupee", cost: 0.33 }]);
  });

  it("gives nothing for anything that is not a list of rows", () => {
    // The last one is what the mobile app turns a list into when it saves it as text.
    for (const value of [undefined, null, "", "Fan", 5, true, {}, { name: "Fan", cost: 1 }, "[{name: Fan, cost: 200}]"]) {
      expect(readRepairLines(value)).toEqual([]);
    }
    expect(readRepairLines([null, "Fan", 5, ["Fan", 200], undefined])).toEqual([]);
  });

  it("adds the costs to the paisa", () => {
    expect(repairLinesTotal([])).toBe(0);
    expect(repairLinesTotal([{ cost: 450 }, { cost: "800" }])).toBe(1250);
    expect(repairLinesTotal([{ cost: 0.1 }, { cost: 0.2 }])).toBe(0.3);
    expect(repairLinesTotal([{ cost: 33.33 }, { cost: 33.33 }, { cost: 33.34 }])).toBe(100);
    expect(repairLinesTotal([{ cost: "1,200.50" }, { cost: "" }, { cost: null }, { cost: "abc" }, { cost: -20 }])).toBe(1200.5);
    expect(repairLinesTotal(readRepairLines([{ name: "A", cost: "10.10" }, { name: "B", cost: 20.2 }]))).toBe(30.3);
    expect(repairLinesTotal(undefined as any)).toBe(0);
  });
});

describe("damage marks", () => {
  it("names the damage in plain words", () => {
    expect(damageLabel({ waterDamage: true })).toBe("Water damage");
    expect(damageLabel({ physicalDamage: true })).toBe("Physical damage");
    expect(damageLabel({ waterDamage: true, physicalDamage: true })).toBe("Water and physical damage");
    expect(damageLabel({ waterDamage: "true", physicalDamage: "false" })).toBe("Water damage");
  });

  it("says nothing for a unit that is not marked", () => {
    expect(damageLabel({})).toBe("");
    expect(damageLabel({ waterDamage: false, physicalDamage: false })).toBe("");
    expect(damageLabel({ waterDamage: "false", physicalDamage: "false" })).toBe("");
    expect(damageLabel(null)).toBe("");
    expect(damageLabel(undefined)).toBe("");
  });

  it("has the sentence the RMA slip prints", () => {
    expect(DAMAGE_NOTICE).toBe(
      "Units marked with water or physical damage may not be covered free of charge under warranty. Repair charges may apply. The final amount can be confirmed only after the repair is complete."
    );
  });
});

describe("words for the history list", () => {
  it("labels the details the forms store, in plain words", () => {
    expect(detailKeyLabel("chargeTo")).toBe("Who pays");
    expect(detailKeyLabel("outboundCourierCharge")).toBe("Courier / carrying charge");
    expect(detailKeyLabel("repairCharge")).toBe("Repair charge");
    expect(detailKeyLabel("partsAndServices")).toBe("Parts and service");
    expect(detailKeyLabel("personName")).toBe("Carried by");
    expect(detailKeyLabel("receivedByName")).toBe("Taken by");
    const keys = [
      "chargeTo", "chargeToReason", "serviceCenterName", "serviceCenterPhone", "serviceCenterAddress", "engineerName",
      "dispatchMode", "receiveMode", "courierName", "personName", "docketNumber", "inboundDocketNumber",
      "outboundCourierCharge", "inboundCourierCharge", "partsAndServices", "repairCharge", "serviceChargeOnReturn",
      "billDetails", "finalEstimate", "informCustomer", "waterDamage", "physicalDamage", "notes", "resolution",
      "handoverNotes", "customerPayableCharge", "chargeNotes", "totalAmount", "otherCharges", "amountCollectedNow",
      "paymentMode", "paymentReference", "handoverMode", "receivedByName", "receivedByPhone", "handoverCourierName",
      "handoverDocketNumber", "reason",
    ];
    for (const key of keys) {
      const label = detailKeyLabel(key);
      expect(label, key).toBeTruthy();
      // Words, not the stored name.
      expect(label, key).not.toBe(key);
      expect(label, key).toMatch(/^[A-Z][A-Za-z /()]*$/);
    }
  });

  it("leaves a key it does not know to the caller", () => {
    expect(detailKeyLabel("warrantyCardNo")).toBeUndefined();
    expect(detailKeyLabel("")).toBeUndefined();
    // Names every object has must not be taken for labels.
    expect(detailKeyLabel("constructor")).toBeUndefined();
    expect(detailKeyLabel("toString")).toBeUndefined();
    expect(detailKeyLabel("__proto__")).toBeUndefined();
  });

  it("hides the internal marks and the old second copies, and nothing staff typed", () => {
    for (const key of ["item", "from", "to", "requestedStatus", "serviceCenterSource", "serviceCenterId", "replacementStockId", "carriedFromUpdateId", "undoOfUpdateId", "reversedByUserId", "chargeSource", "approvalOtp"]) {
      expect(HIDDEN_DETAIL_KEYS, key).toContain(key);
    }
    for (const key of ["trackingNumber", "courierCharge", "repairCost"]) {
      expect(HIDDEN_DETAIL_KEYS, key).toContain(key);
    }
    for (const key of [
      "chargeTo", "chargeToReason", "engineerName", "address", "notes", "remarks", "docketNumber", "personName", "partsAndServices",
      "repairCharge", "serviceChargeOnReturn", "inboundCourierCharge", "outboundCourierCharge", "totalAmount", "reason",
      "waterDamage", "physicalDamage", "informCustomer", "reversed", "reversalReason", "challanNumber",
    ]) {
      expect(HIDDEN_DETAIL_KEYS, key).not.toContain(key);
    }
    expect(new Set(HIDDEN_DETAIL_KEYS).size).toBe(HIDDEN_DETAIL_KEYS.length);
  });

  it("hides a second copy on a row only while the row has the first one", () => {
    const appBackRow = { inboundDocketNumber: "R1", docketNumber: "R1", inboundCourierCharge: 120, courierCharge: 120, serviceChargeOnReturn: 500, repairCost: 500, notes: "ok", remarks: "ok" };
    const hidden = hiddenDetailKeysFor(appBackRow);
    for (const key of ["courierCharge", "repairCost", "docketNumber", "remarks"]) expect(hidden, key).toContain(key);
    for (const key of ["inboundDocketNumber", "inboundCourierCharge", "serviceChargeOnReturn", "notes"]) expect(hidden, key).not.toContain(key);

    // An old row that holds the amount under the old name alone: it is what is billed, so it shows.
    const older = hiddenDetailKeysFor({ courierCharge: 25, repairCost: 500, trackingNumber: "T1", remarks: "only here" });
    for (const key of ["courierCharge", "repairCost", "trackingNumber", "remarks"]) expect(older, key).not.toContain(key);
  });

  it("hides the service center written again as the engineer, but not a real engineer", () => {
    const gone = { serviceCenterName: "Cool Care", engineerName: "Cool Care", serviceCenterAddress: "12 MG Road", address: "12 MG Road", docketNumber: "D1", trackingNumber: "D1" };
    const hidden = hiddenDetailKeysFor(gone);
    for (const key of ["engineerName", "address", "trackingNumber"]) expect(hidden, key).toContain(key);
    expect(hidden).not.toContain("docketNumber");
    expect(hidden).not.toContain("serviceCenterName");

    const inHouse = hiddenDetailKeysFor({ engineerName: "Ravi", repairCharge: 450 });
    expect(inHouse).not.toContain("engineerName");
    const differs = hiddenDetailKeysFor({ serviceCenterName: "Cool Care", engineerName: "Ravi", address: "Shop 4", serviceCenterAddress: "12 MG Road" });
    expect(differs).not.toContain("engineerName");
    expect(differs).not.toContain("address");
  });

  it("hides the repair cost copy on a close from the mobile app, where it is never billed", () => {
    expect(hiddenDetailKeysFor({ repairCost: 500, totalAmount: 500 })).toContain("repairCost");
    expect(hiddenDetailKeysFor({ repairCost: 500, customerPayableCharge: 500 })).toContain("repairCost");
  });

  it("always hides the internal marks, whatever the row holds", () => {
    for (const details of [undefined, null, {}, { item: "SN1" }] as any[]) {
      const hidden = hiddenDetailKeysFor(details);
      for (const key of ["item", "from", "to", "requestedStatus", "serviceCenterId", "carriedFromUpdateId"]) expect(hidden, key).toContain(key);
      expect(hidden).not.toContain("courierCharge");
    }
  });

  it("puts who pays, how it travelled and ticks into words", () => {
    expect(detailValueLabel("chargeTo", "customer")).toBe("Customer");
    expect(detailValueLabel("chargeTo", "company")).toBe("Company (no charge)");
    expect(detailValueLabel("dispatchMode", "courier")).toBe("Courier");
    expect(detailValueLabel("dispatchMode", "hand_carry")).toBe("Hand carry");
    expect(detailValueLabel("receiveMode", "hand_carry")).toBe("Hand carry");
    expect(detailValueLabel("receiveMode", "courier")).toBe("Courier");
    expect(detailValueLabel("handoverMode", "person")).toBe("Person");
    expect(detailValueLabel("handoverMode", "courier")).toBe("Courier");
    for (const key of ["informCustomer", "waterDamage", "physicalDamage"]) {
      expect(detailValueLabel(key, true)).toBe("Yes");
      expect(detailValueLabel(key, false)).toBe("No");
      // The mobile app saves a tick back as text.
      expect(detailValueLabel(key, "true")).toBe("Yes");
      expect(detailValueLabel(key, "false")).toBe("No");
    }
  });

  it("leaves other keys, and values it does not know, to the caller", () => {
    expect(detailValueLabel("notes", "true")).toBeUndefined();
    expect(detailValueLabel("courierName", "courier")).toBeUndefined();
    expect(detailValueLabel("outboundCourierCharge", 120)).toBeUndefined();
    expect(detailValueLabel("chargeTo", "Company")).toBeUndefined();
    expect(detailValueLabel("chargeTo", "")).toBeUndefined();
    expect(detailValueLabel("chargeTo", null)).toBeUndefined();
    expect(detailValueLabel("dispatchMode", "person")).toBeUndefined();
    expect(detailValueLabel("handoverMode", "hand_carry")).toBeUndefined();
    expect(detailValueLabel("dispatchMode", "toString")).toBeUndefined();
    expect(detailValueLabel("waterDamage", "yes")).toBeUndefined();
    expect(detailValueLabel("waterDamage", null)).toBeUndefined();
    expect(detailValueLabel("waterDamage", 1)).toBeUndefined();
  });
});

describe("what the file exports", () => {
  it("is the agreed set, plus the per-row hidden keys", () => {
    expect(Object.keys(statusDetails).sort()).toEqual(
      [
        "DAMAGE_NOTICE",
        "HIDDEN_DETAIL_KEYS",
        "damageLabel",
        "defaultChargeTo",
        "detailKeyLabel",
        "detailValueLabel",
        "hiddenDetailKeysFor",
        "readChargeTo",
        "readRepairLines",
        "repairLinesTotal",
      ].sort()
    );
  });
});
