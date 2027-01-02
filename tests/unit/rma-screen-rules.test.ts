// What the RMA screen (components/modals/service-details-modal.tsx) offers for a unit: Undo / Reopen, the note about a
// transport challan, the statuses that count as reached for Resend Notification, and the replacement stock left to pick.
// The screen is rendered to markup here (no browser): what is asserted is what the operator is shown when it opens.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceRequest, ServiceStatus, ServicedItem, StatusUpdate } from "@/lib/types";

let role = "firmAdmin";
vi.mock("@/components/auth-provider", () => ({ useAuth: () => ({ user: { id: "u1", role, firmId: "f1" } }) }));

const screen = () => import("@/components/modals/service-details-modal");
const form = () => import("@/components/modals/status-update-details-modal");

beforeEach(() => {
    role = "firmAdmin";
});

const row = (id: string, status: StatusUpdate["status"], item: string, details: Record<string, any> = {}, minute = 0): StatusUpdate => ({
    id, status, updatedAt: new Date(Date.UTC(2027, 0, 2, 10, minute)).toISOString(), updatedBy: "Emp", details: { item, ...details },
});
const unit = (serialNumber: string, status: ServiceStatus, onChallan?: ServicedItem["onChallan"]): ServicedItem => ({
    serialNumber, status, problemDescription: "No power", purchaseDate: "2026-02-05", inWarranty: true, serviceCharge: 0, ...(onChallan ? { onChallan } : {}),
});
const rma = (items: ServicedItem[], statusUpdates: StatusUpdate[] = []): ServiceRequest => ({
    id: "665f00000000000000000001", rmaCode: "RMA-1", serviceType: "in_store", status: items[0].status,
    requesterInfo: { _id: "c1", name: "Rahul", phone: "9800000001", address: "Delhi", type: "customer" },
    servicedProducts: [{ productId: "p1", productName: "Split AC", modelNo: "X1", companyId: "co1", companyName: "Acme", quantity: items.length, items }],
    statusUpdates, createdAt: "2027-01-02T10:00:00.000Z", updatedAt: "2027-01-02T10:00:00.000Z", createdBy: "Emp",
});
const SENT = { challanNumber: "TC-2027-0001", challanId: "665f00000000000000000009", sent: true };
const NOT_SENT = { ...SENT, sent: false };

async function shown(service: ServiceRequest) {
    const { ServiceDetailsModal } = await screen();
    return renderToStaticMarkup(createElement(ServiceDetailsModal, { service, onClose: () => undefined, onStatusUpdate: () => undefined, firmDetails: null }));
}
/** The text of the buttons on the screen, so "Reopen" is only found as a button. */
const buttons = (html: string) => Array.from(html.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)).map((m) => m[1].replace(/<[^>]*>/g, "").trim());

