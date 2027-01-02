// components/modals/edit-status-update-modal.tsx
"use client"

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { useEntitlements } from "@/components/entitlements/entitlements-provider";
import { useToast } from "@/hooks/use-toast";
import type { ServiceRequest } from "@/lib/types";
import { isLiveUpdate } from "@/lib/utils/service-charges";
import { statusLabel } from "@/lib/utils/service-status-rules";
import { detailKeyLabel } from "@/lib/utils/status-details";
import { buildEntryDetails, entryAmount, openEntry, payerOfEntry, type EntryForm, type OpenedEntry } from "./status-entry-edit";
import {
    CarrierFields,
    DamageFoundTicks,
    HandoverFields,
    RepairLinesEditor,
    ServiceCenterPicker,
    WhoPaysField,
    canInformCustomer,
    informCustomerHint,
    namesHandover,
    rupees,
    type ServiceCenterContact,
} from "./status-form-sections";

interface EditStatusUpdateModalProps {
    serviceId: string;
    /** The history row to edit. Only its id is used: what is edited is the row as the server has it now. */
    statusUpdate: { id: string };
    onClose: () => void;
    /** The entry was saved. The caller closes the editor and loads the RMA again. */
    onSubmit: () => void;
}

const INPUT_CLASS = "bg-gray-700 border-gray-600 text-white";

type Loaded = { opened: OpenedEntry; centers: ServiceCenterContact[] };

/** Edits one history entry. It can be opened on top of the "add status" form, whose bill links to it. */
export function EditStatusUpdateModal({ serviceId, statusUpdate, onClose, onSubmit }: EditStatusUpdateModalProps) {
    const { isModuleOn } = useEntitlements();
    const centersOn = isModuleOn("service-centers");
    const entryId = statusUpdate.id;
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [loadError, setLoadError] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            try {
                // The row on the screen behind can be out of date, and saving replaces the whole entry.
                const response = await fetch(`/api/employee/service-requests/${serviceId}`, { signal: controller.signal });
                const service = await response.json().catch(() => null);
                if (!response.ok || !service) throw new Error(service?.error || "The entry could not be loaded.");
                const entry = ((service as ServiceRequest).statusUpdates || []).find((update) => update.id === entryId);
                if (!entry) throw new Error("This entry is no longer on the service request.");
                if (!isLiveUpdate(entry)) throw new Error("This entry was undone and can no longer be edited.");

                let centers: ServiceCenterContact[] = [];
                if (centersOn && (entry.status === "gone_for_service" || openEntry(service, entry, []).hasCenter)) {
                    try {
                        const res = await fetch("/api/firm-admin/service-contacts", { signal: controller.signal });
                        if (res.ok) centers = await res.json();
                    } catch (error) {
                        // Without the list the stored center is shown as typed, and kept unless it is changed.
                        if (!controller.signal.aborted) console.error("Failed to load service centers", error);
                    }
                }
                if (!controller.signal.aborted) setLoaded({ opened: openEntry(service, entry, centers), centers });
            } catch (error: any) {
                if (!controller.signal.aborted) setLoadError(error?.message || "The entry could not be loaded.");
            }
        };
        load();
        return () => controller.abort();
        // Loaded once per entry: loading it again would drop what has been typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serviceId, entryId]);

    if (loaded) return <EditEntryForm serviceId={serviceId} entryId={entryId} opened={loaded.opened} centers={loaded.centers} centersOn={centersOn} onClose={onClose} onSaved={onSubmit} />;
    return (
        <EditorFrame title="Edit Status Details" onClose={onClose}>
            {loadError ? (
                <div className="space-y-4">
                    <p className="text-sm text-red-400">{loadError}</p>
                    <div className="flex justify-end">
                        <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Close</Button>
                    </div>
                </div>
            ) : (
                <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
            )}
        </EditorFrame>
    );
}

function EditorFrame({ title, description = "Update the information for this status entry.", onClose, children }: { title: string; description?: string; onClose: () => void; children: ReactNode }) {
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // An open list in the form closes first and marks the key as used.
            if (event.key !== "Escape" || event.defaultPrevented) return;
            // Only the editor closes, not the form it was opened from.
            event.stopImmediatePropagation();
            onClose();
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [onClose]);

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <CardHeader className="shrink-0">
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">{title}</CardTitle>
                            <CardDescription className="text-gray-400">{description}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="overflow-y-auto pr-3">{children}</CardContent>
            </Card>
        </div>
    );
}

