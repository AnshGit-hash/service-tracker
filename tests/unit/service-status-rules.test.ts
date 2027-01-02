import { describe, expect, it } from "vitest";
import {
  SERVICE_STATUSES,
  STATUS_TRANSITIONS,
  TERMINAL_STATUSES,
  allowedNextStatuses,
  checkStatusChange,
  isServiceStatus,
  isTerminalStatus,
  statusLabel,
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
      gone_for_service: ["back_from_service"],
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

  it("only lets a unit that is out come back", () => {
    expect(allowedNextStatuses("gone_for_service")).toEqual(["back_from_service"]);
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
    const refusal = checkStatusChange("gone_for_service", "closed");
    expect(refusal.ok === false && refusal.reason).toBe("A unit that is Gone for Service cannot be moved to Closed.");
    expect(allowedNextStatuses("shipped")).toEqual([]);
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