describe("Reopen and the challan note for a final unit that is still listed on a transport challan", () => {
    it.each(["closed", "rejected_for_service"] as const)("a %s unit: the firm admin is offered Reopen and the note only says it is still listed", async (status) => {
        const html = await shown(rma([unit("A1001", status, SENT)]));
        expect(buttons(html)).toContain("Reopen");
        expect(html).toContain("Still listed on transport challan TC-2027-0001.");
        expect(html).not.toContain("The faulty unit is on transport challan");
        expect(html).not.toContain("Receive it on the challan first");
    });

    it("an employee sees the note but no Reopen", async () => {
        role = "employee";
        const html = await shown(rma([unit("A1001", "closed", SENT)]));
        expect(html).toContain("Still listed on transport challan TC-2027-0001.");
        expect(buttons(html)).not.toContain("Reopen");
        expect(buttons(html)).not.toContain("Undo last status");
    });

    it("a same-day replacement keeps its own note (the faulty unit is what is on the challan) and Reopen", async () => {
        const html = await shown(rma([unit("A1001", "same_day_replacement", NOT_SENT)]));
        expect(html).toContain("The faulty unit is on transport challan TC-2027-0001, not sent yet.");
        expect(html).not.toContain("Still listed on transport challan");
        expect(buttons(html)).toContain("Reopen");
    });

    it("a unit that is out on a sent challan is told to receive it first and is offered no Undo", async () => {
        const html = await shown(rma([unit("A1001", "gone_for_service", SENT)]));
        expect(html).toContain("Out on transport challan TC-2027-0001. Receive it on the challan first, then update it here.");
        expect(html).toContain("Until then, only Same Day Replacement can be chosen here.");
        expect(buttons(html)).not.toContain("Undo last status");
        expect(buttons(html)).not.toContain("Reopen");
    });

    it("the same unit once it is received (no challan, Back from Service) shows no note and offers Undo to an employee too", async () => {
        role = "employee";
        const html = await shown(rma([unit("A1001", "back_from_service")]));
        expect(html).not.toContain("transport challan");
        expect(buttons(html)).toContain("Undo last status");
    });

    it("canUndoUnit: the whole table", async () => {
        const { canUndoUnit } = await screen();
        const idle = { hasPendingChange: false, awaitingOtp: false };
        const cases: [ServiceStatus, boolean, string, boolean][] = [
            // status, on a challan, role, offered
            ["in_for_service", false, "firmAdmin", false],
            ["in_house_repair", false, "employee", true],
            ["gone_for_service", false, "employee", true],
            ["gone_for_service", true, "firmAdmin", false],
            ["back_from_service", true, "firmAdmin", false],
            ["closed", false, "employee", false],
            ["closed", false, "firmAdmin", true],
            ["closed", true, "firmAdmin", true],
            ["closed", true, "owner", true],
            ["closed", true, "employee", false],
            ["rejected_for_service", true, "firmAdmin", true],
            ["rejected_for_service", true, "employee", false],
            ["same_day_replacement", true, "firmAdmin", true],
            ["same_day_replacement", true, "employee", false],
        ];
        for (const [status, locked, as, offered] of cases) {
            expect([status, locked, as, canUndoUnit(unit("A1001", status, locked ? SENT : undefined), as, idle)]).toEqual([status, locked, as, offered]);
        }
        // Never while the unit has a pending change, while the customer's OTP is awaited, or for a unit with no serial.
        expect(canUndoUnit(unit("A1001", "closed", SENT), "firmAdmin", { hasPendingChange: true, awaitingOtp: false })).toBe(false);
        expect(canUndoUnit(unit("A1001", "closed", SENT), "firmAdmin", { hasPendingChange: false, awaitingOtp: true })).toBe(false);
        expect(canUndoUnit(unit("", "closed"), "firmAdmin", idle)).toBe(false);
    });
});

describe("Resend Notification: only a status that still stands counts as reached", () => {
    it("an undone close and a dispatch struck off a challan are not reached; the rows that stand are", async () => {
        const { reachedLiveStatuses } = await screen();
        const history = [
            row("1", "in_for_service", "A1001"),
            row("2", "in_house_repair", "A1001", {}, 1),
            row("3", "closed", "A1001", { reversed: true, reversedReason: "Entered by mistake" }, 2),
            row("4", "gone_for_service", "A1002", { voided: "true", chargeSource: "transport_challan_dispatch" }, 3),
            row("5", "informationUpdated", "A1001", { changes: "Reopened" }, 4),
        ];
        expect([...reachedLiveStatuses(history)].sort()).toEqual(["in_for_service", "in_house_repair", "informationUpdated"]);
        // The same status reached again by a row that stands counts.
        expect(reachedLiveStatuses([...history, row("6", "closed", "A1001", {}, 5)]).has("closed")).toBe(true);
        expect(reachedLiveStatuses(undefined).size).toBe(0);
    });
});

describe("replacement stock already chosen for another unit of the RMA", () => {
    const change = (serialNumber: string, newStatus: ServiceStatus, details: Record<string, any> = {}) => ({ serialNumber, newStatus, details });

    it("the ids chosen in the other units' pending changes are collected, not the unit's own earlier pick", async () => {
        const { stockIdsChosenElsewhere } = await screen();
        const pending = [
            change("A1001", "same_day_replacement", { replacementStockId: "stk1" }),
            change("A1002", "closed", { resolution: "replaced", replacementStockId: "stk2" }),
            change("A1003", "same_day_replacement", { replacements: [{ oldSerial: "A1003", newSerial: "MANUAL-1" }] }),
            change("A1004", "in_house_repair"),
        ];
        expect(stockIdsChosenElsewhere(pending, "A1005")).toEqual(["stk1", "stk2"]);
        expect(stockIdsChosenElsewhere(pending, "A1002")).toEqual(["stk1"]);
        expect(stockIdsChosenElsewhere([], "A1001")).toEqual([]);
    });

    it("those units are left out of the list the details form offers", async () => {
        const { withoutChosenStock } = await form();
        const stock = [{ value: "stk1", label: "Split AC - S1", serial: "S1" }, { value: "stk2", label: "Split AC - S2", serial: "S2" }, { value: "stk3", label: "Split AC - S3", serial: "S3" }];
        expect(withoutChosenStock(stock, ["stk1", "stk3"])).toEqual([stock[1]]);
        expect(withoutChosenStock(stock, [])).toEqual(stock);
        expect(withoutChosenStock(stock, undefined)).toEqual(stock);
        expect(withoutChosenStock(stock, ["stk1", "stk2", "stk3"])).toEqual([]);
    });
});

