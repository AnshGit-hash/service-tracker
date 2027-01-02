// components/modals/status-update-details-modal.tsx
"use client"

import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2, Loader2, ChevronDown, ChevronUp } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { normalizeSerial } from "@/lib/utils";
import { useEntitlements } from "@/components/entitlements/entitlements-provider";
import type { ServiceRequest, ServicedItem } from "@/lib/types";
import { defaultChargeTo, type ChargeTo } from "@/lib/utils/status-details";
import {
    BillForUnit,
    CarrierFields,
    DamageFoundTicks,
    HandoverFields,
    PAYMENT_MODES,
    RepairLinesEditor,
    ServiceCenterPicker,
    WhoPaysField,
    backFromServiceAmount,
    billHasEstimate,
    buildBackFromServiceDetails,
    buildCloseDetails,
    buildGoneForServiceDetails,
    buildInHouseRepairDetails,
    buildRejectedDetails,
    buildReplacementDetails,
    canInformCustomer,
    closingAmount,
    closingAsksWhoPays,
    closingPreviewDetails,
    emptyCarrier,
    emptyHandover,
    emptyPayment,
    emptyReplacementUnit,
    emptyRepairLines,
    emptyServiceCenter,
    estimateLeftOffBill,
    goneForServiceAsksWhoPays,
    inboundPrefill,
    informCustomerHint,
    noDamageFound,
    outboundPrefill,
    readServiceCenter,
    rupees,
    unitBillView,
    unitWithDamageFound,
    whoPaysHint,
    withPendingEntry,
    type BuildResult,
    type CarrierValue,
    type ClosingContext,
    type DamageFoundValue,
    type HandoverValue,
    type PayerContext,
    type PaymentValue,
    type RepairLineValue,
    type ReplacementUnitValue,
    type ServiceCenterContact,
    type ServiceCenterValue,
    type StockOption,
    type WaitingChange,
    type WhoPaysValue,
    withWaitingChanges,
} from "./status-form-sections";

// --- ServiceStatus Type ---
type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "same_day_replacement"
    | "back_from_service"
    | "rejected_for_service"
    | "closed";

interface StatusUpdateDetailsModalProps {
    companyId: string | null;
    serviceId: string;
    serialNumber: string;
    productId: string;
    newStatus: ServiceStatus;
    statusUpdates?: any[];
    /** Replacement stock units already chosen in other pending changes of this RMA; they are not offered again. */
    excludedStockIds?: string[];
    /** Changes picked on the RMA screen and not saved yet: the bill on the closing forms counts the other units' ones. */
    waitingChanges?: WaitingChange[];
    /** The unit the status is for: decides who is suggested to pay, and shows damage already marked. */
    unit?: ServicedItem;
    /** The RMA as loaded now. The bill on the closing forms is worked out from it, so it follows every reload. */
    service?: ServiceRequest;
    /** Opens the entry editor for a history row, on top of this form. Without it the bill has no Edit links. */
    onEditEntry?: (updateId: string) => void;
    /** True while the entry editor is open on top of this form: Escape then does not close this form. */
    entryEditorOpen?: boolean;
    onClose: () => void;
    onSubmit: (details: Record<string, any>) => void;
}

/** The stock units that can still be picked: the ones not already chosen for another unit. */
export function withoutChosenStock<T extends { value: string }>(options: T[], chosenIds: string[] | undefined): T[] {
    const chosen = new Set((chosenIds || []).map(String));
    return chosen.size === 0 ? options : options.filter(option => !chosen.has(String(option.value)));
}

