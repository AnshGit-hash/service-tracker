// components/modals/status-update-details-modal.tsx
"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2, Loader2, Send } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";

// --- UPDATED: Complete ServiceStatus Type ---
type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "same_day_replacement"
    | "back_from_service"
    | "rejected_for_service"
    | "closed"
    | "on_site_scheduled"
    | "on_site_requires_parts"
    | "on_site_resolved";

interface StatusUpdateDetailsModalProps {
    companyId: string | null;
    serviceId: string;
    serialNumber: string;
    productId: string;
    newStatus: ServiceStatus;
    onClose: () => void;
    onSubmit: (details: Record<string, any>) => void;
}

interface StockOption {
    value: string;
    label: string;
    serial: string;
}

const createLabel = (key: string) => {
    const result = key.replace(/([A-Z])/g, ' $1');
    return result.charAt(0).toUpperCase() + result.slice(1);
};

const primaryFields: Partial<Record<ServiceStatus, string[]>> = {
    gone_for_service: ['address'],
    in_house_repair: ['engineerName'],
    back_from_service: ['billDetails', 'finalEstimate'],
    rejected_for_service: ['reason'],
    on_site_requires_parts: ['notes'],
};

const terminalStatusesForOtp: ServiceStatus[] = ["closed", "on_site_resolved", "same_day_replacement"];