describe("a pending change picked from an out-of-date row", () => {
    const change = (serialNumber: string, newStatus: ServiceStatus) => ({ serialNumber, newStatus, details: {} });

    it("is kept only while the unit, as it is now, still offers that status", async () => {
        const { pendingChangesStillOffered } = await screen();
        const replace = change("A1001", "same_day_replacement");
        const close = change("A1001", "closed");
        const repair = change("A1002", "in_house_repair");

        // Out on a challan: only the replacement is on offer.
        const out = rma([unit("A1001", "gone_for_service", SENT), unit("A1002", "in_for_service")]);
        expect(pendingChangesStillOffered(out, [replace, repair])).toEqual([replace, repair]);
        expect(pendingChangesStillOffered(out, [close])).toEqual([]);

        // Received since: it can be closed; a unit that has been closed meanwhile offers nothing.
        const back = rma([unit("A1001", "back_from_service"), unit("A1002", "in_house_repair")]);
        expect(pendingChangesStillOffered(back, [close, repair])).toEqual([close]);
        expect(pendingChangesStillOffered(rma([unit("A1001", "closed")]), [replace, close])).toEqual([]);

        // A unit that is no longer on the RMA.
        expect(pendingChangesStillOffered(back, [change("GONE", "in_house_repair")])).toEqual([]);
    });
});