export function StatusUpdateDetailsModal({ companyId, serviceId, serialNumber, newStatus, statusUpdates, excludedStockIds, waitingChanges, unit, service, onEditEntry, entryEditorOpen, onClose, onSubmit }: StatusUpdateDetailsModalProps) {
    const { toast } = useToast();
    // Cross-module sub-actions (ARCHITECTURE P2.1.4): the stock picker needs Stock, the registered
    // service-center picker needs Service Centers. Off => hidden, manual entry only.
    const { isModuleOn } = useEntitlements();
    const stockOn = isModuleOn("stock");
    const centersOn = isModuleOn("service-centers");
    const whatsAppOn = isModuleOn("whatsapp-notifications");
    const [initialLoading, setInitialLoading] = useState(true);
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);

    // Gone for service
    const [serviceCenters, setServiceCenters] = useState<ServiceCenterContact[]>([]);
    const [serviceCenter, setServiceCenter] = useState<ServiceCenterValue>(emptyServiceCenter);
    // Who carries it: out (gone for service) or back (back from service).
    const [carrier, setCarrier] = useState<CarrierValue>(emptyCarrier);
    const [carriedForward, setCarriedForward] = useState<"" | "all" | "carrier">("");
    // Repair lines: in-house repair, back from service, and the extra charges at close.
    const [lines, setLines] = useState<RepairLineValue[]>(emptyRepairLines);
    // Who pays. Null follows the suggestion until the operator picks.
    const [payerChoice, setPayerChoice] = useState<ChargeTo | null>(null);
    const [payerReason, setPayerReason] = useState("");
    const [damage, setDamage] = useState<DamageFoundValue>(noDamageFound);
    // In-house repair
    const [engineerName, setEngineerName] = useState("");
    const [notes, setNotes] = useState("");
    // Back from service
    const [billDetails, setBillDetails] = useState("");
    const [finalEstimate, setFinalEstimate] = useState("");
    const [informCustomer, setInformCustomer] = useState(false);
    // Closed / same day replacement / rejected
    const [resolutionAction, setResolutionAction] = useState<'repaired' | 'replaced'>('repaired');
    const [handoverNotes, setHandoverNotes] = useState("");
    const [replacementUnit, setReplacementUnit] = useState<ReplacementUnitValue>(emptyReplacementUnit);
    const [availableStock, setAvailableStock] = useState<StockOption[]>([]);
    const [isLoadingStock, setIsLoadingStock] = useState(false);
    const [customerPayableCharge, setCustomerPayableCharge] = useState("");
    const [chargeNotes, setChargeNotes] = useState("");
    const [handover, setHandover] = useState<HandoverValue>(emptyHandover);
    const [payment, setPayment] = useState<PaymentValue>(emptyPayment);
    const [showPaymentCollection, setShowPaymentCollection] = useState(false);
    const [rejectionReason, setRejectionReason] = useState("");

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);

            // What was last recorded for this unit is shown as editable defaults, so staff
            // do not re-type a service center or a courier that has not changed.
            const lastDispatch = newStatus === 'gone_for_service' ? outboundPrefill(statusUpdates, serialNumber) : null;
            if (lastDispatch) {
                setCarrier(lastDispatch.carrier);
                setCarriedForward(lastDispatch.chargeCarried ? "all" : "carrier");
            }
            if (newStatus === 'back_from_service') {
                const lastReturn = inboundPrefill(statusUpdates, serialNumber);
                if (lastReturn) {
                    setCarrier(lastReturn.carrier);
                    setLines(lastReturn.lines);
                    setCarriedForward(lastReturn.chargesCarried ? "all" : "carrier");
                }
            }

            const isReplacementStatus = newStatus === 'same_day_replacement' || newStatus === 'closed';
            if (isReplacementStatus && stockOn) {
                setIsLoadingStock(true);
                try {
                    // All available stock, whatever the product: the label names the product.
                    const res = await fetch(`/api/firm-admin/replacement-stock?status=available`);
                    if (res.ok) {
                        const stockData: any[] = await res.json();
                        const stockOptions = withoutChosenStock(stockData.map(s => ({
                            value: s.id,
                            label: `${s.productName} - ${s.serialNumber}`,
                            serial: s.serialNumber
                        })), excludedStockIds);
                        setAvailableStock(stockOptions);
                        if (stockOptions.length > 0) {
                            setReplacementUnit(prev => ({ ...prev, choice: 'stock' }));
                        }
                    }
                } catch (e) {
                    console.error("Failed to fetch replacement stock", e);
                    toast({ title: "Error", description: "Could not load replacement stock.", variant: "destructive" });
                } finally {
                    setIsLoadingStock(false);
                }
            }

            if (newStatus === 'gone_for_service') {
                // The center the unit went to last time, as typed details until the saved centers are loaded.
                const typedLast: ServiceCenterValue = { ...readServiceCenter(lastDispatch?.details), mode: 'manual', selectedId: "" };
                let contacts: ServiceCenterContact[] | null = null;
                if (centersOn) {
                    try {
                        const res = await fetch('/api/firm-admin/service-contacts');
                        if (res.ok) contacts = await res.json();
                    } catch (error) {
                        console.error("Failed to load service centers", error);
                    }
                }
                if (!contacts) {
                    setServiceCenter(typedLast);
                } else {
                    setServiceCenters(contacts);
                    const last = readServiceCenter(lastDispatch?.details, contacts);
                    if (last.mode === 'registered' || last.name) {
                        setServiceCenter(last);
                    } else {
                        setServiceCenter({ ...emptyServiceCenter(), mode: contacts.length > 0 ? 'registered' : 'manual' });
                    }
                }
            }

            setInitialLoading(false);
        };

        setupForm();
        // Set up once per form. The parent re-renders on every toast; listing its props here
        // (onClose, statusUpdates, excludedStockIds) would reset what has been typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [companyId, newStatus, serviceId, stockOn, centersOn]);

    // Escape closes the form. Kept apart from the setup above so a new onClose only re-binds the key.
    // While the entry editor is open on top, Escape is not for this form.
    const entryEditorOpenRef = useRef(false);
    useEffect(() => { entryEditorOpenRef.current = entryEditorOpen === true; }, [entryEditorOpen]);
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // An open search list takes the key first and marks it as used: only the list closes then.
            if (event.key === 'Escape' && !event.defaultPrevented && !entryEditorOpenRef.current) onClose();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    // The unit as the RMA has it now (a reload can bring new damage marks), else as it was handed in.
    const liveUnit = useMemo(() => {
        const target = normalizeSerial(serialNumber);
        for (const product of service?.servicedProducts || []) {
            for (const item of product?.items || []) {
                if (normalizeSerial(item?.serialNumber) === target) return item;
            }
        }
        return unit;
    }, [service, unit, serialNumber]);

    // Damage ticked in this form counts at once: it is marked on the unit when the status is saved.
    const asksDamage = newStatus === 'in_house_repair' || newStatus === 'back_from_service';
    const payerUnit = asksDamage ? unitWithDamageFound(liveUnit, damage) : liveUnit;
    const defaultPayer = defaultChargeTo(payerUnit);
    const payerHint = whoPaysHint(payerUnit);
    const whoPays: WhoPaysValue = { chargeTo: payerChoice ?? defaultPayer, reason: payerReason };
    const setWhoPays = (value: WhoPaysValue) => {
        setPayerChoice(value.chargeTo);
        setPayerReason(value.reason);
    };
    const payerCtx: PayerContext = { mode: "add", defaultPayer };

    // --- The bill on the closing forms ---
    // Worked out on every render from the RMA as it is now, never kept from when the form
    // opened: after an entry is corrected and the RMA reloads, the bill shows the new amounts.
    const isClosing = newStatus === 'closed' || newStatus === 'same_day_replacement';
    const closesAsReplaced = newStatus === 'same_day_replacement' || resolutionAction === 'replaced';
    const billSource = useMemo(
        () => withWaitingChanges(
            service ?? { statusUpdates: statusUpdates || [], servicedProducts: liveUnit ? [{ items: [liveUnit] }] : [] },
            waitingChanges,
            serialNumber
        ),
        [service, statusUpdates, liveUnit, waitingChanges, serialNumber]
    );
    const countsOtherChanges = (waitingChanges || []).some((change) => normalizeSerial(change.serialNumber) !== normalizeSerial(serialNumber));
    const estimateOnBill = useMemo(
        () => isClosing && billHasEstimate(billSource, serialNumber),
        [isClosing, billSource, serialNumber]
    );
    const estimateLeftOff = useMemo(
        () => (isClosing ? estimateLeftOffBill(billSource, serialNumber) : 0),
        [isClosing, billSource, serialNumber]
    );
    const closingCharges = {
        resolution: closesAsReplaced ? 'replaced' as const : 'repaired' as const,
        lines,
        // The payable charge is typed with a replacement only.
        customerPayableCharge: closesAsReplaced ? customerPayableCharge : "",
    };
    const closingCtx: ClosingContext = { ...payerCtx, serialNumber, stockOptions: availableStock, estimateOnBill };
    const amountAtClose = closingAmount(closingCharges);
    const asksWhoPaysAtClose = closingAsksWhoPays(amountAtClose, closingCtx);
    const payerAtClose = whoPays.chargeTo;
    // The bill as it will be once this form is saved: what the earlier entries bill, plus what is added here.
    const buildBill = () => {
        if (!isClosing) return null;
        const adding = closingPreviewDetails(newStatus === 'same_day_replacement' ? 'same_day_replacement' : 'closed', { ...closingCharges, whoPays }, closingCtx);
        return unitBillView(withPendingEntry(billSource, closesAsReplaced ? 'same_day_replacement' : 'closed', adding), serialNumber);
    };
    const bill = buildBill();

    const addCustomField = () => setCustomFields([...customFields, { key: '', value: '' }]);
    const handleCustomFieldChange = (index: number, field: 'key' | 'value', value: string) => {
        setCustomFields(customFields.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
    };
    const removeCustomField = (index: number) => setCustomFields(customFields.filter((_, i) => i !== index));

    /** The details of the new history row, or what is still missing. Built by the same functions the entry editor uses. */
    const buildDetails = (): BuildResult => {
        switch (newStatus) {
            case 'gone_for_service':
                return buildGoneForServiceDetails({ serviceCenter, carrier, whoPays }, { ...payerCtx, centers: serviceCenters });
            case 'in_house_repair':
                return buildInHouseRepairDetails({ engineerName, lines, whoPays, damage, notes }, payerCtx);
            case 'back_from_service':
                return buildBackFromServiceDetails({ carrier, lines, billDetails, finalEstimate, whoPays, informCustomer: informCustomer && whatsAppOn, damage }, payerCtx);
            case 'closed':
                return buildCloseDetails({
                    resolution: resolutionAction,
                    handoverNotes,
                    lines,
                    unit: replacementUnit,
                    customerPayableCharge: closingCharges.customerPayableCharge,
                    chargeNotes: closesAsReplaced ? chargeNotes : "",
                    whoPays,
                    handover,
                    payment,
                }, closingCtx);
            case 'same_day_replacement':
                return buildReplacementDetails({ unit: replacementUnit, customerPayableCharge, chargeNotes, whoPays, handover, payment }, closingCtx);
            case 'rejected_for_service':
                return buildRejectedDetails({ reason: rejectionReason, handover }, { mode: "add" });
            default:
                return { ok: true, details: {} };
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        const result = buildDetails();
        if (!result.ok) {
            toast({ title: "Validation Error", description: result.error, variant: "destructive" });
            return;
        }
        const finalDetails: Record<string, any> = { ...result.details };

        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        // Pass the data back to the parent modal
        onSubmit(finalDetails);
        onClose();
    };

    const renderReplacementUI = () => {
        return (
            <div className="space-y-4">
                <Label className="text-white font-semibold">Replacement Method</Label>
                <RadioGroup value={replacementUnit.choice} onValueChange={(v) => setReplacementUnit(prev => ({ ...prev, choice: v as 'manual' | 'stock' }))} className="flex gap-4">
                    {stockOn && <div className="flex items-center space-x-2"><RadioGroupItem value="stock" id="rep-stock" disabled={availableStock.length === 0} /><Label htmlFor="rep-stock" className="text-white">Select from Stock</Label></div>}
                    <div className="flex items-center space-x-2"><RadioGroupItem value="manual" id="rep-manual" /><Label htmlFor="rep-manual" className="text-white">Manual Entry</Label></div>
                </RadioGroup>

                {isLoadingStock && <div className="flex items-center gap-2 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /><span>Loading available stock...</span></div>}

                {replacementUnit.choice === 'stock' ? (
                    availableStock.length > 0 ? (
                        <div className="space-y-2">
                            <Label htmlFor="stock-select" className="text-white">Available Replacement Stock *</Label>
                            <Combobox
                                options={availableStock.map(({ value, label }) => ({ value, label }))}
                                value={replacementUnit.stockId}
                                onChange={(value) => setReplacementUnit(prev => ({ ...prev, stockId: value }))}
                                onUnmatchedSubmit={() => undefined}
                                placeholder="Search by product or serial number..."
                                emptyText="No matching replacement stock found."
                            />
                            <p className="text-xs text-gray-400">
                                Search by product name or serial number, then pick the exact replacement unit.
                            </p>
                        </div>
                    ) : (
                        !isLoadingStock && <p className="text-xs text-yellow-400">No available replacement stock found.</p>
                    )
                ) : (
                    <div className="space-y-2">
                        <Label className="text-xs text-gray-400">Old Serial No: <span className="font-mono text-gray-300">{serialNumber}</span></Label>
                        <Input value={replacementUnit.newSerial} onChange={(e) => setReplacementUnit(prev => ({ ...prev, newSerial: e.target.value }))} placeholder="Enter new serial number manually" className="bg-gray-700 border-gray-600" required />
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                    <div className="space-y-2">
                        <Label className="text-white">Charge Incurred / Payable (Rs.)</Label>
                        <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={customerPayableCharge}
                            onChange={(e) => setCustomerPayableCharge(e.target.value)}
                            placeholder="0"
                            className="bg-gray-700 border-gray-600 text-white"
                        />
                    </div>
                    <div className="space-y-2">
                        <Label className="text-white">Charge Notes</Label>
                        <Input
                            value={chargeNotes}
                            onChange={(e) => setChargeNotes(e.target.value)}
                            placeholder="e.g., replacement/service charge"
                            className="bg-gray-700 border-gray-600 text-white"
                        />
                    </div>
                </div>
            </div>
        );
    };

    const renderWhoPays = (label?: string) => (
        <WhoPaysField value={whoPays} onChange={setWhoPays} defaultPayer={defaultPayer} hint={payerHint} label={label} />
    );

    /** Who pays for what is added at close. Asked only when there is something to pay for. */
    const renderWhoPaysAtClose = () => {
        if (!asksWhoPaysAtClose) return null;
        return (
            <div className="space-y-2">
                {renderWhoPays(amountAtClose > 0 ? "Who pays for the charges added here" : "Who pays")}
                {amountAtClose === 0 && (
                    <p className="text-xs text-gray-400">
                        {payerAtClose === "company"
                            ? "The estimate from intake is taken off the customer's bill."
                            : "The customer is billed the estimate from intake. Choose \"Company bears it\" to take it off the bill."}
                    </p>
                )}
            </div>
        );
    };

    /** The bill of the unit, and what happens to the estimate from intake when a charge is typed below it. */
    const renderBill = () => {
        if (!bill) return null;
        return (
            <div className="space-y-2">
                <BillForUnit view={bill} onEditEntry={onEditEntry} />
                {countsOtherChanges && (
                    <p className="text-xs text-gray-400">The RMA total and the amount received include the other changes waiting to be saved.</p>
                )}
                {estimateOnBill && amountAtClose > 0 && (
                    <p className="text-xs text-yellow-400">The charge typed below replaces the estimate from intake.</p>
                )}
                {estimateOnBill && amountAtClose === 0 && payerAtClose === "customer" && (
                    <p className="text-xs text-yellow-400">
                        The estimate is billed only while no repair charge is entered. A charge typed below replaces it, so type the full amount.
                    </p>
                )}
                {estimateLeftOff > 0 && amountAtClose === 0 && (
                    <p className="text-xs text-yellow-400">
                        The estimate at intake was {rupees(estimateLeftOff)}. It is not on the bill. If the customer pays for the repair, type the charge below.
                    </p>
                )}
            </div>
        );
    };

    const renderPaymentCollection = () => (
        <div className="space-y-3">
            <Button
                type="button"
                variant="outline"
                className="w-full justify-between border-green-800/50 text-green-100 hover:bg-green-950/30"
                onClick={() => setShowPaymentCollection((v) => !v)}
            >
                <span>
                    {showPaymentCollection ? "Hide" : "Record"} Payment Now
                    {payment.amountCollectedNow && !showPaymentCollection ? " (filled)" : ""}
                </span>
                {showPaymentCollection ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
            {showPaymentCollection && (
                <div className="space-y-3 rounded-md border border-green-800/40 bg-green-950/20 p-3">
                    <Label className="text-green-200 font-semibold">Payment Collection (optional)</Label>
                    {bill && bill.balance !== null && (
                        <p className="text-xs text-green-100/80">Balance to collect: {rupees(bill.balance)}</p>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <Label className="text-white">Amount Collected (Rs.)</Label>
                            <Input type="number" min="0" step="0.01" value={payment.amountCollectedNow} onChange={(e) => setPayment(prev => ({ ...prev, amountCollectedNow: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Payment Mode</Label>
                            <select value={payment.paymentMode} onChange={(e) => setPayment(prev => ({ ...prev, paymentMode: e.target.value }))} className="w-full h-10 rounded-md bg-gray-700 border border-gray-600 text-white px-3">
                                {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                            </select>
                        </div>
                        <div className="space-y-2 md:col-span-2">
                            <Label className="text-white">Payment Reference</Label>
                            <Input value={payment.paymentReference} onChange={(e) => setPayment(prev => ({ ...prev, paymentReference: e.target.value }))} placeholder="UPI ref / txn id" className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );

    const renderFormContent = () => {
        if (initialLoading) {
            return <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>;
        }

        switch (newStatus) {
            case 'gone_for_service':
                return (
                    <div className="space-y-4">
                        <ServiceCenterPicker value={serviceCenter} onChange={setServiceCenter} centers={serviceCenters} centersOn={centersOn} />
                        <CarrierFields
                            value={carrier}
                            onChange={setCarrier}
                            direction="outbound"
                            note={carriedForward === "all"
                                ? "Carried forward from the last time this unit was sent. Change anything that is different now."
                                : carriedForward === "carrier" ? "The carrier is the one used last time. Enter the docket and the charge of this trip." : undefined}
                        />
                        {goneForServiceAsksWhoPays({ carrier }) && renderWhoPays("Who pays the courier / carrying charge")}
                    </div>
                );
            case 'in_house_repair':
                return (
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="engineerName" className="text-white">Engineer Name *</Label>
                            <Input id="engineerName" value={engineerName} onChange={(e) => setEngineerName(e.target.value)} placeholder="Who is repairing the unit?" className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <Separator className="bg-gray-600" />
                        <RepairLinesEditor
                            lines={lines}
                            onChange={setLines}
                            title="Parts used and repair charges"
                            hint="Not known yet? Leave this empty. The parts can be added to this entry when the repair is done."
                        />
                        {renderWhoPays("Who pays for the repair")}
                        <DamageFoundTicks value={damage} onChange={setDamage} unit={liveUnit} />
                        <div className="space-y-2">
                            <Label htmlFor="repairNote" className="text-white">Note</Label>
                            <Textarea id="repairNote" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                    </div>
                );
            case 'back_from_service': {
                const amount = backFromServiceAmount({ carrier, lines });
                const canInform = canInformCustomer(whoPays.chargeTo, amount, whatsAppOn);
                return (
                    <div className="space-y-4">
                        <CarrierFields
                            value={carrier}
                            onChange={setCarrier}
                            direction="inbound"
                            note={carriedForward === "all"
                                ? "Carried forward from the last return of this unit. Change anything that is different now."
                                : carriedForward === "carrier" ? "The carrier is the one used last time. Enter the docket and the charges of this return." : undefined}
                        />
                        <RepairLinesEditor
                            lines={lines}
                            onChange={setLines}
                            title="Service center repair charges"
                            hint="What the service center charged for. Leave it empty when there is no charge."
                            namePlaceholder="e.g., Fan motor"
                        />
                        <div className="space-y-2">
                            <Label className="text-white">Service Center Bill Reference</Label>
                            <Input value={billDetails} onChange={(e) => setBillDetails(e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Optional invoice number or details" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Note</Label>
                            <Input value={finalEstimate} onChange={(e) => setFinalEstimate(e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Optional" />
                        </div>
                        {renderWhoPays("Who pays for the repair and the return courier")}
                        <p className="text-sm text-amber-100/80">
                            {whoPays.chargeTo === "company"
                                ? `Borne by company: ${rupees(amount)}. Nothing is added to the customer's bill.`
                                : `Added to the customer's bill: ${rupees(amount)}`}
                        </p>
                        <div className="space-y-1">
                            <div className="flex items-center space-x-2">
                                <Checkbox
                                    id="inform-customer"
                                    checked={canInform && informCustomer}
                                    disabled={!canInform}
                                    onCheckedChange={(checked) => setInformCustomer(checked === true)}
                                    className="border-gray-400"
                                />
                                <Label htmlFor="inform-customer" className={canInform ? "text-white" : "text-gray-500"}>Tell the customer the charges on WhatsApp</Label>
                            </div>
                            {!canInform && <p className="text-xs text-gray-400">{informCustomerHint(whoPays.chargeTo, amount, whatsAppOn)}</p>}
                        </div>
                        <DamageFoundTicks value={damage} onChange={setDamage} unit={liveUnit} />
                    </div>
                );
            }
            case 'closed':
                return (
                    <div className="space-y-4">
                        {renderBill()}
                        <div>
                            <Label className="text-white mb-2 block">Resolution Type *</Label>
                            <div className="flex gap-2">
                                <Button
                                    type="button"
                                    variant={resolutionAction === 'repaired' ? 'secondary' : 'outline'}
                                    onClick={() => setResolutionAction('repaired')}
                                    className={`flex-1 ${resolutionAction === 'repaired' ? 'bg-blue-600 text-white hover:bg-blue-700' : 'text-gray-300 border-gray-600 hover:bg-gray-700'}`}
                                >
                                    Repaired
                                </Button>
                                <Button
                                    type="button"
                                    variant={resolutionAction === 'replaced' ? 'secondary' : 'outline'}
                                    onClick={() => setResolutionAction('replaced')}
                                    className={`flex-1 ${resolutionAction === 'replaced' ? 'bg-blue-600 text-white hover:bg-blue-700' : 'text-gray-300 border-gray-600 hover:bg-gray-700'}`}
                                >
                                    Replaced
                                </Button>
                            </div>
                        </div>

                        <Separator className="bg-gray-600" />

                        {resolutionAction === 'repaired' && (
                            <RepairLinesEditor
                                lines={lines}
                                onChange={setLines}
                                title="Extra charges at close (if any)"
                                hint={estimateOnBill
                                    ? "Type the full repair charge here. It replaces the estimate from intake."
                                    : "Only what is not on the bill above. Amounts already on the bill are not typed again."}
                                totalLabel="Added at close"
                            />
                        )}

                        {resolutionAction === 'replaced' && renderReplacementUI()}

                        {renderWhoPaysAtClose()}

                        <Separator className="bg-gray-600" />

                        <HandoverFields value={handover} onChange={setHandover} />
                        <div>
                            <Label htmlFor="handoverNotes" className="text-white">Handover Note</Label>
                            <Textarea id="handoverNotes" value={handoverNotes} onChange={(e) => setHandoverNotes(e.target.value)} placeholder="Optional, e.g. accessories returned with the unit." className="bg-gray-700 border-gray-600 text-white" />
                        </div>

                        <Separator className="bg-gray-600" />
                        {renderPaymentCollection()}
                    </div>
                );
            case 'same_day_replacement':
                return (
                    <div className="space-y-4">
                        {renderBill()}
                        {renderReplacementUI()}
                        {renderWhoPaysAtClose()}
                        <Separator className="bg-gray-600" />
                        <HandoverFields value={handover} onChange={setHandover} title="Who is taking the replacement" />
                        <Separator className="bg-gray-600" />
                        {renderPaymentCollection()}
                    </div>
                );
            case 'rejected_for_service':
                return (
                    <div className="space-y-4">
                        <div>
                            <Label htmlFor="reason" className="text-white">Reason for Rejection *</Label>
                            <Textarea id="reason" value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} placeholder="e.g., Liquid damage, physical damage not covered." className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <HandoverFields value={handover} onChange={setHandover} required={false} title="Who is taking the product back" />
                    </div>
                );
            default:
                // No status that can be picked comes here; custom details can still be added below.
                return <p className="text-gray-400 text-center">You can add custom details for this status update below.</p>;
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Add Status Details</CardTitle>
                            <CardDescription className="text-gray-400">Please provide the following information.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="overflow-y-auto">
                    <form onSubmit={handleSubmit} className="space-y-6">
                        {renderFormContent()}
                        <div className="space-y-4">
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-gray-600"></span></div>
                                <div className="relative flex justify-center text-xs uppercase"><span className="bg-gray-800 px-2 text-gray-400">Or Add Custom Details</span></div>
                            </div>
                            {customFields.map((field, index) => (
                                <div key={index} className="flex items-end gap-2">
                                    <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Detail Name</Label><Input value={field.key} onChange={(e) => handleCustomFieldChange(index, 'key', e.target.value)} placeholder="e.g., Part Replaced" className="bg-gray-700 border-gray-600" /></div>
                                    <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Detail Value</Label><Input value={field.value} onChange={(e) => handleCustomFieldChange(index, 'value', e.target.value)} placeholder="e.g., Motherboard" className="bg-gray-700 border-gray-600" /></div>
                                    <Button type="button" variant="destructive" size="icon" onClick={() => removeCustomField(index)}><Trash2 className="h-4 w-4" /></Button>
                                </div>
                            ))}
                            <Button type="button" variant="outline" className="w-full border-dashed" onClick={addCustomField}><Plus className="h-4 w-4 mr-2" />Add Custom Detail</Button>
                        </div>
                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button
                                type="submit"
                                disabled={initialLoading}
                                className="bg-red-600 hover:bg-red-700"
                            >
                                Add Details
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
