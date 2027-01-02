// components/modals/status-update-details-modal.tsx
"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2, Loader2, ChevronDown, ChevronUp, History } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { normalizeSerial } from "@/lib/utils";
import { useEntitlements } from "@/components/entitlements/entitlements-provider";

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
    onClose: () => void;
    onSubmit: (details: Record<string, any>) => void;
}

interface OutboundChargeContext {
    docketNumber: string;
    courierName: string;
    outboundCourierCharge: string;
    serviceCenterSource?: 'registered' | 'manual';
    serviceCenterId?: string;
    serviceCenterName?: string;
    serviceCenterPhone?: string;
    serviceCenterAddress?: string;
    updatedAt: string;
}

interface InboundChargeContext {
    inboundDocketNumber: string;
    courierName: string;
    inboundCourierCharge: string;
    serviceChargeOnReturn: string;
    updatedAt: string;
}

/**
 * An item can pick up more than one gone_for_service / back_from_service entry over
 * its life (this app has no separate "revert" action — reverting an item's status is
 * just picking an earlier status again from the dropdown, which appends a fresh entry
 * the same way a forward move does). This finds the most recently recorded values for
 * this item so the form can show them as visible, editable defaults instead of staff
 * re-typing courier/service-center details that haven't changed.
 */
function getLatestOutboundContext(statusUpdates: any[] | undefined, serialNumber: string): OutboundChargeContext | null {
    if (!Array.isArray(statusUpdates)) return null;
    const target = normalizeSerial(serialNumber);
    let best: any = null;
    for (const update of statusUpdates) {
        if (update?.status !== 'gone_for_service') continue;
        const d = update.details || {};
        if (d.reversed === true || d.voided === true) continue;
        if (normalizeSerial(d.item) !== target) continue;
        if (!best || new Date(update.updatedAt).getTime() > new Date(best.updatedAt).getTime()) {
            best = { ...d, updatedAt: update.updatedAt };
        }
    }
    if (!best) return null;
    return {
        docketNumber: best.docketNumber || '',
        courierName: best.courierName || '',
        outboundCourierCharge: best.outboundCourierCharge ? String(best.outboundCourierCharge) : '',
        serviceCenterSource: best.serviceCenterSource,
        serviceCenterId: best.serviceCenterId,
        serviceCenterName: best.serviceCenterName,
        serviceCenterPhone: best.serviceCenterPhone,
        serviceCenterAddress: best.serviceCenterAddress,
        updatedAt: best.updatedAt,
    };
}

function getLatestInboundContext(statusUpdates: any[] | undefined, serialNumber: string): InboundChargeContext | null {
    if (!Array.isArray(statusUpdates)) return null;
    const target = normalizeSerial(serialNumber);
    let best: any = null;
    for (const update of statusUpdates) {
        if (update?.status !== 'back_from_service') continue;
        const d = update.details || {};
        if (d.reversed === true || d.voided === true) continue;
        if (normalizeSerial(d.item) !== target) continue;
        if (!best || new Date(update.updatedAt).getTime() > new Date(best.updatedAt).getTime()) {
            best = { ...d, updatedAt: update.updatedAt };
        }
    }
    if (!best) return null;
    return {
        inboundDocketNumber: best.inboundDocketNumber || best.docketNumber || '',
        courierName: best.courierName || '',
        inboundCourierCharge: best.inboundCourierCharge ? String(best.inboundCourierCharge) : '',
        serviceChargeOnReturn: best.serviceChargeOnReturn ? String(best.serviceChargeOnReturn) : '',
        updatedAt: best.updatedAt,
    };
}

interface StockOption {
    value: string;
    label: string;
    serial: string;
}

/** The stock units that can still be picked: the ones not already chosen for another unit. */
export function withoutChosenStock<T extends { value: string }>(options: T[], chosenIds: string[] | undefined): T[] {
    const chosen = new Set((chosenIds || []).map(String));
    return chosen.size === 0 ? options : options.filter(option => !chosen.has(String(option.value)));
}

interface ServiceCenterContact {
    _id: string;
    name: string;
    phone?: string;
    address?: string;
    email?: string;
}

const createLabel = (key: string) => {
    const result = key.replace(/([A-Z])/g, ' $1');
    return result.charAt(0).toUpperCase() + result.slice(1);
};

const primaryFields: Partial<Record<ServiceStatus, string[]>> = {
    back_from_service: ['billDetails', 'finalEstimate'],
    rejected_for_service: ['reason'],
};

