import { describe, expect, it } from "vitest";
import {
  SERVICE_STATUSES,
  STATUS_TRANSITIONS,
  TERMINAL_STATUSES,
  allowedNextStatuses,
  checkStatusChange,
  isServiceStatus,
  isTerminalStatus,
  challanLockMessage,
  challanSerialLockMessage,
  checkStatusDetails,
  effectiveStatus,
  manualNextStatuses,
  planStatusChanges,
  statusBeforeChange,
  statusLabel,
  type ChallanLock,
} from "@/lib/utils/service-status-rules";

describe("RMA unit statuses", () => {
  it("lists the seven statuses, three of them final", () => {
    expect([...SERVICE_STATUSES].sort()).toEqual([
      "back_from_service",
      "closed",
      "gone_for_service",
      "in_for_service",
      "in_house_repair",
      "rejected_for_service",
      "same_day_replacement",
    ]);
    expect([...TERMINAL_STATUSES].sort()).toEqual(["closed", "rejected_for_service", "same_day_replacement"]);
    expect(TERMINAL_STATUSES.every(isServiceStatus)).toBe(true);
  });

  it("recognises statuses and rejects anything else", () => {
    expect(isServiceStatus("closed")).toBe(true);
    for (const value of ["", "Closed", "informationUpdated", "done", null, undefined, 7, {}]) {
      expect(isServiceStatus(value)).toBe(false);
      expect(isTerminalStatus(value)).toBe(false);
    }
    expect(isTerminalStatus("closed")).toBe(true);
    expect(isTerminalStatus("back_from_service")).toBe(false);
  });

  it("has a label for every status", () => {
    expect(SERVICE_STATUSES.map(statusLabel)).toEqual([
      "In for Service", "In House Repair", "Gone for Service", "Back from Service",
      "Same Day Replacement", "Rejected for Service", "Closed",
    ]);
    const same = checkStatusChange("closed", "closed");
    expect(same.ok === false && same.reason).toBe("The unit is already Closed. Edit the existing entry to correct it.");
    const final = checkStatusChange("closed", "in_for_service");
    expect(final.ok === false && final.reason).toBe("The unit is Closed, which is final.");
    expect(statusLabel("whatever")).toBe("whatever");
  });
});

