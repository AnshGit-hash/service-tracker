"use client"

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, Edit, Save, XCircle, History } from "lucide-react";
import { computeInWarranty, formatDateDisplay } from "@/lib/utils";
import { DAMAGE_TICKS_HINT } from "@/lib/utils/intake-damage";
import { isFlagSet } from "@/lib/utils/service-charges";
import { damageLabel } from "@/lib/utils/status-details";
import { SerialHistoryModal } from "@/components/modals/serial-history-modal";
import { SerialAnchorDate } from "@/components/serial-anchor/serial-anchor-date";
import { anchorIsEnforced, anchorLocksDate, validatePurchaseDate, type SerialAnchorView } from "@/hooks/use-serial-anchor";

// --- Interfaces ---
interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
    waterDamage?: boolean;
    physicalDamage?: boolean;
    previousSerialNumber?: string; // serial as loaded from the server (edit screen); sent back so a serial correction keeps the item's state
    purchaseDateSource?: string; // set by the server: first_registration | anchor | inherited | dated_later | typed
}

interface ServicedProduct {
    clientId: string;
    productId: string;
    productName: string;
    modelNo: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    baseServiceCharge: number;
}

interface Company {
    id: string;
    name: string;
}

interface ReplacementHistoryHop {
    rmaCode: string;
    contactName: string;
    eventDate: string;
    fromSerial: string;
    toSerial: string;
    fromPurchaseDate: string | null;
}

interface ReplacementLineage {
    hasHistory: boolean;
    history: ReplacementHistoryHop[];
    sameCustomer: {
        issuedAt: string;
        rmaCode: string;
        oldSerialNumber: string;
        originalPurchaseDate: string | null;
        originalRmaCode: string;
        source?: 'rma' | 'on_site';
        originalSource?: 'rma' | 'on_site';
    } | null;
    anchor?: SerialAnchorView | null; // absent when purchase-date locking is off
}

interface InstallationLineage {
    installed: boolean;
    installationCode?: string;
    installationDate?: string | null;
    warrantyMonths?: number;
    inWarranty?: boolean;
}

const PURCHASE_SOURCE_LABEL: Record<string, string> = {
    first_registration: 'first registered',
    anchor: 'saved date',
    inherited: 'inherited from replaced unit',
    dated_later: 'dated later',
};

interface UnitDamageTicksProps {
    idPrefix: string; // must differ for every unit on the screen, so a label ticks its own box
    unit: { waterDamage?: unknown; physicalDamage?: unknown };
    onChange: (field: 'waterDamage' | 'physicalDamage', value: boolean) => void;
    children?: ReactNode; // the "In Warranty" tick, kept first on the same line
}

/** One unit's ticks on one line: "In Warranty" (passed in), Water damage, Physical damage, with the hint under them. Used by this card and by the add-product form. */
export function UnitDamageTicks({ idPrefix, unit, onChange, children }: UnitDamageTicksProps) {
    return (
        <div className="space-y-1 md:col-span-2">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                {children}
                <div className="flex items-center space-x-2">
                    <Checkbox id={`${idPrefix}-water-damage`} checked={isFlagSet(unit.waterDamage)} onCheckedChange={(checked) => onChange('waterDamage', Boolean(checked))} />
                    <Label htmlFor={`${idPrefix}-water-damage`} className="text-white text-xs">Water damage</Label>
                </div>
                <div className="flex items-center space-x-2">
                    <Checkbox id={`${idPrefix}-physical-damage`} checked={isFlagSet(unit.physicalDamage)} onCheckedChange={(checked) => onChange('physicalDamage', Boolean(checked))} />
                    <Label htmlFor={`${idPrefix}-physical-damage`} className="text-white text-xs">Physical damage</Label>
                </div>
            </div>
            <p className="text-xs text-gray-400">{DAMAGE_TICKS_HINT}</p>
        </div>
    );
}

interface ServicedProductCardProps {
    product: ServicedProduct;
    allCompanies: Company[]; // <-- NEW PROP
    warrantyMonths?: number; // Product's warranty period, used to suggest In/Out of Warranty
    contactId?: string; // Customer this RMA belongs to — scopes warranty-date inheritance to their own history
    jobId?: string; // The saved RMA being edited (edit screen only), so the server can say whether this job may still fix the date
    onUpdate: (clientId: string, updatedProduct: ServicedProduct) => void;
    onRemove: (clientId: string) => void;
}