describe("correcting a history entry from the RMA screen", () => {
    const reversal = { reversalOfReceiveAt: "2027-01-02T10:00:00.000Z", reversalReason: "Wrong unit" };

    it("canEditEntry: a status that stands, by the firm admin or an employee; not a note, an undone row or a reversed receive", async () => {
        const { canEditEntry } = await screen();
        const entry = row("1", "closed", "A1001");
        expect(canEditEntry(entry, "firmAdmin")).toBe(true);
        expect(canEditEntry(entry, "employee")).toBe(true);
        expect(canEditEntry(entry, "owner")).toBe(true);
        expect(canEditEntry(entry, undefined)).toBe(false);
        expect(canEditEntry(undefined, "firmAdmin")).toBe(false);
        expect(canEditEntry(row("", "closed", "A1001"), "firmAdmin")).toBe(false);
        expect(canEditEntry(row("1", "informationUpdated", "A1001"), "firmAdmin")).toBe(false);
        expect(canEditEntry(row("1", "closed", "A1001", { reversed: true }), "firmAdmin")).toBe(false);
        expect(canEditEntry(row("1", "closed", "A1001", { voided: "true" }), "firmAdmin")).toBe(false);
        // A row written by a transport challan can be corrected: who pays is changed there.
        expect(canEditEntry(row("1", "gone_for_service", "A1001", { chargeSource: "transport_challan_dispatch" }), "employee")).toBe(true);
        expect(canEditEntry(row("1", "gone_for_service", "A1001", reversal), "firmAdmin")).toBe(false);
        // Very old rows can hold a plain text instead of details.
        expect(canEditEntry({ ...entry, details: "Closed by phone" as any }, "firmAdmin")).toBe(false);
    });

    it("currentRepairEntry: the newest repair entry that stands, of this unit, while it is in In House Repair", async () => {
        const { currentRepairEntry } = await screen();
        const history = [
            row("1", "in_house_repair", "A1001", { engineerName: "Ravi" }, 1),
            row("2", "in_house_repair", " A1001 ", { engineerName: "Amit" }, 5),
            row("3", "in_house_repair", "A1001", { engineerName: "Undone", reversed: true }, 6),
            row("4", "in_house_repair", "A1002", {}, 7),
            row("5", "closed", "A1001", { reversed: true }, 8),
        ];
        const repairing = unit("A1001", "in_house_repair");
        expect(currentRepairEntry(repairing, history, "employee")?.id).toBe("2");
        // Saved together, one timestamp: the later one in the list.
        expect(currentRepairEntry(repairing, [row("1", "in_house_repair", "A1001", {}, 1), row("2", "in_house_repair", "A1001", {}, 1)], "employee")?.id).toBe("2");
        // A reversed receive puts the unit back with a row of its own; the repair is the entry before it.
        expect(currentRepairEntry(repairing, [...history, row("6", "in_house_repair", "A1001", reversal, 9)], "employee")?.id).toBe("2");
        expect(currentRepairEntry(repairing, [row("6", "in_house_repair", "A1001", reversal, 9)], "employee")?.id).toBe("6");
        expect(currentRepairEntry(unit("A1001", "back_from_service"), history, "employee")).toBeNull();
        expect(currentRepairEntry(repairing, [row("3", "in_house_repair", "A1001", { reversed: true })], "employee")).toBeNull();
        expect(currentRepairEntry(repairing, history, undefined)).toBeNull();
        expect(currentRepairEntry(repairing, undefined, "employee")).toBeNull();
        expect(currentRepairEntry(unit("", "in_house_repair"), [row("1", "in_house_repair", "")], "employee")).toBeNull();
    });

    it("Update repair is on the card of a unit in In House Repair, for an employee too, and not without an entry", async () => {
        role = "employee";
        const service = rma([unit("A1001", "in_house_repair")], [row("1", "in_house_repair", "A1001", {}, 1)]);
        expect(buttons(await shown(service))).toContain("Update repair");
        expect(buttons(await shown({ ...service, statusUpdates: [] }))).not.toContain("Update repair");
        role = "serviceCenter";
        expect(buttons(await shown(service))).not.toContain("Update repair");
    });

    it("the history list has an Edit for the rows that can be corrected only", async () => {
        const count = async (rows: StatusUpdate[]) => (await shown(rma([unit("A1001", "back_from_service")], rows))).split('title="Edit Status Details"').length - 1;
        expect(await count([row("1", "gone_for_service", "A1001"), row("2", "back_from_service", "A1001", {}, 1)])).toBe(2);
        expect(await count([row("1", "gone_for_service", "A1001", { reversed: true }), row("2", "informationUpdated", "A1001", {}, 1)])).toBe(0);
    });

    it("a final status that still waits to be saved is pointed out after the unit's entry was corrected", async () => {
        const { pendingCloseNote } = await screen();
        const pending = [{ serialNumber: "A1001", newStatus: "closed" as const, details: {} }, { serialNumber: "A1002", newStatus: "in_house_repair" as const, details: {} }];
        expect(pendingCloseNote(pending, " A1001 ")).toBe("The entry is saved. A1001 is still waiting to be saved as Closed. If its charges changed, remove that change and fill it in again.");
        expect(pendingCloseNote(pending, "A1002")).toBeNull();
        expect(pendingCloseNote(pending, "A1003")).toBeNull();
        expect(pendingCloseNote(pending, undefined)).toBeNull();
    });
});