describe("which status may follow which", () => {
  it("is exactly the agreed table", () => {
    expect(STATUS_TRANSITIONS).toEqual({
      in_for_service: ["in_house_repair", "gone_for_service", "same_day_replacement", "rejected_for_service"],
      in_house_repair: ["gone_for_service", "closed", "same_day_replacement", "rejected_for_service"],
      gone_for_service: ["back_from_service", "same_day_replacement"],
      back_from_service: ["closed", "gone_for_service", "in_house_repair", "same_day_replacement", "rejected_for_service"],
      same_day_replacement: [],
      rejected_for_service: [],
      closed: [],
    });
  });

  it("covers every status, points only at real statuses, and never at itself", () => {
    expect(Object.keys(STATUS_TRANSITIONS).sort()).toEqual([...SERVICE_STATUSES].sort());
    for (const from of SERVICE_STATUSES) {
      const next = STATUS_TRANSITIONS[from];
      expect(next.every(isServiceStatus)).toBe(true);
      expect(next).not.toContain(from);
      expect(new Set(next).size).toBe(next.length);
    }
  });

  it("offers staff exactly the table, and never the receive-only moves", () => {
    for (const status of SERVICE_STATUSES) expect(allowedNextStatuses(status)).toEqual(STATUS_TRANSITIONS[status]);
    expect(checkStatusChange("in_house_repair", "back_from_service")).toMatchObject({ ok: false, code: "not_allowed" });
  });

  it("gives final statuses no next status", () => {
    for (const status of TERMINAL_STATUSES) expect(allowedNextStatuses(status)).toEqual([]);
  });

  it("lets every open status reach a final one", () => {
    const open = SERVICE_STATUSES.filter((s) => !isTerminalStatus(s));
    for (const start of open) {
      const seen = new Set<string>([start]);
      const queue: string[] = [start];
      while (queue.length) {
        for (const next of allowedNextStatuses(queue.shift())) {
          if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      expect([...seen].some(isTerminalStatus)).toBe(true);
    }
  });

  it("does not let staff close a unit straight from intake", () => {
    expect(checkStatusChange("in_for_service", "closed")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("in_house_repair", "closed")).toEqual({ ok: true });
    expect(checkStatusChange("back_from_service", "closed")).toEqual({ ok: true });
  });

  it("only lets a unit that is out come back, or be replaced for the customer meanwhile", () => {
    expect(allowedNextStatuses("gone_for_service")).toEqual(["back_from_service", "same_day_replacement"]);
    expect(checkStatusChange("gone_for_service", "same_day_replacement")).toEqual({ ok: true });
    expect(checkStatusChange("gone_for_service", "in_house_repair")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("gone_for_service", "rejected_for_service")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("gone_for_service", "closed")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("in_for_service", "back_from_service")).toMatchObject({ ok: false, code: "not_allowed" });
  });

  it("refuses the same status, a final unit and unknown statuses, each with its own reason", () => {
    expect(checkStatusChange("gone_for_service", "gone_for_service")).toMatchObject({ ok: false, code: "same_status" });
    expect(checkStatusChange("closed", "in_for_service")).toMatchObject({ ok: false, code: "terminal" });
    expect(checkStatusChange("closed", "closed")).toMatchObject({ ok: false, code: "same_status" });
    expect(checkStatusChange("in_for_service", "shipped")).toMatchObject({ ok: false, code: "unknown_status" });
    expect(checkStatusChange("shipped", "closed")).toMatchObject({ ok: false, code: "unknown_status" });
    expect(checkStatusChange(undefined, "closed")).toMatchObject({ ok: false, code: "unknown_status" });
    expect(allowedNextStatuses("shipped")).toEqual([]);
  });

  it("says what the unit can be moved to instead when a move is not allowed", () => {
    const reasonOf = (...args: Parameters<typeof checkStatusChange>) => {
      const check = checkStatusChange(...args);
      return check.ok ? null : [check.code, check.reason];
    };
    expect(reasonOf("gone_for_service", "closed")).toEqual([
      "not_allowed",
      "A unit that is Gone for Service cannot be moved to Closed. It can be moved to: Back from Service, Same Day Replacement.",
    ]);
    expect(reasonOf("in_for_service", "closed")).toEqual([
      "not_allowed",
      "A unit that is In for Service cannot be moved to Closed. It can be moved to: In House Repair, Gone for Service, Same Day Replacement, Rejected for Service.",
    ]);
    expect(reasonOf("in_house_repair", "back_from_service")).toEqual([
      "not_allowed",
      "A unit that is In House Repair cannot be moved to Back from Service. It can be moved to: Gone for Service, Closed, Same Day Replacement, Rejected for Service.",
    ]);
    expect(reasonOf("back_from_service", "in_for_service")).toEqual([
      "not_allowed",
      "A unit that is Back from Service cannot be moved to In for Service. It can be moved to: Closed, Gone for Service, In House Repair, Same Day Replacement, Rejected for Service.",
    ]);
    // The list is the one for whoever asks: a challan being received can only bring a unit back.
    expect(reasonOf("in_for_service", "closed", "transport_challan_receive")).toEqual([
      "not_allowed",
      "A unit that is In for Service cannot be moved to Closed. It can be moved to: Back from Service.",
    ]);
    // Nothing is allowed for that source: one sentence, no empty list.
    expect(reasonOf("gone_for_service", "back_from_service", "transport_challan_dispatch")).toEqual([
      "not_allowed",
      "A unit that is Gone for Service cannot be moved to Back from Service.",
    ]);
    // The other refusals keep their own single sentence.
    expect(reasonOf("closed", "in_house_repair")).toEqual(["terminal", "The unit is Closed, which is final."]);
    expect(reasonOf("in_house_repair", "in_house_repair")).toEqual(["same_status", "The unit is already In House Repair. Edit the existing entry to correct it."]);
  });
});

describe("status changes made by a transport challan", () => {
  it("marking a challan sent can only send a unit out", () => {
    for (const from of ["in_for_service", "in_house_repair", "back_from_service"]) {
      expect(allowedNextStatuses(from, "transport_challan_dispatch")).toEqual(["gone_for_service"]);
    }
    expect(allowedNextStatuses("gone_for_service", "transport_challan_dispatch")).toEqual([]);
    expect(checkStatusChange("in_for_service", "closed", "transport_challan_dispatch")).toMatchObject({ ok: false });
  });

  it("receiving a line can bring a unit back even if it was never marked as sent", () => {
    for (const from of ["gone_for_service", "in_for_service", "in_house_repair"]) {
      expect(checkStatusChange(from, "back_from_service", "transport_challan_receive")).toEqual({ ok: true });
      expect(allowedNextStatuses(from, "transport_challan_receive")).toEqual(["back_from_service"]);
    }
    expect(checkStatusChange("closed", "back_from_service", "transport_challan_receive")).toMatchObject({ ok: false, code: "terminal" });
  });

  it("receiving a line is recorded even when staff already marked the unit back by hand", () => {
    expect(checkStatusChange("back_from_service", "back_from_service", "transport_challan_receive")).toEqual({ ok: true });
    expect(allowedNextStatuses("back_from_service", "transport_challan_receive")).toEqual(["back_from_service"]);
    expect(checkStatusChange("back_from_service", "back_from_service")).toMatchObject({ ok: false, code: "same_status" });
    expect(checkStatusChange("back_from_service", "back_from_service", "transport_challan_dispatch")).toMatchObject({ ok: false, code: "same_status" });
  });

  it("a challan cannot do what staff can", () => {
    expect(checkStatusChange("in_house_repair", "closed", "transport_challan_dispatch")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("back_from_service", "closed", "transport_challan_receive")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("in_for_service", "gone_for_service", "transport_challan_receive")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(checkStatusChange("in_for_service", "gone_for_service", "transport_challan_dispatch")).toEqual({ ok: true });
  });

  it("final statuses have no next status from any source", () => {
    for (const status of TERMINAL_STATUSES) {
      expect(allowedNextStatuses(status, "transport_challan_dispatch")).toEqual([]);
      expect(allowedNextStatuses(status, "transport_challan_receive")).toEqual([]);
    }
  });
});

describe("a close that is really a replacement", () => {
  it("is stored as a same day replacement", () => {
    expect(effectiveStatus("closed", { resolution: "replaced" })).toBe("same_day_replacement");
    expect(effectiveStatus("closed", { replacements: [{ oldSerial: "A", newSerial: "B" }] })).toBe("same_day_replacement");
    expect(effectiveStatus("closed", { resolution: "repaired", replacements: [] })).toBe("closed");
    expect(effectiveStatus("closed", undefined)).toBe("closed");
    expect(effectiveStatus("back_from_service", { resolution: "replaced" })).toBe("back_from_service");
  });

  it("is a replacement as well when it only names a replacement unit from stock", () => {
    expect(effectiveStatus("closed", { replacementStockId: "665f1c2e9b1d8a0012ab34cd" })).toBe("same_day_replacement");
    expect(effectiveStatus("closed", { resolution: "repaired", replacementStockId: "665f1c2e9b1d8a0012ab34cd" })).toBe("same_day_replacement");
    // A blank stock id names no unit.
    expect(effectiveStatus("closed", { replacementStockId: "" })).toBe("closed");
    expect(effectiveStatus("closed", { replacementStockId: "   " })).toBe("closed");
    expect(effectiveStatus("closed", { replacementStockId: null })).toBe("closed");
    expect(effectiveStatus("in_house_repair", { replacementStockId: "665f1c2e9b1d8a0012ab34cd" })).toBe("in_house_repair");
  });
});

describe("a unit on a transport challan", () => {
  const sent: ChallanLock = { challanNumber: "TC-7", sent: true };
  const draft: ChallanLock = { challanNumber: "TC-8", sent: false };

  it("tells staff to use the challan", () => {
    expect(challanLockMessage("SN1", sent)).toBe("SN1 is out on transport challan TC-7. Receive it on the challan first, then update it here.");
    expect(challanLockMessage("SN1", draft)).toBe("SN1 is on transport challan TC-8, which has not been sent yet. Send the challan, or remove the unit from it, first.");
  });

  it("tells staff what to do before its serial number is corrected or it is removed", () => {
    expect(challanSerialLockMessage("SN1", sent)).toBe("SN1 is out on transport challan TC-7. Receive it on the challan first, then correct its serial number.");
    expect(challanSerialLockMessage("SN1", draft)).toBe("SN1 is on transport challan TC-8, which has not been sent yet. Remove it from the challan first, then correct its serial number.");
    expect(challanSerialLockMessage("SN1", sent, "remove")).toBe("SN1 is out on transport challan TC-7. Receive it on the challan first, then remove it from the service request.");
    expect(challanSerialLockMessage("SN1", draft, "remove")).toBe("SN1 is on transport challan TC-8, which has not been sent yet. Remove it from the challan first, then remove it from the service request.");
  });

  it("can only be replaced from the service request", () => {
    expect(manualNextStatuses("gone_for_service", sent)).toEqual(["same_day_replacement"]);
    expect(manualNextStatuses("in_for_service", draft)).toEqual(["same_day_replacement"]);
    expect(manualNextStatuses("same_day_replacement", sent)).toEqual([]);
    expect(manualNextStatuses("in_for_service", null)).toEqual(STATUS_TRANSITIONS.in_for_service);
    expect(manualNextStatuses("back_from_service")).toEqual(STATUS_TRANSITIONS.back_from_service);
  });
});

describe("the details typed for a status", () => {
  it("accepts what the forms send today", () => {
    expect(checkStatusDetails("in_house_repair", { notes: "" })).toBeNull();
    expect(checkStatusDetails("gone_for_service", { serviceCenterName: "Cool Care", outboundCourierCharge: 0, docketNumber: "" })).toBeNull();
    expect(checkStatusDetails("back_from_service", { inboundCourierCharge: "120.50", serviceChargeOnReturn: 800, repairCost: "" })).toBeNull();
    expect(checkStatusDetails("closed", { resolution: "repaired", partsAndServices: [{ name: "Fan", cost: "250" }], totalAmount: 250, amountCollectedNow: 100 })).toBeNull();
    expect(checkStatusDetails("same_day_replacement", { replacementStockId: "65f0c0c0c0c0c0c0c0c0c0c0" }, "SN1")).toBeNull();
    expect(checkStatusDetails("same_day_replacement", { replacements: [{ oldSerial: "SN1", newSerial: "SN9" }] }, "SN1")).toBeNull();
    expect(checkStatusDetails("rejected_for_service", { notes: "Liquid damage" })).toBeNull();
    expect(checkStatusDetails("rejected_for_service", { reason: "Liquid damage" })).toBeNull();
  });

  it("names what is missing or wrong", () => {
    expect(checkStatusDetails("closed", null as any)).toBe("The details of the update are missing.");
    expect(checkStatusDetails("closed", [] as any)).toBe("The details of the update are missing.");
    expect(checkStatusDetails("gone_for_service", { serviceCenterName: "  " })).toBe("Choose the service center the unit is going to.");
    expect(checkStatusDetails("rejected_for_service", { reason: "", notes: " " })).toBe("Give the reason the unit is rejected.");
    expect(checkStatusDetails("same_day_replacement", {}, "SN1")).toBe("Choose the replacement unit from stock, or enter its serial number.");
    expect(checkStatusDetails("same_day_replacement", { replacements: [{ oldSerial: "SN1", newSerial: " " }] }, "SN1")).toBe("Choose the replacement unit from stock, or enter its serial number.");
    expect(checkStatusDetails("same_day_replacement", { replacements: [{ oldSerial: "SN1", newSerial: "SN1 " }] }, "SN1")).toBe("The replacement unit cannot have the same serial number as the unit it replaces.");
  });

  it("refuses amounts that are negative or not numbers", () => {
    expect(checkStatusDetails("back_from_service", { serviceChargeOnReturn: -1 })).toBe("Service charge must be a number that is zero or more.");
    expect(checkStatusDetails("back_from_service", { inboundCourierCharge: "abc" })).toBe("Return courier charge must be a number that is zero or more.");
    expect(checkStatusDetails("gone_for_service", { serviceCenterName: "X", outboundCourierCharge: Infinity })).toBe("Courier charge must be a number that is zero or more.");
    expect(checkStatusDetails("closed", { totalAmount: { $gt: 0 } })).toBe("Total amount must be a number that is zero or more.");
    expect(checkStatusDetails("closed", { amountCollectedNow: "-5" })).toBe("Amount collected must be a number that is zero or more.");
    expect(checkStatusDetails("closed", { partsAndServices: "Fan" })).toBe("Parts and service charges must be a list.");
    expect(checkStatusDetails("closed", { partsAndServices: [{ name: "Fan", cost: "x" }] })).toBe("Each part or service cost must be a number that is zero or more.");
    expect(checkStatusDetails("closed", { customerPayableCharge: "", otherCharges: null, repairCost: undefined })).toBeNull();
  });
});

describe("planning a set of changes for one RMA", () => {
  const units = [
    { serialNumber: "SN1", status: "in_for_service" },
    { serialNumber: "SN2", status: "gone_for_service" },
    { serialNumber: "SN3", status: "closed" },
    { serialNumber: "SN4", status: "back_from_service" },
  ];
  const center = { serviceCenterName: "Cool Care" };

  it("accepts allowed changes and says what will be stored", () => {
    const plan = planStatusChanges(units, [
      { serialNumber: "SN1", newStatus: "gone_for_service", details: center },
      { serialNumber: " SN4 ", newStatus: "closed", details: { resolution: "replaced", replacements: [{ oldSerial: "SN4", newSerial: "N4" }] } },
    ]);
    expect(plan).toEqual({
      ok: true,
      changes: [
        { serialNumber: "SN1", from: "in_for_service", requested: "gone_for_service", effective: "gone_for_service", details: center },
        { serialNumber: " SN4 ", from: "back_from_service", requested: "closed", effective: "same_day_replacement", details: { resolution: "replaced", replacements: [{ oldSerial: "SN4", newSerial: "N4" }] } },
      ],
    });
  });

  it("judges a replacement close by the status it is stored as", () => {
    const direct = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "closed", details: { resolution: "repaired" } }]);
    expect(direct).toMatchObject({ ok: false, errors: [{ serialNumber: "SN1", code: "not_allowed" }] });
    const replaced = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "closed", details: { resolution: "replaced", replacements: [{ oldSerial: "SN1", newSerial: "N1" }] } }]);
    expect(replaced.ok).toBe(true);
    // A close that only names a unit from stock is a replacement: allowed from intake, and stored as one.
    const fromStock = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "closed", details: { replacementStockId: "665f1c2e9b1d8a0012ab34cd" } }]);
    expect(fromStock).toMatchObject({ ok: true, changes: [{ serialNumber: "SN1", requested: "closed", effective: "same_day_replacement" }] });
  });

  it("refuses the whole set when one change is wrong, naming each problem", () => {
    const plan = planStatusChanges(units, [
      { serialNumber: "SN1", newStatus: "in_house_repair", details: {} },
      { serialNumber: "SN3", newStatus: "in_for_service", details: {} },
      { serialNumber: "SN9", newStatus: "closed", details: {} },
      { serialNumber: "SN2", newStatus: "nonsense", details: {} },
      { serialNumber: "SN4", newStatus: "back_from_service", details: {} },
      { serialNumber: "SN1", newStatus: "rejected_for_service", details: { reason: "x" } },
    ]);
    expect(plan.ok).toBe(false);
    expect(plan.ok === false && plan.errors.map((e) => [e.serialNumber, e.code])).toEqual([
      ["SN3", "terminal"],
      ["SN9", "unknown_unit"],
      ["SN2", "unknown_status"],
      ["SN4", "same_status"],
      ["SN1", "duplicate_unit"],
    ]);
    expect(plan.ok === false && plan.errors[0].reason).toBe("SN3: The unit is Closed, which is final.");
    expect(plan.ok === false && plan.errors[1].reason).toBe("SN9 is not on this service request.");
    expect(plan.ok === false && plan.errors[4].reason).toBe("SN1 has more than one change in this update. Keep one.");
  });

  it("checks the details of what staff typed, but not of what a transport challan writes", () => {
    const manual = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "gone_for_service", details: {} }]);
    expect(manual).toMatchObject({ ok: false, errors: [{ code: "invalid_details", reason: "SN1: Choose the service center the unit is going to." }] });
    const challan = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "gone_for_service", details: {} }], { source: "transport_challan_dispatch" });
    expect(challan.ok).toBe(true);
  });

  it("leaves a unit on a transport challan to the challan", () => {
    const locks = new Map<string, ChallanLock>([["SN2", { challanNumber: "TC-7", sent: true }], ["SN1", { challanNumber: "TC-8", sent: false }]]);
    const back = planStatusChanges(units, [{ serialNumber: "SN2", newStatus: "back_from_service", details: {} }], { locks });
    expect(back).toMatchObject({ ok: false, errors: [{ code: "on_challan", reason: "SN2 is out on transport challan TC-7. Receive it on the challan first, then update it here." }] });
    const close = planStatusChanges(units, [{ serialNumber: "SN2", newStatus: "closed", details: { resolution: "repaired" } }], { locks });
    expect(close).toMatchObject({ ok: false, errors: [{ code: "on_challan" }] });
    const draft = planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "in_house_repair", details: {} }], { locks });
    expect(draft).toMatchObject({ ok: false, errors: [{ code: "on_challan", reason: "SN1 is on transport challan TC-8, which has not been sent yet. Send the challan, or remove the unit from it, first." }] });
    const same = planStatusChanges(units, [{ serialNumber: "SN2", newStatus: "gone_for_service", details: { serviceCenterName: "X" } }], { locks });
    expect(same).toMatchObject({ ok: false, errors: [{ code: "same_status" }] });
  });

  it("still lets the customer be given a replacement while the unit is on a challan", () => {
    const locks = new Map<string, ChallanLock>([["SN2", { challanNumber: "TC-7", sent: true }]]);
    const plan = planStatusChanges(units, [{ serialNumber: "SN2", newStatus: "same_day_replacement", details: { replacements: [{ oldSerial: "SN2", newSerial: "N2" }] } }], { locks });
    expect(plan.ok).toBe(true);
  });

  it("lets the challan itself move a unit it holds", () => {
    const locks = new Map<string, ChallanLock>([["SN2", { challanNumber: "TC-7", sent: true }], ["SN1", { challanNumber: "TC-7", sent: true }]]);
    expect(planStatusChanges(units, [{ serialNumber: "SN2", newStatus: "back_from_service", details: {} }], { source: "transport_challan_receive", locks }).ok).toBe(true);
    expect(planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "gone_for_service", details: {} }], { source: "transport_challan_dispatch", locks }).ok).toBe(true);
    expect(planStatusChanges(units, [{ serialNumber: "SN1", newStatus: "closed", details: {} }], { source: "transport_challan_receive", locks })).toMatchObject({ ok: false, errors: [{ code: "not_allowed" }] });
  });

  it("moves units that share a placeholder serial together, and only when they are all in one status", () => {
    const shared = [{ serialNumber: "000", status: "in_for_service" }, { serialNumber: "000", status: "closed" }];
    expect(planStatusChanges(shared, [{ serialNumber: "000", newStatus: "in_house_repair", details: {} }])).toMatchObject({ ok: false, errors: [{ code: "ambiguous_unit" }] });
    const bothAllowed = [{ serialNumber: "000", status: "back_from_service" }, { serialNumber: "000", status: "in_house_repair" }];
    expect(planStatusChanges(bothAllowed, [{ serialNumber: "000", newStatus: "gone_for_service", details: { serviceCenterName: "X" } }])).toMatchObject({
      ok: false,
      errors: [{ code: "ambiguous_unit", reason: "More than one unit on this service request has the serial number 000 and they are in different statuses. Correct the serial numbers first." }],
    });
    const bothFinal = [{ serialNumber: "000", status: "closed" }, { serialNumber: "000", status: "closed" }];
    expect(planStatusChanges(bothFinal, [{ serialNumber: "000", newStatus: "in_house_repair", details: {} }])).toMatchObject({ ok: false, errors: [{ code: "terminal" }] });
    const both = [{ serialNumber: "000", status: "in_for_service" }, { serialNumber: "000", status: "in_for_service" }];
    expect(planStatusChanges(both, [{ serialNumber: "000", newStatus: "in_house_repair", details: {} }]).ok).toBe(true);
  });
});

describe("where an undone change puts the unit back", () => {
  it("is the status it came from, and never a final one", () => {
    expect(statusBeforeChange({ details: { from: "back_from_service" } })).toBe("back_from_service");
    expect(statusBeforeChange({ details: { from: "closed" } })).toBe("in_for_service");
    expect(statusBeforeChange({ details: {} })).toBe("in_for_service");
    expect(statusBeforeChange(undefined)).toBe("in_for_service");
  });
});