const PAYMENT_MODES = [
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank Transfer" },
    { value: "cheque", label: "Cheque" },
    { value: "other", label: "Other" },
];

export function StatusUpdateDetailsModal({ companyId, serviceId, serialNumber, productId, newStatus, statusUpdates, excludedStockIds, onClose, onSubmit }: StatusUpdateDetailsModalProps) {
    const { toast } = useToast();
    // Cross-module sub-actions (ARCHITECTURE P2.1.4): the stock picker needs Stock, the registered
    // service-center picker needs Service Centers. Off => hidden, manual entry only.
    const { isModuleOn } = useEntitlements();
    const stockOn = isModuleOn("stock");
    const centersOn = isModuleOn("service-centers");
    const [details, setDetails] = useState<Record<string, any>>({});
    const [loading, setLoading] = useState(false);
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);
    const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
    const [visibleDefaultFields, setVisibleDefaultFields] = useState<string[]>([]);
    const [initialLoading, setInitialLoading] = useState(true);
    const [parts, setParts] = useState<{ name: string, cost: string }[]>([{ name: '', cost: '' }]);
    const [replacements, setReplacements] = useState<Record<string, string>>({ [serialNumber]: '' });
    const [rejectionReason, setRejectionReason] = useState("");
    const [handoverNotes, setHandoverNotes] = useState("");
    const [customerPayableCharge, setCustomerPayableCharge] = useState("");
    const [chargeNotes, setChargeNotes] = useState("");
    
    const [resolutionAction, setResolutionAction] = useState<'repaired' | 'replaced'>('repaired');
    const [replacementChoice, setReplacementChoice] = useState<'manual' | 'stock'>('manual');
    const [availableStock, setAvailableStock] = useState<StockOption[]>([]);
    const [isLoadingStock, setIsLoadingStock] = useState(false);
    const [selectedStockId, setSelectedStockId] = useState<string>("");
    const [serviceCenters, setServiceCenters] = useState<ServiceCenterContact[]>([]);
    const [serviceCenterMode, setServiceCenterMode] = useState<'registered' | 'manual'>('registered');
    const [selectedServiceCenterId, setSelectedServiceCenterId] = useState("");
    const [manualServiceCenter, setManualServiceCenter] = useState({ name: "", phone: "", address: "" });
    const [docketNumber, setDocketNumber] = useState("");
    const [courierName, setCourierName] = useState("");
    const [outboundCourierCharge, setOutboundCourierCharge] = useState("");
    const [inboundDocketNumber, setInboundDocketNumber] = useState("");
    const [inboundCourierCharge, setInboundCourierCharge] = useState("");
    const [serviceChargeOnReturn, setServiceChargeOnReturn] = useState("");
    const [returnCourierName, setReturnCourierName] = useState("");
    const [paymentMode, setPaymentMode] = useState("cash");
    const [paymentReference, setPaymentReference] = useState("");
    const [amountCollectedNow, setAmountCollectedNow] = useState("");
    const [showOutboundCourier, setShowOutboundCourier] = useState(false);
    const [showReturnCharges, setShowReturnCharges] = useState(false);
    const [showPaymentCollection, setShowPaymentCollection] = useState(false);
    const [outboundContext, setOutboundContext] = useState<OutboundChargeContext | null>(null);
    const [inboundContext, setInboundContext] = useState<InboundChargeContext | null>(null);

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);
            let initialFields: string[] = [];
            let fetchedSuggestions = false;

            // Whatever was last recorded for this item — shown as visible, editable
            // defaults on the relevant status, and as read-only context everywhere else
            // (e.g. at close time) so staff can see the full charge picture without
            // hunting through history.
            const outCtx = getLatestOutboundContext(statusUpdates, serialNumber);
            const inCtx = getLatestInboundContext(statusUpdates, serialNumber);
            setOutboundContext(outCtx);
            setInboundContext(inCtx);

            if (newStatus === 'gone_for_service' && outCtx) {
                setDocketNumber(outCtx.docketNumber);
                setCourierName(outCtx.courierName);
                setOutboundCourierCharge(outCtx.outboundCourierCharge);
                if (outCtx.docketNumber || outCtx.courierName || outCtx.outboundCourierCharge) {
                    setShowOutboundCourier(true);
                }
            }
            if (newStatus === 'back_from_service' && inCtx) {
                setInboundDocketNumber(inCtx.inboundDocketNumber);
                setReturnCourierName(inCtx.courierName);
                setInboundCourierCharge(inCtx.inboundCourierCharge);
                setServiceChargeOnReturn(inCtx.serviceChargeOnReturn);
                if (inCtx.inboundDocketNumber || inCtx.courierName || inCtx.inboundCourierCharge || inCtx.serviceChargeOnReturn) {
                    setShowReturnCharges(true);
                }
            }

            const isReplacementStatus = newStatus === 'same_day_replacement' || newStatus === 'closed';
            if (isReplacementStatus && stockOn) {
                setIsLoadingStock(true);
                try {
                    // CHANGED: Removed &productId=${productId} to fetch ALL available stock
                    const res = await fetch(`/api/firm-admin/replacement-stock?status=available`);
                    if (res.ok) {
                        const stockData: any[] = await res.json();
                        // CHANGED: Added productName to the label for better clarity since we now show all products
                        const stockOptions = withoutChosenStock(stockData.map(s => ({
                            value: s.id,
                            label: `${s.productName} - ${s.serialNumber}`,
                            serial: s.serialNumber
                        })), excludedStockIds);
                        setAvailableStock(stockOptions);
                        if (stockOptions.length > 0) {
                            setReplacementChoice('stock');
                        }
                    }
                } catch (e) {
                    console.error("Failed to fetch replacement stock", e);
                    toast({ title: "Error", description: "Could not load replacement stock.", variant: "destructive" });
                } finally {
                    setIsLoadingStock(false);
                }
            }

            if ((newStatus === 'gone_for_service' || newStatus === 'in_house_repair') && !centersOn) {
                setServiceCenterMode('manual');
            } else if (newStatus === 'gone_for_service' || newStatus === 'in_house_repair') {
                try {
                    const res = await fetch('/api/firm-admin/service-contacts');
                    if (res.ok) {
                        const contacts: ServiceCenterContact[] = await res.json();
                        setServiceCenters(contacts);
                        if (newStatus === 'gone_for_service' && outCtx?.serviceCenterId && contacts.some(c => c._id === outCtx.serviceCenterId)) {
                            setServiceCenterMode('registered');
                            setSelectedServiceCenterId(outCtx.serviceCenterId);
                        } else if (newStatus === 'gone_for_service' && outCtx?.serviceCenterName) {
                            setServiceCenterMode('manual');
                            setManualServiceCenter({
                                name: outCtx.serviceCenterName,
                                phone: outCtx.serviceCenterPhone || '',
                                address: outCtx.serviceCenterAddress || '',
                            });
                        } else {
                            setServiceCenterMode(contacts.length > 0 ? 'registered' : 'manual');
                        }
                    }
                } catch (error) {
                    console.error("Failed to load service centers", error);
                    setServiceCenterMode('manual');
                }
            }

            if (companyId) {
                try {
                    const response = await fetch(`/api/firm-admin/companies/${companyId}/common-details`);
                    if (response.ok) {
                        const data = await response.json();
                        const statusSuggestions = data[newStatus] || {};
                        const suggestionKeys = Object.keys(statusSuggestions);

                        if (suggestionKeys.length > 0) {
                            const formattedSuggestions: Record<string, string[]> = {};
                            for (const key in statusSuggestions) {
                                const value = statusSuggestions[key];
                                formattedSuggestions[key] = Array.isArray(value) ? value : [value];
                            }
                            setSuggestions(formattedSuggestions);
                            initialFields = suggestionKeys;
                            fetchedSuggestions = true;
                        }
                    }
                } catch (error) {
                    console.error("Failed to fetch suggestions:", error);
                }
            }

            if (!fetchedSuggestions) {
                setSuggestions({});
                initialFields = primaryFields[newStatus] || [];
            }

            setVisibleDefaultFields(initialFields);
            setDetails({});
            setInitialLoading(false);
        };

        setupForm();
        // Set up once per form. The parent re-renders on every toast; listing its props here
        // (onClose, statusUpdates, excludedStockIds) would reset what has been typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [companyId, newStatus, serviceId, stockOn, centersOn]);

    // Escape closes the form. Kept apart from the setup above so a new onClose only re-binds the key.
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const totalAmount = useMemo(() => {
        const partsTotal = parts.reduce((sum, part) => sum + (Number(part.cost) || 0), 0);
        return (partsTotal).toFixed(2);
    }, [parts]);

    const handlePartChange = (index: number, field: 'name' | 'cost', value: string) => {
        const newParts = [...parts];
        newParts[index][field] = value;
        setParts(newParts);
    };

    const addPartField = () => setParts([...parts, { name: '', cost: '' }]);
    const removePartField = (index: number) => setParts(parts.filter((_, i) => i !== index));
    
    const handleManualReplacementChange = (oldSerial: string, newSerial: string) => {
        setReplacements(prev => ({ ...prev, [oldSerial]: newSerial }));
    };

    const handleInputChange = (field: string, value: string | undefined) => {
        setDetails(prev => {
            const newDetails = { ...prev };
            if (value === undefined) {
                delete newDetails[field];
            } else {
                newDetails[field] = value;
            }
            return newDetails;
        });
    };

    const removeDefaultField = (keyToRemove: string) => {
        setVisibleDefaultFields(prev => prev.filter(key => key !== keyToRemove));
        handleInputChange(keyToRemove, undefined);
    };

    const addCustomField = () => setCustomFields([...customFields, { key: '', value: '' }]);
    const handleCustomFieldChange = (index: number, field: 'key' | 'value', value: string) => {
        const newFields = [...customFields];
        newFields[index][field] = value;
        setCustomFields(newFields);
    };
    const removeCustomField = (index: number) => setCustomFields(customFields.filter((_, i) => i !== index));

    const buildServiceCenterDetails = () => {
        if (serviceCenterMode === 'registered') {
            const selected = serviceCenters.find(sc => sc._id === selectedServiceCenterId);
            if (!selected) {
                toast({ title: "Validation Error", description: "Please select a registered service center.", variant: "destructive" });
                return null;
            }

            return {
                serviceCenterSource: 'registered',
                serviceCenterId: selected._id,
                serviceCenterName: selected.name,
                serviceCenterPhone: selected.phone || "",
                serviceCenterAddress: selected.address || "",
                address: selected.address || "",
                engineerName: selected.name,
            };
        }

        if (!manualServiceCenter.name.trim()) {
            toast({ title: "Validation Error", description: "Please enter the service center name.", variant: "destructive" });
            return null;
        }

        return {
            serviceCenterSource: 'manual',
            serviceCenterName: manualServiceCenter.name.trim(),
            serviceCenterPhone: manualServiceCenter.phone.trim(),
            serviceCenterAddress: manualServiceCenter.address.trim(),
            address: manualServiceCenter.address.trim(),
            engineerName: manualServiceCenter.name.trim(),
        };
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        let finalDetails: Record<string, any> = { ...details };

        if (newStatus === 'closed') {
            finalDetails.handoverNotes = handoverNotes;
            finalDetails.resolution = resolutionAction;
            if (resolutionAction === 'repaired') {
                finalDetails.partsAndServices = parts.filter(p => p.name && p.cost);
                finalDetails.totalAmount = totalAmount;
            } else {
                finalDetails.customerPayableCharge = Number(customerPayableCharge || 0);
                finalDetails.chargeNotes = chargeNotes.trim();
                if (replacementChoice === 'stock') {
                    const stockItem = availableStock.find(s => s.value === selectedStockId);
                    if (!selectedStockId || !stockItem) {
                        toast({ title: "Validation Error", description: "Please select a replacement unit from stock.", variant: "destructive" });
                        return;
                    }
                    finalDetails.replacementStockId = selectedStockId;
                    finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serial }];
                } else {
                    if (!replacements[serialNumber]) {
                        toast({ title: "Validation Error", description: "Please enter the new serial number.", variant: "destructive" });
                         return;
                    }
                    finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: replacements[serialNumber] }];
                }
            }
        } else if (newStatus === 'same_day_replacement') {
            finalDetails.customerPayableCharge = Number(customerPayableCharge || 0);
            finalDetails.chargeNotes = chargeNotes.trim();
             if (replacementChoice === 'stock') {
                const stockItem = availableStock.find(s => s.value === selectedStockId);
                if (!selectedStockId || !stockItem) {
                    toast({ title: "Validation Error", description: "Please select a replacement unit from stock.", variant: "destructive" });
                    return;
                }
                finalDetails.replacementStockId = selectedStockId;
                finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serial }];
            } else {
                if (!replacements[serialNumber]) {
                    toast({ title: "Validation Error", description: "Please enter the new serial number.", variant: "destructive" });
                     return;
                }
                finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: replacements[serialNumber] }];
            }
        } else if (newStatus === 'rejected_for_service') {
            finalDetails.reason = rejectionReason;
        } else if (newStatus === 'gone_for_service' || newStatus === 'in_house_repair') {
            const serviceCenterDetails = buildServiceCenterDetails();
            if (!serviceCenterDetails) return;
            finalDetails = {
                ...finalDetails,
                ...serviceCenterDetails,
                ...(newStatus === 'gone_for_service'
                    ? {
                        docketNumber: docketNumber.trim(),
                        courierName: courierName.trim(),
                        outboundCourierCharge: Number(outboundCourierCharge || 0),
                        trackingNumber: docketNumber.trim(),
                    }
                    : {}),
            };
        } else if (newStatus === 'back_from_service') {
            finalDetails = {
                ...finalDetails,
                inboundDocketNumber: inboundDocketNumber.trim(),
                docketNumber: inboundDocketNumber.trim(),
                courierName: returnCourierName.trim(),
                inboundCourierCharge: Number(inboundCourierCharge || 0),
                courierCharge: Number(inboundCourierCharge || 0),
                serviceChargeOnReturn: Number(serviceChargeOnReturn || 0),
                repairCost: Number(serviceChargeOnReturn || 0),
            };
        }

        if (newStatus === 'closed' || newStatus === 'same_day_replacement') {
            if (paymentMode) finalDetails.paymentMode = paymentMode;
            if (paymentReference.trim()) finalDetails.paymentReference = paymentReference.trim();
            if (amountCollectedNow) finalDetails.amountCollectedNow = Number(amountCollectedNow || 0);
        }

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
                <RadioGroup value={replacementChoice} onValueChange={(v) => setReplacementChoice(v as 'manual' | 'stock')} className="flex gap-4">
                    {stockOn && <div className="flex items-center space-x-2"><RadioGroupItem value="stock" id="rep-stock" disabled={availableStock.length === 0} /><Label htmlFor="rep-stock" className="text-white">Select from Stock</Label></div>}
                    <div className="flex items-center space-x-2"><RadioGroupItem value="manual" id="rep-manual" /><Label htmlFor="rep-manual" className="text-white">Manual Entry</Label></div>
                </RadioGroup>

                {isLoadingStock && <div className="flex items-center gap-2 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /><span>Loading available stock...</span></div>}
                
                {replacementChoice === 'stock' ? (
                    availableStock.length > 0 ? (
                        <div className="space-y-2">
                            <Label htmlFor="stock-select" className="text-white">Available Replacement Stock *</Label>
                            <Combobox
                                options={availableStock.map(({ value, label }) => ({ value, label }))}
                                value={selectedStockId}
                                onChange={setSelectedStockId}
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
                        <Input value={replacements[serialNumber]} onChange={(e) => handleManualReplacementChange(serialNumber, e.target.value)} placeholder="Enter new serial number manually" className="bg-gray-700 border-gray-600" required />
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

    const renderChargeRollup = () => {
        if (!outboundContext && !inboundContext) return null;
        const outboundAmt = Number(outboundContext?.outboundCourierCharge || 0);
        const inboundAmt = Number(inboundContext?.inboundCourierCharge || 0);
        const repairAmt = Number(inboundContext?.serviceChargeOnReturn || 0);
        const total = outboundAmt + inboundAmt + repairAmt;
        return (
            <div className="rounded-md border border-gray-700 bg-gray-900/40 p-3 text-xs text-gray-300 space-y-1.5">
                <p className="flex items-center gap-1.5 text-gray-400 font-semibold uppercase tracking-wide text-[11px]">
                    <History className="h-3.5 w-3.5" /> Already Recorded For This Item
                </p>
                {outboundContext && (
                    <p>
                        Dispatch: {outboundContext.courierName || outboundContext.serviceCenterName || 'N/A'}
                        {outboundContext.docketNumber ? ` (docket ${outboundContext.docketNumber})` : ""} — Rs. {outboundAmt.toFixed(2)}
                    </p>
                )}
                {inboundContext && (
                    <p>
                        Return: {inboundContext.courierName || 'N/A'}
                        {inboundContext.inboundDocketNumber ? ` (docket ${inboundContext.inboundDocketNumber})` : ""} — courier Rs. {inboundAmt.toFixed(2)}, repair Rs. {repairAmt.toFixed(2)}
                    </p>
                )}
                <p className="text-gray-200 font-semibold pt-1 border-t border-gray-700">
                    Collectible so far (before this update): Rs. {total.toFixed(2)}
                </p>
            </div>
        );
    };

    const renderServiceCenterPicker = () => {
        const serviceCenterOptions = serviceCenters.map(sc => ({
            value: sc._id,
            label: `${sc.name}${sc.phone ? ` (${sc.phone})` : ""}`
        }));
        const selectedCenter = serviceCenters.find(sc => sc._id === selectedServiceCenterId);
        const handleRegisteredCenterChange = (value: string) => {
            if (serviceCenters.some(sc => sc._id === value)) {
                setSelectedServiceCenterId(value);
                return;
            }

            setManualServiceCenter(prev => ({ ...prev, name: value }));
            setSelectedServiceCenterId("");
            setServiceCenterMode('manual');
        };

        return (
            <div className="space-y-4">
                <Label className="text-white font-semibold">
                    {newStatus === 'gone_for_service' ? 'Send To Service Center' : 'Repairing Service Center'}
                </Label>
                <RadioGroup value={serviceCenterMode} onValueChange={(v) => setServiceCenterMode(v as 'registered' | 'manual')} className="flex flex-col sm:flex-row gap-3">
                    {centersOn && <div className="flex items-center space-x-2">
                        <RadioGroupItem value="registered" id="sc-registered" disabled={serviceCenters.length === 0} />
                        <Label htmlFor="sc-registered" className="text-white">Choose Registered</Label>
                    </div>}
                    <div className="flex items-center space-x-2">
                        <RadioGroupItem value="manual" id="sc-manual" />
                        <Label htmlFor="sc-manual" className="text-white">Manual Entry</Label>
                    </div>
                </RadioGroup>

                {serviceCenterMode === 'registered' ? (
                    <div className="space-y-3">
                        <div className="space-y-2">
                            <Label className="text-white">Registered Service Center *</Label>
                            <Combobox
                                options={serviceCenterOptions}
                                value={selectedServiceCenterId}
                                onChange={handleRegisteredCenterChange}
                                onUnmatchedSubmit={(input) => {
                                    setManualServiceCenter(prev => ({ ...prev, name: input }));
                                    setSelectedServiceCenterId("");
                                    setServiceCenterMode('manual');
                                }}
                                placeholder="Search and select service center..."
                                emptyText="No matching service center found."
                            />
                        </div>
                        {selectedCenter && (
                            <div className="rounded-md border border-gray-700 bg-gray-900/60 p-3 text-xs text-gray-300 space-y-1">
                                <div><span className="text-gray-500">Phone:</span> {selectedCenter.phone || "N/A"}</div>
                                <div><span className="text-gray-500">Address:</span> {selectedCenter.address || "N/A"}</div>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="space-y-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                        <div className="space-y-2">
                            <Label className="text-white">Service Center Name *</Label>
                            <Input value={manualServiceCenter.name} onChange={(e) => setManualServiceCenter(prev => ({ ...prev, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Phone</Label>
                            <Input value={manualServiceCenter.phone} onChange={(e) => setManualServiceCenter(prev => ({ ...prev, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Address</Label>
                            <Textarea value={manualServiceCenter.address} onChange={(e) => setManualServiceCenter(prev => ({ ...prev, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white min-h-[80px]" />
                        </div>
                    </div>
                )}
            </div>
        );
    };

    const renderFormContent = () => {
        if (initialLoading) {
            return <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>;
        }

        switch (newStatus) {
            case 'gone_for_service':
            case 'in_house_repair':
                return (
                    <div className="space-y-4">
                        {renderChargeRollup()}
                        {renderServiceCenterPicker()}
                        {newStatus === 'gone_for_service' && (
                            <div className="space-y-3">
                                <Button
                                    type="button"
                                    variant="outline"
                                    className="w-full justify-between border-gray-600 text-white hover:bg-gray-700"
                                    onClick={() => setShowOutboundCourier((v) => !v)}
                                >
                                    <span>
                                        {showOutboundCourier ? "Hide" : "Add"} Courier / Docket Details
                                        {(docketNumber || courierName || outboundCourierCharge) && !showOutboundCourier
                                            ? " (filled)"
                                            : ""}
                                    </span>
                                    {showOutboundCourier ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                </Button>
                                {showOutboundCourier && (
                                    <div className="space-y-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                                        <Label className="text-white font-semibold">Outbound Courier / Docket</Label>
                                        {outboundContext && (
                                            <p className="text-xs text-blue-300">
                                                Carried forward from the last update for this item — edit any field to record something new.
                                            </p>
                                        )}
                                        <div className="space-y-2">
                                            <Label className="text-white">Docket / Tracking No.</Label>
                                            <Input value={docketNumber} onChange={(e) => setDocketNumber(e.target.value)} placeholder="e.g. DTDC123456" className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Courier Name</Label>
                                            <Input value={courierName} onChange={(e) => setCourierName(e.target.value)} placeholder="e.g. DTDC / BlueDart" className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Outbound Courier Charge (Rs.)</Label>
                                            <Input type="number" min="0" step="0.01" value={outboundCourierCharge} onChange={(e) => setOutboundCourierCharge(e.target.value)} placeholder="Charge to collect from customer" className="bg-gray-700 border-gray-600 text-white" />
                                            <p className="text-xs text-amber-200/80">
                                                Added to the customer&apos;s collectible balance for this RMA.
                                                {Number(outboundCourierCharge || 0) > 0
                                                    ? ` Collectible now: Rs. ${Number(outboundCourierCharge || 0).toFixed(2)}`
                                                    : ""}
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                );
            case 'back_from_service':
                return (
                    <div className="space-y-4">
                        {renderChargeRollup()}
                        <div className="space-y-3">
                            <Button
                                type="button"
                                variant="outline"
                                className="w-full justify-between border-amber-700/50 text-amber-100 hover:bg-amber-950/30"
                                onClick={() => setShowReturnCharges((v) => !v)}
                            >
                                <span>
                                    {showReturnCharges ? "Hide" : "Add"} Return Courier & Charges
                                    {(inboundDocketNumber || returnCourierName || inboundCourierCharge || serviceChargeOnReturn) && !showReturnCharges
                                        ? " (filled)"
                                        : ""}
                                </span>
                                {showReturnCharges ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </Button>
                            {showReturnCharges && (
                                <div className="space-y-3 rounded-md border border-amber-700/50 bg-amber-950/20 p-3">
                                    <Label className="text-amber-200 font-semibold">Return Courier & Amount to Collect</Label>
                                    {inboundContext && (
                                        <p className="text-xs text-blue-300">
                                            Carried forward from the last update for this item — edit any field to record something new.
                                        </p>
                                    )}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <div className="space-y-2">
                                            <Label className="text-white">Return Docket No.</Label>
                                            <Input value={inboundDocketNumber} onChange={(e) => setInboundDocketNumber(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Courier Name</Label>
                                            <Input value={returnCourierName} onChange={(e) => setReturnCourierName(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Courier Charge (Rs.)</Label>
                                            <Input type="number" min="0" step="0.01" value={inboundCourierCharge} onChange={(e) => setInboundCourierCharge(e.target.value)} placeholder="Charge to collect from customer" className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Service Charge from SC (Rs.)</Label>
                                            <Input type="number" min="0" step="0.01" value={serviceChargeOnReturn} onChange={(e) => setServiceChargeOnReturn(e.target.value)} placeholder="Repair / service charge" className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                    </div>
                                    <p className="text-sm text-amber-100/80">
                                        Collectible now: Rs. {(Number(inboundCourierCharge || 0) + Number(serviceChargeOnReturn || 0)).toFixed(2)}
                                    </p>
                                </div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Bill / SC Invoice Details</Label>
                            <Input value={details.billDetails || ""} onChange={(e) => handleInputChange('billDetails', e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Optional invoice notes" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Final Estimate Notes</Label>
                            <Input value={details.finalEstimate || ""} onChange={(e) => handleInputChange('finalEstimate', e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Optional" />
                        </div>
                    </div>
                );
            case 'closed':
                return (
                    <div className="space-y-4">
                        {renderChargeRollup()}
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

                        <div>
                            <Label htmlFor="handoverNotes" className="text-white">Handover Notes *</Label>
                            <Textarea id="handoverNotes" value={handoverNotes} onChange={(e) => setHandoverNotes(e.target.value)} placeholder="e.g., Handed over to customer Ansh Singh." className="bg-gray-700 border-gray-600 text-white" required />
                        </div>

                        {resolutionAction === 'repaired' && (
                            <>
                                <Separator className="bg-gray-600" />
                                <Label className="text-white font-semibold">Parts & Service Charges (if any)</Label>
                                {parts.map((part, index) => (
                                    <div key={index} className="flex items-end gap-2">
                                        <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Part/Service Name</Label><Input value={part.name} onChange={(e) => handlePartChange(index, 'name', e.target.value)} placeholder="e.g., Motherboard" className="bg-gray-700 border-gray-600" /></div>
                                        <div className="w-1/3 space-y-2"><Label className="text-xs text-gray-400">Cost (Rs.)</Label><Input type="number" value={part.cost} onChange={(e) => handlePartChange(index, 'cost', e.target.value)} placeholder="e.g., 2000" className="bg-gray-700 border-gray-600" /></div>
                                        <Button type="button" variant="destructive" size="icon" onClick={() => removePartField(index)}><Trash2 className="h-4 w-4" /></Button>
                                    </div>
                                ))}
                                <Button type="button" variant="outline" size="sm" className="w-full border-dashed" onClick={addPartField}><Plus className="h-4 w-4 mr-2" />Add Part</Button>
                                <div className="flex justify-end items-center gap-4 font-bold text-lg">
                                    <Label className="text-white">Total Amount</Label>
                                    <span className="text-green-400">Rs. {totalAmount}</span>
                                </div>
                            </>
                        )}

                        {resolutionAction === 'replaced' && (
                            <>
                                <Separator className="bg-gray-600" />
                                {renderReplacementUI()}
                            </>
                        )}

                        <Separator className="bg-gray-600" />
                        <div className="space-y-3">
                            <Button
                                type="button"
                                variant="outline"
                                className="w-full justify-between border-green-800/50 text-green-100 hover:bg-green-950/30"
                                onClick={() => setShowPaymentCollection((v) => !v)}
                            >
                                <span>
                                    {showPaymentCollection ? "Hide" : "Record"} Payment Now
                                    {amountCollectedNow && !showPaymentCollection ? " (filled)" : ""}
                                </span>
                                {showPaymentCollection ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </Button>
                            {showPaymentCollection && (
                                <div className="space-y-3 rounded-md border border-green-800/40 bg-green-950/20 p-3">
                                    <Label className="text-green-200 font-semibold">Payment Collection (optional)</Label>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <div className="space-y-2">
                                            <Label className="text-white">Amount Collected (Rs.)</Label>
                                            <Input type="number" min="0" step="0.01" value={amountCollectedNow} onChange={(e) => setAmountCollectedNow(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Payment Mode</Label>
                                            <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full h-10 rounded-md bg-gray-700 border border-gray-600 text-white px-3">
                                                {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                                            </select>
                                        </div>
                                        <div className="space-y-2 md:col-span-2">
                                            <Label className="text-white">Payment Reference</Label>
                                            <Input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder="UPI ref / txn id" className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                );
            case 'same_day_replacement':
                return (
                    <div className="space-y-4">
                        {renderChargeRollup()}
                        {renderReplacementUI()}
                    </div>
                );
            case 'rejected_for_service':
                return (
                    <div>
                        <Label htmlFor="reason" className="text-white">Reason for Rejection *</Label>
                        <Textarea id="reason" value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} placeholder="e.g., Liquid damage, physical damage not covered." className="bg-gray-700 border-gray-600 text-white" required />
                    </div>
                );
            default:
                const fieldWrapper = (key: string, children: React.ReactNode) => {
                    const isPrimary = (primaryFields[newStatus] || []).includes(key);
                    return (
                        <div key={key} className="flex items-end gap-2">
                            <div className="flex-1 space-y-2">{children}</div>
                            {!isPrimary && (
                                <Button type="button" variant="destructive" size="icon" onClick={() => removeDefaultField(key)}>
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            )}
                        </div>
                    );
                };
                if (visibleDefaultFields.length === 0) return <p className="text-gray-400 text-center">You can add custom details for this status update below.</p>;
                return (
                    <div className="space-y-4">
                        {visibleDefaultFields.map(key => {
                            const isSuggestionField = !!suggestions[key];
                            return fieldWrapper(key, <>
                                <Label htmlFor={key} className="text-white">{createLabel(key)} *</Label>
                                {isSuggestionField ? (
                                    <Combobox
                                        value={details[key] || ""}
                                        onChange={(value) => handleInputChange(key, value)}
                                        options={(suggestions[key] || []).map(s => ({ value: s, label: s }))}
                                        placeholder={`Type or select ${createLabel(key).toLowerCase()}`}
                                        emptyText={`No saved ${key}s. Type to add a new one.`}
                                    />
                                ) : (
                                    <Input id={key} value={details[key] || ""} onChange={(e) => handleInputChange(key, e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                )}
                            </>);
                        })}
                    </div>
                );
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
                                disabled={loading || initialLoading}
                                className="bg-red-600 hover:bg-red-700"
                            >
                                {loading ? "Adding..." : "Add Details"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