describe("what the RMA screen says about a unit and its history", () => {
    it("damage marks are badges on the unit; what the company bears is under the amounts", async () => {
        const plain = await shown(rma([unit("A1001", "in_for_service")]));
        expect(plain).not.toContain("Water damage");
        expect(plain).not.toContain("Borne by company");
        const html = await shown(rma([{ ...unit("A1001", "in_house_repair"), waterDamage: true, physicalDamage: "true" as any }], [row("1", "in_house_repair", "A1001", { repairCharge: 450, chargeTo: "company" }, 1)]));
        expect(html).toContain("Water damage");
        expect(html).toContain("Physical damage");
        expect(html).toContain("Borne by company: ₹450.00");
    });

    it("historyDetailRows: plain names and values, repair lines as text, and no marks, copies or empty values", async () => {
        const { historyDetailRows } = await screen();
        const lines = (details: any) => historyDetailRows(details).map((detail) => `${detail.label}: ${detail.text}`);
        expect(lines({
            item: "A1001", from: "gone_for_service", to: "back_from_service", requestedStatus: "back_from_service", approvalOtp: "123456",
            receiveMode: "hand_carry", personName: "Ravi", courierName: "", inboundCourierCharge: 80, courierCharge: 80,
            partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: "800" }], serviceChargeOnReturn: 1250, repairCost: 1250,
            chargeTo: "company", chargeToReason: "Goodwill", informCustomer: false, waterDamage: "true", notes: "null", colour: "White", partBatch: 7,
        })).toEqual([
            "Came back by: Hand carry", "Carried by: Ravi", "Return courier charge: 80",
            "Parts and service: Fan motor Rs. 450, Gas refill Rs. 800", "Service center charge: 1250",
            "Who pays: Company (no charge)", "Reason for who pays: Goodwill", "Charges in the WhatsApp message: No", "Water damage found: Yes", "Colour: White", "Part Batch: 7",
        ]);
        // An old row that has an amount under the old key only still shows it.
        expect(lines({ courierCharge: "55", repairCost: "300" })).toEqual(["Return courier charge: 55", "Repair cost: 300"]);
        expect(historyDetailRows({ replacementStockId: "s1", replacements: [{ oldSerial: "A", newSerial: "B" }], challanUrl: "https://files/x.pdf" })).toEqual([
            { key: "replacements", label: "Replaced", text: "A → B", fromStock: true },
            { key: "challanUrl", label: "Challan", text: "View Document", href: "https://files/x.pdf" },
        ]);
        expect(lines({ changes: "Serial corrected from A to B", serialCorrection: { from: "A", to: "B" }, partsAndServices: [] })).toEqual([]);
        // A note that an old version stored letter by letter.
        expect(lines(Object.fromEntries(Array.from("Hello!").map((letter, i) => [i, letter])))).toEqual(["Details: Hello!"]);
        expect(lines(undefined)).toEqual([]);
        expect(lines("plain text")).toEqual([]);
    });
});

describe("one toast store", () => {
    it("components/ui/use-toast is the hooks module, so a toast raised through either reaches the Toaster", async () => {
        const ui = await import("@/components/ui/use-toast");
        const hooks = await import("@/hooks/use-toast");
        expect(ui.useToast).toBe(hooks.useToast);
        expect(ui.toast).toBe(hooks.toast);

        // The Toaster reads the hooks module: a toast raised through the other path must be in what that hook returns.
        const toaster = readFileSync("components/ui/toaster.tsx", "utf8");
        expect(toaster).toContain('from "@/hooks/use-toast"');
        const raised = ui.toast({ title: "Validation Error", description: "Please select a registered service center." });
        try {
            const held = renderToStaticMarkup(createElement(function Probe() {
                const { toasts } = hooks.useToast();
                return createElement("p", null, toasts.map((t) => String(t.description)).join("|"));
            }));
            expect(held).toBe("<p>Please select a registered service center.</p>");
        } finally {
            raised.dismiss();
        }
    });
});

