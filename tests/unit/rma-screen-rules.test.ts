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