interface EditEntryFormProps {
    serviceId: string;
    entryId: string;
    opened: OpenedEntry;
    centers: ServiceCenterContact[];
    centersOn: boolean;
    onClose: () => void;
    onSaved: () => void;
}

/** The form for one loaded entry. It is filled in once, when it opens. */
export function EditEntryForm({ serviceId, entryId, opened, centers, centersOn, onClose, onSaved }: EditEntryFormProps) {
    const { toast } = useToast();
    const whatsAppOn = useEntitlements().isModuleOn("whatsapp-notifications");
    const [form, setForm] = useState<EntryForm>(opened.opening);
    const [saving, setSaving] = useState(false);
    const set = (patch: Partial<EntryForm>) => setForm((prev) => ({ ...prev, ...patch }));
    const closeUnlessSaving = () => { if (!saving) onClose(); };

    const payer = payerOfEntry(opened, form);
    const amount = entryAmount(opened, form);
    const handoverRequired = namesHandover(opened.stored);

    const setCustomField = (index: number, patch: { key?: string; value?: string }) =>
        set({ custom: form.custom.map((field, i) => (i === index ? { ...field, ...patch } : field)) });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (saving) return;
        const result = buildEntryDetails(opened, form, centers);
        if (!result.ok) {
            toast({ title: "Validation Error", description: result.error, variant: "destructive" });
            return;
        }
        setSaving(true);
        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}/status/${entryId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ details: result.details }),
            });
            const answer = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(answer.error || answer.message || "The entry could not be saved.");
        } catch (error: any) {
            toast({ title: "Not saved", description: error.message, variant: "destructive" });
            setSaving(false);
            return;
        }
        toast({ title: "Success", description: "The entry is saved. The bill and the delivery challan follow it." });
        onSaved();
    };

    const renderWhoPays = (label: string) => payer.asked && (
        <WhoPaysField
            value={payer.whoPays}
            onChange={(value) => set({ payer: value.chargeTo, payerReason: value.reason })}
            defaultPayer={payer.ctx.defaultPayer}
            hint={payer.hint}
            label={label}
            reasonRequired={payer.reasonRequired}
        />
    );

    const renderWhoPaysAtClose = () => (
        <>
            {renderWhoPays(amount > 0 ? "Who pays for the charges on this entry" : "Who pays")}
            {opened.estimateOnBill && (
                <p className="text-xs text-gray-400">
                    {amount > 0
                        ? "The charges on this entry stand in place of the estimate from intake."
                        : payer.whoPays.chargeTo === "company"
                            ? "The estimate from intake is not on the customer's bill."
                            : "With no charge here the customer is billed the estimate from intake."}
                </p>
            )}
        </>
    );

    const renderText = (key: "notes" | "billDetails" | "finalEstimate" | "chargeNotes", label: string, placeholder = "Optional") => (
        <div className="space-y-2">
            <Label htmlFor={`edit-${key}`} className="text-white">{label}</Label>
            <Input id={`edit-${key}`} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} placeholder={placeholder} className={INPUT_CLASS} />
        </div>
    );

    const renderAmount = (key: "customerPayableCharge" | "otherCharges", label: string) => (
        <div className="space-y-2">
            <Label htmlFor={`edit-${key}`} className="text-white">{label}</Label>
            <Input id={`edit-${key}`} type="number" min="0" step="0.01" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} placeholder="0" className={INPUT_CLASS} />
        </div>
    );

    const renderPayable = (label: string) => opened.shows.payableCharge && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
            {renderAmount("customerPayableCharge", label)}
            {renderText("chargeNotes", "Charge Notes", "e.g., replacement/service charge")}
        </div>
    );

    const renderHandoverNotes = () => opened.shows.handoverNotes && (
        <div className="space-y-2">
            <Label htmlFor="edit-handoverNotes" className="text-white">Handover Note</Label>
            <Textarea id="edit-handoverNotes" value={form.handoverNotes} onChange={(e) => set({ handoverNotes: e.target.value })} placeholder="Optional" className={INPUT_CLASS} />
        </div>
    );

    const renderFormContent = () => {
        switch (opened.kind) {
            case "gone_for_service":
                return (
                    <>
                        <ServiceCenterPicker value={form.serviceCenter} onChange={(serviceCenter) => set({ serviceCenter })} centers={centers} centersOn={centersOn} savesNew={false} title="Sent To Service Center" />
                        <CarrierFields value={form.carrier} onChange={(carrier) => set({ carrier })} direction="outbound" />
                        {renderWhoPays("Who pays the courier / carrying charge")}
                    </>
                );
            case "in_house_repair":
                return (
                    <>
                        <div className="space-y-2">
                            <Label htmlFor="edit-engineerName" className="text-white">Engineer Name *</Label>
                            <Input id="edit-engineerName" value={form.engineerName} onChange={(e) => set({ engineerName: e.target.value })} placeholder="Who repaired the unit?" className={INPUT_CLASS} />
                        </div>
                        <RepairLinesEditor lines={form.lines} onChange={(lines) => set({ lines })} title="Parts used and repair charges" />
                        {renderWhoPays("Who pays for the repair")}
                        <DamageFoundTicks value={form.damage} onChange={(damage) => set({ damage })} unit={opened.unit} />
                        <div className="space-y-2">
                            <Label htmlFor="edit-notes" className="text-white">Note</Label>
                            <Textarea id="edit-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Optional" className={INPUT_CLASS} />
                        </div>
                        {opened.hasCenter && (
                            <>
                                <Separator className="bg-gray-600" />
                                <ServiceCenterPicker value={form.serviceCenter} onChange={(serviceCenter) => set({ serviceCenter })} centers={centers} centersOn={centersOn} savesNew={false} title="Service center on this entry" />
                                <p className="text-xs text-gray-400">An in-house repair needs no service center. To take it off, choose &quot;Manual Entry&quot; and clear the name.</p>
                            </>
                        )}
                    </>
                );
            case "back_from_service": {
                const canInform = canInformCustomer(payer.whoPays.chargeTo, amount);
                return (
                    <>
                        <CarrierFields value={form.carrier} onChange={(carrier) => set({ carrier })} direction="inbound" />
                        <RepairLinesEditor lines={form.lines} onChange={(lines) => set({ lines })} title="Service center repair charges" namePlaceholder="e.g., Fan motor" />
                        {renderText("billDetails", "Service Center Bill Reference", "Optional invoice number or details")}
                        {renderText("finalEstimate", "Note")}
                        {renderWhoPays("Who pays for the repair and the return courier")}
                        <p className="text-sm text-amber-100/80">
                            {payer.whoPays.chargeTo === "company"
                                ? `Borne by company: ${rupees(amount)}. Nothing is added to the customer's bill.`
                                : `On the customer's bill: ${rupees(amount)}`}
                        </p>
                        <div className="space-y-1">
                            <div className="flex items-center space-x-2">
                                <Checkbox
                                    id="edit-inform-customer"
                                    checked={canInform && form.informCustomer}
                                    disabled={!canInform || !whatsAppOn}
                                    onCheckedChange={(checked) => set({ informCustomer: checked === true })}
                                    className="border-gray-400"
                                />
                                <Label htmlFor="edit-inform-customer" className={canInform && whatsAppOn ? "text-white" : "text-gray-500"}>Tell the customer the charges on WhatsApp</Label>
                            </div>
                            <p className="text-xs text-gray-400">
                                {canInform && whatsAppOn ? "Saving here sends nothing. The charges are in the message when you use Resend Notification." : informCustomerHint(payer.whoPays.chargeTo, amount, whatsAppOn)}
                            </p>
                        </div>
                        <DamageFoundTicks value={form.damage} onChange={(damage) => set({ damage })} unit={opened.unit} />
                    </>
                );
            }
            case "closed":
                return (
                    <>
                        <RepairLinesEditor
                            lines={form.lines}
                            onChange={(lines) => set({ lines })}
                            title="Charges added at close"
                            hint="Charges of a repair, a return or a courier are corrected in their own entry."
                            totalLabel="Added at close"
                        />
                        {renderPayable("Additional Payable Charge (Rs.)")}
                        {opened.shows.otherCharges && renderAmount("otherCharges", "Other Charges (Rs.)")}
                        {renderWhoPaysAtClose()}
                        <Separator className="bg-gray-600" />
                        <HandoverFields value={form.handover} onChange={(handover) => set({ handover })} required={handoverRequired} title="Who took the product" />
                        {renderHandoverNotes()}
                    </>
                );
            case "same_day_replacement":
                return (
                    <>
                        <div className="space-y-2">
                            <Label htmlFor="edit-newSerial" className="text-white">New Serial Number{opened.opening.newSerial !== "" ? " *" : ""}</Label>
                            <p className="text-xs text-gray-400">Old Serial No: <span className="font-mono text-gray-300">{opened.serial || "N/A"}</span></p>
                            <Input id="edit-newSerial" value={form.newSerial} onChange={(e) => set({ newSerial: e.target.value })} placeholder="Enter new serial number" className={INPUT_CLASS} />
                        </div>
                        {opened.shows.lines && <RepairLinesEditor lines={form.lines} onChange={(lines) => set({ lines })} title="Charges added at close" totalLabel="Added at close" />}
                        {renderPayable("Charge Incurred / Payable (Rs.)")}
                        {opened.shows.otherCharges && renderAmount("otherCharges", "Other Charges (Rs.)")}
                        {renderWhoPaysAtClose()}
                        <Separator className="bg-gray-600" />
                        <HandoverFields value={form.handover} onChange={(handover) => set({ handover })} required={handoverRequired} title="Who took the replacement" />
                        {renderHandoverNotes()}
                    </>
                );
            case "rejected_for_service":
                return (
                    <>
                        <div className="space-y-2">
                            <Label htmlFor="edit-reason" className="text-white">Reason for Rejection *</Label>
                            <Textarea id="edit-reason" value={form.reason} onChange={(e) => set({ reason: e.target.value })} className={INPUT_CLASS} />
                        </div>
                        <HandoverFields value={form.handover} onChange={(handover) => set({ handover })} required={false} title="Who took the product back" />
                    </>
                );
            default:
                return <p className="text-gray-400 text-center">This entry has no details of its own. You can add custom details below.</p>;
        }
    };

    return (
        <EditorFrame title={`Edit: ${statusLabel(opened.status)}`} description={opened.serial ? `Serial number ${opened.serial}` : undefined} onClose={closeUnlessSaving}>
            <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-4">{renderFormContent()}</div>

                <div className="space-y-4">
                    <h3 className="text-sm font-medium text-white border-b border-gray-700 pb-2">Custom Details</h3>
                    {form.custom.map((field, index) => {
                        // A detail with a plain name of its own keeps that name; only its value is edited.
                        const plainName = field.storedKey ? detailKeyLabel(field.storedKey) : undefined;
                        return (
                            <div key={index} className="flex items-end gap-2">
                                {!plainName && (
                                    <div className="flex-1 space-y-2">
                                        <Label htmlFor={`custom-key-${index}`} className="text-white text-xs">Detail Name</Label>
                                        <Input id={`custom-key-${index}`} value={field.key} onChange={(e) => setCustomField(index, { key: e.target.value })} placeholder="e.g., Part Replaced" className={INPUT_CLASS} />
                                    </div>
                                )}
                                <div className="flex-1 space-y-2">
                                    <Label htmlFor={`custom-value-${index}`} className="text-white text-xs">{plainName ?? "Detail Value"}</Label>
                                    <Input id={`custom-value-${index}`} value={field.value} onChange={(e) => setCustomField(index, { value: e.target.value })} placeholder="e.g., Motherboard" className={INPUT_CLASS} />
                                </div>
                                <Button type="button" variant="destructive" size="icon" aria-label="Remove detail" onClick={() => set({ custom: form.custom.filter((_, i) => i !== index) })}>
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        );
                    })}
                    <Button type="button" variant="outline" className="w-full border-dashed border-gray-600 text-gray-400 hover:bg-gray-700 hover:text-white" onClick={() => set({ custom: [...form.custom, { key: "", value: "" }] })}>
                        <Plus className="h-4 w-4 mr-2" />
                        Add More Details
                    </Button>
                </div>
                <div className="flex justify-end space-x-4 pt-4">
                    <Button type="button" variant="outline" onClick={closeUnlessSaving} disabled={saving} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                    <Button type="submit" disabled={saving} className="bg-red-600 hover:bg-red-700">{saving ? "Saving..." : "Save Changes"}</Button>
                </div>
            </form>
        </EditorFrame>
    );
}