// These need clicks and timing to exercise, and the project has no browser test runner. They are read from the
// source instead, so a later edit cannot quietly undo them; they do not prove the behaviour.
describe("wiring pinned from the source", () => {
    const source = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const count = (text: string, part: string) => text.split(part).length - 1;

    it("the details form sets itself up once, apart from the Escape key, and is handed a stable onClose", () => {
        const details = source("components/modals/status-update-details-modal.tsx");
        expect(details).toContain('import { useToast } from "@/hooks/use-toast";');
        expect(details).toContain("}, [companyId, newStatus, serviceId, stockOn, centersOn]);");
        // onClose is a dependency of the Escape listener only.
        expect(details.match(/\}, \[[^\]]*\bonClose\b[^\]]*\]\);/g)).toEqual(["}, [onClose]);"]);
        const rma = source("components/modals/service-details-modal.tsx");
        expect(rma).toContain("const closeDetailsForm = useCallback(() => setShowDetailsModal(null), []);");
        expect(rma).toContain("onClose={closeDetailsForm}");
        expect(rma).toContain("excludedStockIds={stockIdsChosenElsewhere(pendingChanges, showDetailsModal.item.serialNumber)}");
    });

    it("the RMA screen loads the RMA when it opens, and one busy flag holds the picker, Remove, Undo / Reopen and Save All", () => {
        const rma = source("components/modals/service-details-modal.tsx");
        expect(rma).toContain("fetch(`/api/employee/service-requests/${serviceId}`, { signal: controller.signal })");
        expect(rma).toContain("}, [serviceId, reloadCount]);");
        expect(rma).toContain("const service = freshService && freshService.id === listedService.id ? freshService : listedService;");
        expect(rma).toContain("const busy = isSendingOtp || isVerifyingOtp || isUndoing;");
        expect(rma).toContain("disabled={!!awaitingOtpFor || busy}"); // the status picker
        expect(count(rma, "disabled={busy}")).toBe(3); // Remove, the Undo / Reopen toggle, Save All Changes
        expect(rma).toContain('disabled={busy || undoReason.trim() === ""}'); // the confirm button of the reason panel
        expect(rma).toContain("if (isSendingOtp || isVerifyingOtp || awaitingOtpFor) return;");
    });

    it("an entry saved in the editor only loads the RMA again; the dashboard is told when the screen closes", () => {
        const rma = source("components/modals/service-details-modal.tsx");
        const saved = rma.slice(rma.indexOf("const handleEntrySaved = () => {"), rma.indexOf("const removePendingChange"));
        expect(saved).toContain("listOutOfDate.current = true;");
        expect(saved).toContain("reloadService();");
        expect(saved).not.toContain("onStatusUpdate");
        expect(saved).not.toContain("setShowDetailsModal");
        expect(saved).not.toContain("setPendingChanges");
        expect(rma).toContain("onSubmit={handleEntrySaved}");
        expect(rma).toContain("if (listOutOfDate.current) onStatusUpdate();\n    onClose();");
        // Both ways to close the screen by hand: the area around it and the cross.
        expect(count(rma, "onClick={closeScreen}")).toBe(2);
        expect(rma).not.toContain("onClick={onClose} className=\"text-white hover:bg-gray-700\"><X className=\"h-4 w-4\" />");
        // The closing form: the bill follows the loaded RMA, and Escape is left to the editor on top of it.
        expect(rma).toContain("service={service}");
        expect(rma).toContain("onEditEntry={entryEditorRole ? openEntryEditor : undefined}");
        expect(rma).toContain("entryEditorOpen={editingStatusUpdate !== null}");
        expect(rma.indexOf("<EditStatusUpdateModal")).toBeGreaterThan(rma.indexOf("<StatusUpdateDetailsModal"));
        // Held while something is being saved and while the customer's OTP is awaited.
        expect(count(rma, "disabled={entryEditingHeld}")).toBe(2);
    });

    it("the entry editor and Edit RMA open on what the server has now, once", () => {
        const editor = source("components/modals/edit-status-update-modal.tsx");
        expect(editor).toContain("fetch(`/api/employee/service-requests/${serviceId}`, { signal: controller.signal })");
        expect(editor).toContain("}, [serviceId, entryId]);");
        expect(editor).toContain("event.stopImmediatePropagation();");
        expect(editor).toContain("throw new Error(answer.error");
        const latest = source("components/modals/edit-latest-service-request-modal.tsx");
        expect(latest).toContain("}, [serviceId]);");
        for (const dashboard of ["employee-dashboard", "firm-admin-dashboard"]) {
            const text = source(`components/dashboards/${dashboard}.tsx`);
            expect(text).toContain("<EditLatestServiceRequestModal service={editingService} ");
            expect(text).not.toContain("<EditServiceRequestModal");
        }
    });

    it("the challan view reports every change, and both dashboards load the service requests again without resetting the tab", () => {
        const view = source("components/transport-challan-view.tsx");
        // create, edit, delete, send, receive, reverse-receive
        expect(count(view, "onChanged?.()")).toBe(6);
        const admin = source("components/dashboards/firm-admin-dashboard.tsx");
        expect(admin).toContain('<TransportChallanView key={refreshKey} onChanged={() => { if (moduleOn("service-requests")) fetchServiceRequests(); }} />');
        const employee = source("components/dashboards/employee-dashboard.tsx");
        expect(employee).toContain("<TransportChallanView key={refreshKey} onChanged={() => { if (canSee('service-requests')) fetchServiceRequests(); }} />");
    });
});