export function ServicedProductCard({ product, allCompanies, warrantyMonths, contactId, jobId, onUpdate, onRemove }: ServicedProductCardProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [editState, setEditState] = useState(product);
    const [lineageByIndex, setLineageByIndex] = useState<Record<number, ReplacementLineage | null>>({});
    const [lineageLoadingIndex, setLineageLoadingIndex] = useState<number | null>(null);
    const [lineageCheckedSerial, setLineageCheckedSerial] = useState<Record<number, string>>({});
    const [historyModalIndex, setHistoryModalIndex] = useState<number | null>(null);
    const [installLineageByIndex, setInstallLineageByIndex] = useState<Record<number, InstallationLineage | null>>({});
    const [anchorByIndex, setAnchorByIndex] = useState<Record<number, SerialAnchorView | null>>({});
    const [saveError, setSaveError] = useState<string | null>(null);
    const [anchorTick, setAnchorTick] = useState(0); // bumped after an admin corrects a date, to reload every item's anchor

    const handleQuantityChange = (qty: number) => {
        const newQuantity = Math.max(1, qty);
        const oldQuantity = editState.items.length;
        let newItems = [...editState.items];

        if (newQuantity > oldQuantity) {
            const diff = newQuantity - oldQuantity;
            const blankItems = Array(diff).fill({
                serialNumber: '',
                problemDescription: '',
                purchaseDate: '',
                inWarranty: true,
                serviceCharge: 0,
                waterDamage: false,
                physicalDamage: false
            });
            newItems.push(...blankItems);
        } else if (newQuantity < oldQuantity) {
            newItems = newItems.slice(0, newQuantity);
        }
        setEditState(prev => ({ ...prev, quantity: newQuantity, items: newItems }));
    };

    const handleItemChange = (index: number, field: keyof ServicedItem, value: string | boolean) => {
        // Functional update: several items can be filled in by the purchase-date lock in the same render.
        setEditState(prev => {
            const newItems = [...prev.items];
            const updatedItem = { ...newItems[index], [field]: value };

            if (field === 'inWarranty') {
                updatedItem.serviceCharge = !value ? prev.baseServiceCharge : 0;
            }

            // Suggest In/Out of Warranty from the purchase date + this product's warranty
            // period. Staff can still flip the checkbox manually afterward — this only
            // changes the default, same as it already does for the checkbox itself above.
            if (field === 'purchaseDate') {
                const suggestedInWarranty = computeInWarranty(value as string, warrantyMonths);
                updatedItem.inWarranty = suggestedInWarranty;
                updatedItem.serviceCharge = !suggestedInWarranty ? prev.baseServiceCharge : 0;
            }

            newItems[index] = updatedItem;
            return { ...prev, items: newItems };
        });
    };

    // Locked-date autofill: set ONLY the purchase date. Never recompute inWarranty or serviceCharge (WS-CR-003).
    const setItemPurchaseDateOnly = (index: number, value: string) => {
        setEditState(prev => {
            const newItems = [...prev.items];
            if (!newItems[index]) return prev;
            newItems[index] = { ...newItems[index], purchaseDate: value };
            return { ...prev, items: newItems };
        });
    };

    // A same-day-replaced unit's serial only ever shows up inside a past
    // statusUpdate's `replacements[].newSerial` — never as an item's own serial —
    // so if this serial was ever issued that way, surface where it came from and
    // what purchase date its warranty should actually be judged against.
    const checkReplacementLineage = async (index: number, rawSerial: string, force = false) => {
        const serial = rawSerial.trim();
        if (!serial) {
            setLineageByIndex(prev => ({ ...prev, [index]: null }));
            return;
        }
        if (!force && lineageCheckedSerial[index] === serial) return;

        setLineageLoadingIndex(index);
        try {
            const params = new URLSearchParams({ serialNumber: serial });
            if (contactId) params.set('contactId', contactId);
            const res = await fetch(`/api/firm-admin/service-requests/replacement-lineage?${params.toString()}`);
            const data = res.ok ? await res.json() : null;
            setLineageByIndex(prev => ({ ...prev, [index]: data }));
        } catch {
            setLineageByIndex(prev => ({ ...prev, [index]: null }));
        } finally {
            setLineageCheckedSerial(prev => ({ ...prev, [index]: serial }));
            setLineageLoadingIndex(current => (current === index ? null : current));
        }
    };

    const applyInheritedPurchaseDate = (index: number) => {
        const originalPurchaseDate = lineageByIndex[index]?.sameCustomer?.originalPurchaseDate;
        if (!originalPurchaseDate) return;
        const dateStr = new Date(originalPurchaseDate).toISOString().slice(0, 10);
        handleItemChange(index, 'purchaseDate', dateStr);
    };

    // Separate from replacement lineage — this checks whether we installed this
    // exact serial ourselves, which carries its own exclusive 3-year warranty
    // clock (never the product's own catalog warranty).
    const checkInstallationLineage = async (index: number, rawSerial: string) => {
        const serial = rawSerial.trim();
        if (!serial) {
            setInstallLineageByIndex(prev => ({ ...prev, [index]: null }));
            return;
        }
        try {
            const params = new URLSearchParams({ serialNumber: serial });
            const res = await fetch(`/api/firm-admin/service-requests/installation-lineage?${params.toString()}`);
            const data = res.ok ? await res.json() : null;
            setInstallLineageByIndex(prev => ({ ...prev, [index]: data }));
        } catch {
            setInstallLineageByIndex(prev => ({ ...prev, [index]: null }));
        }
    };

    // Applies the installation date AND the correct in-warranty state in one shot
    // — the in-warranty flag here must come from the 3-year installation-warranty
    // calculation, not this product's own warranty period.
    const applyInstallationDate = (index: number) => {
        const lineage = installLineageByIndex[index];
        if (!lineage?.installationDate) return;
        const dateStr = new Date(lineage.installationDate).toISOString().slice(0, 10);
        const newItems = [...editState.items];
        newItems[index] = { ...newItems[index], purchaseDate: dateStr, inWarranty: !!lineage.inWarranty };
        setEditState(prev => ({ ...prev, items: newItems }));
    };

    const handleCompanyChange = (companyId: string) => {
        const selectedCompany = allCompanies.find(c => c.id === companyId);
        if (selectedCompany) {
            setEditState(prev => ({
                ...prev,
                companyId: selectedCompany.id,
                companyName: selectedCompany.name
            }));
        }
    };

    const handleSave = () => {
        const badDate = editState.items.map((item, i) => ({ i, err: validatePurchaseDate(item.purchaseDate, anchorByIndex[i]?.mode) })).find(x => x.err);
        if (badDate) {
            setSaveError(`Item ${badDate.i + 1}: ${badDate.err}`);
            return;
        }
        setSaveError(null);
        onUpdate(product.clientId, editState);
        setIsEditing(false);
    };

    const handleCancel = () => {
        setSaveError(null);
        setEditState(product);
        setIsEditing(false);
    };

    if (!isEditing) {
        return (
            <div className="bg-gray-700/50 p-3 rounded-lg border border-gray-600">
                <div className="flex justify-between items-start">
                    <div>
                        <p className="font-semibold text-white">{product.productName} - {product.modelNo}</p>
                        <p className="text-sm text-gray-400">{product.companyName}</p>
                        <p className="text-xs text-gray-400 mt-2">Qty: {product.quantity}</p>
                        <div className="mt-2 space-y-2 text-xs">
                            {product.items.map((item, index) => (
                                <div key={index} className="text-gray-300 border-t border-gray-600/50 pt-1">
                                    <p><span className="font-medium text-gray-200">SN:</span> {item.serialNumber || 'N/A'}</p>
                                    <p><span className="font-medium text-gray-200">Problem:</span> {item.problemDescription || 'No description'}</p>
                                    <p>
                                        <span className="font-medium text-gray-200">Purchased:</span> {item.purchaseDate || 'N/A'}{item.purchaseDateSource && item.purchaseDateSource !== 'typed' && <span className="text-blue-300"> [{PURCHASE_SOURCE_LABEL[item.purchaseDateSource] || item.purchaseDateSource}]</span>} (<span className={item.inWarranty ? 'text-green-400' : 'text-yellow-400'}>{item.inWarranty ? 'In Warranty' : 'Out of Warranty'}</span>)
                                        {item.serviceCharge > 0 && (
                                            <span className="text-yellow-400 ml-2">(Charge: ₹{item.serviceCharge})</span>
                                        )}
                                    </p>
                                    {damageLabel(item) && (
                                        <p className="text-amber-300">{damageLabel(item)} marked. Charges may apply.</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="flex gap-1">
                        <Button type="button" variant="ghost" size="icon" className="text-gray-400 hover:text-white" onClick={() => setIsEditing(true)}><Edit className="h-4 w-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => onRemove(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-gray-700/80 p-4 rounded-lg border border-red-500 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Product Name & Model (Read-Only for now, or you can make them editable if needed) */}
                <div>
                     <Label className="text-white text-xs">Product Details</Label>
                     <p className="font-semibold text-white mt-1">{product.productName} - {product.modelNo}</p>
                </div>
                
                {/* NEW: Editable Company Selection */}
                <div className="space-y-2">
                    <Label className="text-white text-xs">Company *</Label>
                    <Select value={editState.companyId} onValueChange={handleCompanyChange}>
                        <SelectTrigger className="bg-gray-800 border-gray-600 text-white h-9">
                            <SelectValue placeholder="Select Company" />
                        </SelectTrigger>
                        <SelectContent className="bg-gray-700 border-gray-600 text-white">
                            {allCompanies.map((company) => (
                                <SelectItem key={company.id} value={company.id}>
                                    {company.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            </div>

            <div className="space-y-2">
                <Label className="text-white text-xs">Quantity *</Label>
                <Input type="number" min="1" value={editState.quantity} onChange={(e) => handleQuantityChange(Number(e.target.value))} className="bg-gray-800 border-gray-600 text-white w-24" required />
            </div>

            <div className="space-y-3">
                <Label className="text-white text-xs">Item Details *</Label>
                {editState.items.map((item, index) => (
                    <div key={index} className="space-y-3 p-3 bg-gray-900/50 rounded-md border border-gray-700">
                        <div className="flex justify-between items-center">
                            <p className="text-sm font-semibold text-white">Item {index + 1}</p>
                            {item.serviceCharge > 0 && (
                                <p className="text-sm font-semibold text-yellow-400">Charge: ₹{item.serviceCharge}</p>
                            )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2 md:col-span-2">
                                <Label htmlFor={`edit-serial-${index}`} className="text-white text-xs">Serial Number</Label>
                                <Input
                                    id={`edit-serial-${index}`}
                                    value={item.serialNumber}
                                    onChange={(e) => handleItemChange(index, 'serialNumber', e.target.value)}
                                    onBlur={(e) => { checkReplacementLineage(index, e.target.value); checkInstallationLineage(index, e.target.value); }}
                                    placeholder={`Serial Number ${index + 1}`}
                                    className="bg-gray-800 border-gray-600 text-white"
                                    required
                                />
                                {lineageLoadingIndex === index && (
                                    <p className="text-xs text-gray-400">Checking replacement history…</p>
                                )}
                                {lineageByIndex[index]?.hasHistory && (
                                    <div className="rounded-md border border-amber-600/50 bg-amber-950/30 p-2 text-xs text-amber-100 space-y-1.5">
                                        <p className="flex items-start gap-1.5">
                                            <History className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                            <span>
                                                {lineageByIndex[index]!.sameCustomer ? (
                                                    <>
                                                        This unit was issued as a replacement on {formatDateDisplay(lineageByIndex[index]!.sameCustomer!.issuedAt)} under {lineageByIndex[index]!.sameCustomer!.source === "on_site" ? "on-site job" : "RMA"}{" "}
                                                        <span className="font-mono">{lineageByIndex[index]!.sameCustomer!.rmaCode}</span>.
                                                        {lineageByIndex[index]!.sameCustomer!.originalPurchaseDate && (
                                                            <> Original purchase date: <span className="font-semibold">{formatDateDisplay(lineageByIndex[index]!.sameCustomer!.originalPurchaseDate!)}</span> ({lineageByIndex[index]!.sameCustomer!.originalSource === "on_site" ? "on-site job" : "RMA"}{" "}
                                                            <span className="font-mono">{lineageByIndex[index]!.sameCustomer!.originalRmaCode}</span>).</>
                                                        )}
                                                    </>
                                                ) : (
                                                    <>This serial has prior service history under a different account.</>
                                                )}
                                            </span>
                                        </p>
                                        <div className="flex gap-2">
                                            {lineageByIndex[index]!.sameCustomer?.originalPurchaseDate && !anchorIsEnforced(lineageByIndex[index]!.anchor ?? anchorByIndex[index]) && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-7 text-xs border-amber-500 text-amber-100 hover:bg-amber-900/40"
                                                    onClick={() => applyInheritedPurchaseDate(index)}
                                                >
                                                    Use this purchase date
                                                </Button>
                                            )}
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-7 text-xs border-amber-500 text-amber-100 hover:bg-amber-900/40"
                                                onClick={() => setHistoryModalIndex(index)}
                                            >
                                                View History
                                            </Button>
                                        </div>
                                    </div>
                                )}
                                {installLineageByIndex[index]?.installed && !anchorLocksDate(anchorByIndex[index]) && (
                                    <div className="rounded-md border border-emerald-600/50 bg-emerald-950/30 p-2 text-xs text-emerald-100 space-y-1.5">
                                        <p className="flex items-start gap-1.5">
                                            <History className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                            <span>
                                                We installed this unit on {formatDateDisplay(installLineageByIndex[index]!.installationDate!)} (installation {installLineageByIndex[index]!.installationCode}) —
                                                exclusive {installLineageByIndex[index]!.warrantyMonths}-month installation warranty, currently{" "}
                                                <span className="font-semibold">{installLineageByIndex[index]!.inWarranty ? "in warranty" : "out of warranty"}</span>.
                                            </span>
                                        </p>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-7 text-xs border-emerald-500 text-emerald-100 hover:bg-emerald-900/40"
                                            onClick={() => applyInstallationDate(index)}
                                        >
                                            Use installation date
                                        </Button>
                                    </div>
                                )}
                            </div>
                            <SerialAnchorDate
                                id={`edit-purchaseDate-${index}`}
                                serial={item.serialNumber}
                                companyId={editState.companyId}
                                jobKind="rma"
                                jobId={jobId}
                                refreshToken={anchorTick}
                                value={item.purchaseDate}
                                onChange={(v) => handleItemChange(index, 'purchaseDate', v)}
                                onAutofill={(v) => setItemPurchaseDateOnly(index, v)}
                                onAnchor={(a) => setAnchorByIndex(prev => (prev[index] === a ? prev : { ...prev, [index]: a }))}
                                requiredAlways
                            />
                            <div className="space-y-2 md:col-span-2">
                                <Label htmlFor={`edit-problem-${index}`} className="text-white text-xs">Problem Description</Label>
                                <Textarea id={`edit-problem-${index}`} value={item.problemDescription} onChange={(e) => handleItemChange(index, 'problemDescription', e.target.value)} placeholder={`Problem for SN ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" rows={2} required />
                            </div>
                            <UnitDamageTicks idPrefix={`edit-${product.clientId}-${index}`} unit={item} onChange={(field, value) => handleItemChange(index, field, value)}>
                                <div className="flex items-center space-x-2">
                                    <Checkbox id={`edit-warranty-${index}`} checked={item.inWarranty} onCheckedChange={(checked) => handleItemChange(index, 'inWarranty', Boolean(checked))} />
                                    <Label htmlFor={`edit-warranty-${index}`} className="text-white text-xs">In Warranty</Label>
                                </div>
                            </UnitDamageTicks>
                        </div>
                    </div>
                ))}
            </div>
            {saveError && <p role="alert" className="text-sm text-red-300">{saveError}</p>}
            <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={handleCancel}><XCircle className="h-4 w-4 mr-2" />Cancel</Button>
                <Button type="button" onClick={handleSave} className="bg-green-600 hover:bg-green-700"><Save className="h-4 w-4 mr-2" />Save Changes</Button>
            </div>
            {historyModalIndex !== null && (
                <SerialHistoryModal
                    serialNumber={editState.items[historyModalIndex]?.serialNumber || ''}
                    hops={lineageByIndex[historyModalIndex]?.history || []}
                    anchor={lineageByIndex[historyModalIndex]?.anchor ?? anchorByIndex[historyModalIndex] ?? null}
                    onAnchorCorrected={() => { setAnchorTick(t => t + 1); checkReplacementLineage(historyModalIndex, editState.items[historyModalIndex]?.serialNumber || '', true); }}
                    onClose={() => setHistoryModalIndex(null)}
                />
            )}
        </div>
    );
}