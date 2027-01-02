import { describe, expect, it } from "vitest";
import { rmaSlipDamageNotice, rmaSlipHasDamage, rmaSlipProblemText } from "@/lib/utils/rma-slip-content";
import { DAMAGE_NOTICE } from "@/lib/utils/status-details";

const slipUnit = (extra: Record<string, any> = {}) => ({
  serialNumber: "SN1",
  problemDescription: "Not cooling",
  inWarranty: true,
  serviceCharge: 0,
  status: "in_for_service",
  ...extra,
});

const slipRma = (...products: any[][]) => ({
  rmaCode: "RMA-TEST-1",
  overallServiceCharge: 0,
  servicedProducts: products.map((items, index) => ({ productName: `Product ${index + 1}`, modelNo: "M1", items })),
});

describe("RMA slip: the Problem cell of a unit", () => {
  it("prints the problem alone for a unit that is not marked, exactly as before the ticks existed", () => {
    expect(rmaSlipProblemText(slipUnit())).toBe("Not cooling");
    expect(rmaSlipProblemText(slipUnit({ waterDamage: false, physicalDamage: false }))).toBe("Not cooling");
    expect(rmaSlipProblemText(slipUnit({ problemDescription: "  Not cooling " }))).toBe("  Not cooling ");
    expect(rmaSlipProblemText(slipUnit({ problemDescription: "" }))).toBe("N/A");
    expect(rmaSlipProblemText(slipUnit({ problemDescription: undefined }))).toBe("N/A");
    expect(rmaSlipProblemText(slipUnit({ problemDescription: null }))).toBe("N/A");
  });

  it("adds the damage on a line of its own for a marked unit", () => {
    expect(rmaSlipProblemText(slipUnit({ waterDamage: true }))).toBe("Not cooling\nWater damage");
    expect(rmaSlipProblemText(slipUnit({ physicalDamage: true }))).toBe("Not cooling\nPhysical damage");
    expect(rmaSlipProblemText(slipUnit({ waterDamage: true, physicalDamage: true }))).toBe("Not cooling\nWater and physical damage");
  });

  it("prints the damage alone when no problem was typed", () => {
    expect(rmaSlipProblemText(slipUnit({ problemDescription: "", waterDamage: true }))).toBe("Water damage");
    expect(rmaSlipProblemText(slipUnit({ problemDescription: "   ", physicalDamage: true }))).toBe("Physical damage");
    expect(rmaSlipProblemText({ physicalDamage: true })).toBe("Physical damage");
  });

  it("reads a tick saved as text, and does not take the text \"false\" for a tick", () => {
    expect(rmaSlipProblemText(slipUnit({ waterDamage: "true" }))).toBe("Not cooling\nWater damage");
    expect(rmaSlipProblemText(slipUnit({ waterDamage: "false", physicalDamage: "false" }))).toBe("Not cooling");
    expect(rmaSlipProblemText(slipUnit({ waterDamage: "yes", physicalDamage: 1 }))).toBe("Not cooling");
  });

  it("copes with a unit that is missing", () => {
    expect(rmaSlipProblemText(undefined)).toBe("N/A");
    expect(rmaSlipProblemText(null)).toBe("N/A");
  });
});

describe("RMA slip: the damage notice", () => {
  it("is not printed when no unit is marked (an RMA made from the app has no ticks)", () => {
    const request = slipRma([slipUnit(), slipUnit({ serialNumber: "SN2", waterDamage: false, physicalDamage: "false" })]);
    expect(rmaSlipHasDamage(request)).toBe(false);
    expect(rmaSlipDamageNotice(request)).toBe("");
  });

  it("is printed once when any unit of any product is marked", () => {
    const oneOfThree = slipRma([slipUnit()], [slipUnit({ serialNumber: "SN2" }), slipUnit({ serialNumber: "SN3", physicalDamage: true })]);
    expect(rmaSlipHasDamage(oneOfThree)).toBe(true);
    expect(rmaSlipDamageNotice(oneOfThree)).toBe(`* ${DAMAGE_NOTICE}`);
    const all = slipRma([slipUnit({ waterDamage: true }), slipUnit({ serialNumber: "SN2", waterDamage: "true", physicalDamage: true })]);
    expect(rmaSlipDamageNotice(all)).toBe(`* ${DAMAGE_NOTICE}`);
  });

  it("does not depend on a charge having been estimated", () => {
    const request = slipRma([slipUnit({ serviceCharge: 0, waterDamage: true })]);
    expect(rmaSlipDamageNotice(request)).toContain("Repair charges may apply.");
    expect(rmaSlipDamageNotice(request)).toContain("The final amount can be confirmed only after the repair is complete.");
  });

  it("copes with an RMA that has no products or no units", () => {
    for (const request of [undefined, null, {}, { servicedProducts: null }, { servicedProducts: [{}] }, { servicedProducts: [{ items: null }] }, { servicedProducts: [{ items: [null] }] }]) {
      expect(rmaSlipHasDamage(request)).toBe(false);
      expect(rmaSlipDamageNotice(request)).toBe("");
    }
  });
});