export function StatusUpdateDetailsModal({ companyId, serviceId, serialNumber, productId, newStatus, onClose, onSubmit }: StatusUpdateDetailsModalProps) {
    const { toast } = useToast();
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
    
    const [resolutionAction, setResolutionAction] = useState<'repaired' | 'replaced'>('repaired');
    const [replacementChoice, setReplacementChoice] = useState<'manual' | 'stock'>('manual');
    const [availableStock, setAvailableStock] = useState<StockOption[]>([]);
    const [isLoadingStock, setIsLoadingStock] = useState(false);
    const [selectedStockId, setSelectedStockId] = useState<string>("");

    const [approvalOtp, setApprovalOtp] = useState("");
    const [otpSent, setOtpSent] = useState(false);
    const [sendingOtp, setSendingOtp] = useState(false);

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);
            let initialFields: string[] = [];
            let fetchedSuggestions = false;

            const isReplacementStatus = newStatus === 'same_day_replacement' || newStatus === 'closed' || newStatus === 'on_site_resolved';
            if (isReplacementStatus) {
                setIsLoadingStock(true);
                try {
                    const res = await fetch(`/api/firm-admin/replacement-stock?status=available&productId=${productId}`);
                    if (res.ok) {
                        const stockData: any[] = await res.json();
                        const stockOptions = stockData.map(s => ({
                            value: s.id,
                            label: `${s.serialNumber} (Added: ${new Date(s.addedAt).toLocaleDateString()})`,
                            serial: s.serialNumber
                        }));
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

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [companyId, newStatus, onClose, serviceId, toast, productId]);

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

    const handleSendOtp = async () => {
        setSendingOtp(true);
        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}/send-approval-otp`, {
                method: "POST",
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to send OTP.");
            }
            toast({ title: "Success", description: "OTP sent to customer's phone." });
            setOtpSent(true);
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setSendingOtp(false);
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        let finalDetails: Record<string, any> = { ...details };

        if (terminalStatusesForOtp.includes(newStatus)) {
            if (!approvalOtp || approvalOtp.length < 6) {
                toast({ title: "Validation Error", description: "A 6-digit approval OTP is required.", variant: "destructive" });
                return;
            }
            finalDetails.approvalOtp = approvalOtp;
        }

        if (newStatus === 'closed' || newStatus === 'on_site_resolved') {
            finalDetails.handoverNotes = handoverNotes;
            finalDetails.resolution = resolutionAction;
            if (resolutionAction === 'repaired') {
                finalDetails.partsAndServices = parts.filter(p => p.name && p.cost);
                finalDetails.totalAmount = totalAmount;
            } else {
                if (replacementChoice === 'stock') {
                    if (!selectedStockId) {
                        toast({ title: "Validation Error", description: "Please select a replacement unit from stock.", variant: "destructive" });
                        return;
                    }
                    const stockItem = availableStock.find(s => s.value === selectedStockId);
                    finalDetails.replacementStockId = selectedStockId;
                    finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: stockItem?.serial }];
                } else {
                    if (!replacements[serialNumber]) {
                         toast({ title: "Validation Error", description: "Please enter the new serial number.", variant: "destructive" });
                         return;
                    }
                    finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: replacements[serialNumber] }];
                }
            }
        } else if (newStatus === 'same_day_replacement') {
             if (replacementChoice === 'stock') {
                if (!selectedStockId) {
                    toast({ title: "Validation Error", description: "Please select a replacement unit from stock.", variant: "destructive" });
                    return;
                }
                const stockItem = availableStock.find(s => s.value === selectedStockId);
                finalDetails.replacementStockId = selectedStockId;
                finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: stockItem?.serial }];
            } else {
                if (!replacements[serialNumber]) {
                     toast({ title: "Validation Error", description: "Please enter the new serial number.", variant: "destructive" });
                     return;
                }
                finalDetails.replacements = [{ oldSerial: serialNumber, newSerial: replacements[serialNumber] }];
            }
        } else if (newStatus === 'rejected_for_service') {
            finalDetails.reason = rejectionReason;
        }

        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        onSubmit(finalDetails);
        onClose();
    };

    const renderReplacementUI = () => {
        return (
            <div className="space-y-4">
                <Label className="text-white font-semibold">Replacement Method</Label>
                <RadioGroup value={replacementChoice} onValueChange={(v) => setReplacementChoice(v as 'manual' | 'stock')} className="flex gap-4">
                    <div className="flex items-center space-x-2"><RadioGroupItem value="stock" id="rep-stock" disabled={availableStock.length === 0} /><Label htmlFor="rep-stock" className="text-white">Select from Stock</Label></div>
                    <div className="flex items-center space-x-2"><RadioGroupItem value="manual" id="rep-manual" /><Label htmlFor="rep-manual" className="text-white">Manual Entry</Label></div>
                </RadioGroup>

                {isLoadingStock && <div className="flex items-center gap-2 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /><span>Loading available stock...</span></div>}
                
                {replacementChoice === 'stock' ? (
                    availableStock.length > 0 ? (
                        <div className="space-y-2">
                            <Label htmlFor="stock-select" className="text-white">Available Replacement Stock *</Label>
                            <Select value={selectedStockId} onValueChange={setSelectedStockId}>
                                <SelectTrigger id="stock-select" className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Select a replacement unit..." />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-600 text-white z-[100]">
                                    {availableStock.map(opt => (
                                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    ) : (
                        !isLoadingStock && <p className="text-xs text-yellow-400">No available replacement stock found for this specific product.</p>
                    )
                ) : (
                    <div className="space-y-2">
                        <Label className="text-xs text-gray-400">Old Serial No: <span className="font-mono text-gray-300">{serialNumber}</span></Label>
                        <Input value={replacements[serialNumber]} onChange={(e) => handleManualReplacementChange(serialNumber, e.target.value)} placeholder="Enter new serial number manually" className="bg-gray-700 border-gray-600" required />
                    </div>
                )}
            </div>
        );
    };

    const renderApprovalUI = () => (
        <div className="space-y-4 pt-4 border-t border-gray-700">
            <h3 className="text-sm font-medium text-white">Digital Approval (Handover) *</h3>
            <Button
                type="button"
                variant="outline"
                className="w-full border-blue-500 text-blue-400 hover:bg-blue-900/50 hover:text-blue-300"
                disabled={sendingOtp || otpSent}
                onClick={handleSendOtp}
            >
                {sendingOtp ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                {otpSent ? "OTP Sent to Customer" : "Send Approval OTP to Customer"}
            </Button>
            {otpSent && (
                <div className="space-y-2 flex flex-col items-center">
                    <Label htmlFor="otp-input" className="text-white">Enter 6-Digit OTP from Customer</Label>
                    <InputOTP maxLength={6} value={approvalOtp} onChange={setApprovalOtp}>
                        <InputOTPGroup>
                            <InputOTPSlot index={0} />
                            <InputOTPSlot index={1} />
                            <InputOTPSlot index={2} />
                            <InputOTPSlot index={3} />
                            <InputOTPSlot index={4} />
                            <InputOTPSlot index={5} />
                        </InputOTPGroup>
                    </InputOTP>
                </div>
            )}
        </div>
    );

    const renderFormContent = () => {
        if (initialLoading) {
            return <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>;
        }

        switch (newStatus) {
            case 'closed':
            case 'on_site_resolved':
                return (
                    <div className="space-y-4">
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
                        
                        {renderApprovalUI()}
                    </div>
                );
            case 'same_day_replacement':
                return (
                    <div className="space-y-4">
                        {renderReplacementUI()}
                        {renderApprovalUI()}
                    </div>
                );
            case 'rejected_for_service':
                return (
                    <div>
                        <Label htmlFor="reason" className="text-white">Reason for Rejection *</Label>
                        <Textarea id="reason" value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} placeholder="e.g., Liquid damage, physical damage not covered." className="bg-gray-700 border-gray-600 text-white" required />
                    </div>
                );
            case 'on_site_requires_parts':
                 return (
                    <div>
                        <Label htmlFor="notes" className="text-white">Notes *</Label>
                        <Textarea id="notes" value={details['notes'] || ""} onChange={(e) => handleInputChange('notes', e.target.value)} placeholder="e.g., Motherboard needs replacement, ordering part." className="bg-gray-700 border-gray-600 text-white" required />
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
                                disabled={loading || initialLoading || (terminalStatusesForOtp.includes(newStatus) && (!otpSent || approvalOtp.length < 6))}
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