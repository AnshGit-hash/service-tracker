"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

// --- Interfaces ---
type ServiceStatus = "closed" | "same_day_replacement" | "rejected_for_service" | string;

interface StatusUpdate {
    id: string;
    status: ServiceStatus;
    details: Record<string, any>;
}

interface ServiceRequest {
    servicedProducts: {
        items: { serialNumber: string }[];
    }[];
}

interface ServiceCenterContact {
    _id: string;
    name: string;
    phone?: string;
    address?: string;
    email?: string;
}

interface EditStatusUpdateModalProps {
    companyId: string | null;
    serviceId: string;
    statusUpdate: StatusUpdate;
    onClose: () => void;
    onSubmit: () => void;
}

const createLabel = (key: string) => {
    const result = key.replace(/([A-Z])/g, ' $1');
    return result.charAt(0).toUpperCase() + result.slice(1);
};

export function EditStatusUpdateModal({ companyId, serviceId, statusUpdate, onClose, onSubmit }: EditStatusUpdateModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [initialLoading, setInitialLoading] = useState(true);

    // State for specific forms
    const [serviceRequest, setServiceRequest] = useState<ServiceRequest | null>(null);
    const [parts, setParts] = useState<{ name: string, cost: string }[]>([{ name: '', cost: '' }]);
    const [replacements, setReplacements] = useState<Record<string, string>>({});
    const [rejectionReason, setRejectionReason] = useState("");
    const [handoverNotes, setHandoverNotes] = useState("");
    const [customerPayableCharge, setCustomerPayableCharge] = useState("");
    const [chargeNotes, setChargeNotes] = useState("");

    // State for generic forms
    const [details, setDetails] = useState<Record<string, any>>({});
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);
    const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
    const [serviceCenters, setServiceCenters] = useState<ServiceCenterContact[]>([]);
    const [serviceCenterMode, setServiceCenterMode] = useState<'registered' | 'manual'>('registered');
    const [selectedServiceCenterId, setSelectedServiceCenterId] = useState("");
    const [manualServiceCenter, setManualServiceCenter] = useState({ name: "", phone: "", address: "" });

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);
            const { details: existingDetails, status } = statusUpdate;

            // Pre-fill forms based on the status and existing details
            if (status === 'closed') {
                setHandoverNotes(existingDetails.handoverNotes || "");
                setParts(existingDetails.partsAndServices || [{ name: '', cost: '' }]);
                setCustomerPayableCharge(existingDetails.customerPayableCharge ? String(existingDetails.customerPayableCharge) : "");
                setChargeNotes(existingDetails.chargeNotes || "");
            } else if (status === 'gone_for_service' || status === 'in_house_repair') {
                setSelectedServiceCenterId(existingDetails.serviceCenterId || "");
                setServiceCenterMode(existingDetails.serviceCenterSource === 'manual' || !existingDetails.serviceCenterId ? 'manual' : 'registered');
                setManualServiceCenter({
                    name: existingDetails.serviceCenterName || existingDetails.engineerName || "",
                    phone: existingDetails.serviceCenterPhone || "",
                    address: existingDetails.serviceCenterAddress || existingDetails.address || "",
                });
            } else if (status === 'same_day_replacement') {
                try {
                    const response = await fetch(`/api/employee/service-requests/${serviceId}`);
                    if (!response.ok) throw new Error("Failed to load service request details.");
                    const data = await response.json();
                    setServiceRequest(data);

                    const initialReplacements: Record<string, string> = {};
                    if (existingDetails.replacements && Array.isArray(existingDetails.replacements)) {
                        existingDetails.replacements.forEach((rep: { oldSerial: string, newSerial: string }) => {
                            initialReplacements[rep.oldSerial] = rep.newSerial;
                        });
                    }
                    setReplacements(initialReplacements);
                    setCustomerPayableCharge(existingDetails.customerPayableCharge ? String(existingDetails.customerPayableCharge) : "");
                    setChargeNotes(existingDetails.chargeNotes || "");
                } catch (error) {
                    toast({ title: "Error", description: "Could not load request details for replacement editing.", variant: "destructive" });
                }
            } else if (status === 'rejected_for_service') {
                setRejectionReason(existingDetails.reason || "");
            } else {
                // Handle generic fields for other statuses
                const standardFields = ["address", "engineerName", "billDetails", "finalEstimate"];
                const standardDetails: Record<string, any> = {};
                Object.entries(existingDetails).forEach(([key, value]) => {
                    if (standardFields.includes(key)) {
                        standardDetails[key] = value;
                    }
                });
                setDetails(standardDetails);
            }

            // Separate any other details into custom fields
            const primaryKeys = ['handoverNotes', 'partsAndServices', 'serviceCharge', 'totalAmount', 'customerPayableCharge', 'chargeNotes', 'replacements', 'reason', 'from', 'to', 'notes', 'address', 'engineerName', 'billDetails', 'finalEstimate', 'item', 'serviceCenterSource', 'serviceCenterId', 'serviceCenterName', 'serviceCenterPhone', 'serviceCenterAddress'];
            const customDetails = Object.entries(existingDetails)
                .filter(([key]) => !primaryKeys.includes(key))
                .map(([key, value]) => ({ key, value: String(value) }));
            setCustomFields(customDetails);

            if (companyId) {
                fetchCommonDetails(status);
            }
            setInitialLoading(false);
        };

        const fetchCommonDetails = async (status: ServiceStatus) => {
            try {
                const response = await fetch(`/api/firm-admin/companies/${companyId}/common-details`);
                if (response.ok) {
                    const data = await response.json();
                    const statusSuggestions = data[status] || {};
                    const formattedSuggestions: Record<string, string[]> = {};
                    for (const key in statusSuggestions) {
                        const value = statusSuggestions[key];
                        formattedSuggestions[key] = Array.isArray(value) ? value : [String(value)];
                    }
                    setSuggestions(formattedSuggestions);
                }
            } catch (error) {
                console.error("Failed to fetch suggestions:", error);
            }
        };

        setupForm();
    }, [serviceId, statusUpdate, companyId, toast]);

    useEffect(() => {
        if (statusUpdate.status !== 'gone_for_service' && statusUpdate.status !== 'in_house_repair') return;

        const loadServiceCenters = async () => {
            try {
                const res = await fetch('/api/firm-admin/service-contacts');
                if (res.ok) {
                    const contacts: ServiceCenterContact[] = await res.json();
                    setServiceCenters(contacts);
                    if (!statusUpdate.details.serviceCenterSource && !statusUpdate.details.serviceCenterId && contacts.length > 0) {
                        setServiceCenterMode('registered');
                    }
                }
            } catch (error) {
                console.error("Failed to load service centers", error);
            }
        };

        loadServiceCenters();
    }, [statusUpdate]);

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
    const handleReplacementChange = (oldSerial: string, newSerial: string) => {
        setReplacements(prev => ({ ...prev, [oldSerial]: newSerial }));
    };
    const handleInputChange = (field: string, value: string) => {
        setDetails(prev => ({ ...prev, [field]: value }));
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

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        let finalDetails: Record<string, any> = { ...details };

        if (statusUpdate.status === 'closed') {
            finalDetails.handoverNotes = handoverNotes;
            finalDetails.partsAndServices = parts.filter(p => p.name && p.cost);
            finalDetails.totalAmount = totalAmount;
            finalDetails.customerPayableCharge = Number(customerPayableCharge || 0);
            finalDetails.chargeNotes = chargeNotes.trim();
        } else if (statusUpdate.status === 'same_day_replacement') {
            finalDetails.replacements = Object.entries(replacements)
                .filter(([_, newSn]) => newSn.trim() !== "")
                .map(([oldSn, newSn]) => ({ oldSerial: oldSn, newSerial: newSn }));
            finalDetails.customerPayableCharge = Number(customerPayableCharge || 0);
            finalDetails.chargeNotes = chargeNotes.trim();
        } else if (statusUpdate.status === 'rejected_for_service') {
            finalDetails.reason = rejectionReason;
        } else if (statusUpdate.status === 'gone_for_service' || statusUpdate.status === 'in_house_repair') {
            const serviceCenterDetails = buildServiceCenterDetails();
            if (!serviceCenterDetails) {
                setLoading(false);
                return;
            }
            finalDetails = { ...finalDetails, ...serviceCenterDetails };
        }

        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        if (statusUpdate.details.from) finalDetails.from = statusUpdate.details.from;
        if (statusUpdate.details.to) finalDetails.to = statusUpdate.details.to;
        if (statusUpdate.details.item) finalDetails.item = statusUpdate.details.item;

        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}/status/${statusUpdate.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ details: finalDetails }),
            });
            if (!response.ok) throw new Error("Failed to update status details.");

            if (companyId && Object.keys(finalDetails).length > 0) {
                fetch(`/api/firm-admin/companies/${companyId}/common-details`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ status: statusUpdate.status, details: finalDetails }),
                }).catch(err => console.error("Could not save common details:", err));
            }

            toast({
                title: "Success",
                description: "Status details updated. Delivery challan regenerated with the latest charges/details.",
            });
            onSubmit();
            onClose();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const renderFormContent = () => {
        if (initialLoading) {
            return <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>;
        }

        switch (statusUpdate.status) {
            case 'gone_for_service':
            case 'in_house_repair':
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
                            {statusUpdate.status === 'gone_for_service' ? 'Sent To Service Center' : 'Repairing Service Center'}
                        </Label>
                        <RadioGroup value={serviceCenterMode} onValueChange={(v) => setServiceCenterMode(v as 'registered' | 'manual')} className="flex flex-col sm:flex-row gap-3">
                            <div className="flex items-center space-x-2">
                                <RadioGroupItem value="registered" id="edit-sc-registered" disabled={serviceCenters.length === 0} />
                                <Label htmlFor="edit-sc-registered" className="text-white">Choose Registered</Label>
                            </div>
                            <div className="flex items-center space-x-2">
                                <RadioGroupItem value="manual" id="edit-sc-manual" />
                                <Label htmlFor="edit-sc-manual" className="text-white">Manual Entry</Label>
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
            case 'closed':
                return (
                    <div className="space-y-4">
                        <div>
                            <Label htmlFor="handoverNotes" className="text-white">Handover Notes *</Label>
                            <Textarea id="handoverNotes" value={handoverNotes} onChange={(e) => setHandoverNotes(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <Separator className="bg-gray-600" />
                        <Label className="text-white font-semibold">Parts & Service Charges</Label>
                        {parts.map((part, index) => (
                            <div key={index} className="flex items-end gap-2">
                                <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Part/Service</Label><Input value={part.name} onChange={(e) => handlePartChange(index, 'name', e.target.value)} className="bg-gray-700 border-gray-600" /></div>
                                <div className="w-1/3 space-y-2"><Label className="text-xs text-gray-400">Cost</Label><Input type="number" value={part.cost} onChange={(e) => handlePartChange(index, 'cost', e.target.value)} className="bg-gray-700 border-gray-600" /></div>
                                <Button type="button" variant="destructive" size="icon" onClick={() => removePartField(index)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                        ))}
                        <Button type="button" variant="outline" size="sm" className="w-full border-dashed" onClick={addPartField}><Plus className="h-4 w-4 mr-2" />Add Part</Button>
                        <div className="flex justify-end items-center gap-4 font-bold text-lg">
                            <Label className="text-white">Total Amount</Label>
                            <span className="text-green-400">Rs. {totalAmount}</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                            <div className="space-y-2">
                                <Label className="text-white">Additional Payable Charge (Rs.)</Label>
                                <Input type="number" min="0" step="0.01" value={customerPayableCharge} onChange={(e) => setCustomerPayableCharge(e.target.value)} placeholder="0" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Charge Notes</Label>
                                <Input value={chargeNotes} onChange={(e) => setChargeNotes(e.target.value)} placeholder="e.g., replacement/service charge" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                        </div>
                    </div>
                );
            case 'same_day_replacement':
                return (
                    <div className="space-y-4">
                        <Label className="text-white font-semibold">Edit New Serial Numbers</Label>
                        {serviceRequest?.servicedProducts.flatMap(p => p.items).map((item, index) => (
                            <div key={index} className="space-y-2">
                                <Label className="text-xs text-gray-400">Old SN: <span className="font-mono text-gray-300">{item.serialNumber}</span></Label>
                                <Input value={replacements[item.serialNumber] || ''} onChange={(e) => handleReplacementChange(item.serialNumber, e.target.value)} placeholder="Enter new serial number" className="bg-gray-700 border-gray-600" required />
                            </div>
                        ))}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                            <div className="space-y-2">
                                <Label className="text-white">Charge Incurred / Payable (Rs.)</Label>
                                <Input type="number" min="0" step="0.01" value={customerPayableCharge} onChange={(e) => setCustomerPayableCharge(e.target.value)} placeholder="0" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Charge Notes</Label>
                                <Input value={chargeNotes} onChange={(e) => setChargeNotes(e.target.value)} placeholder="e.g., replacement/service charge" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                        </div>
                    </div>
                );
            case 'rejected_for_service':
                return (
                    <div>
                        <Label htmlFor="reason" className="text-white">Reason for Rejection *</Label>
                        <Textarea id="reason" value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                    </div>
                );
            default:
                const standardDetailKeys = Object.keys(details);
                if (standardDetailKeys.length === 0) {
                    return <p className="text-gray-400 text-center">No standard details to edit. Manage custom details below.</p>;
                }
                return standardDetailKeys.map(key => {
                    const hasSuggestions = suggestions[key] && Array.isArray(suggestions[key]);
                    if (hasSuggestions) {
                        return (
                            <div key={key} className="space-y-2">
                                <Label htmlFor={key} className="text-white">{createLabel(key)} *</Label>
                                <Combobox
                                    value={details[key] || ""}
                                    onChange={(value) => handleInputChange(key, value)}
                                    options={(suggestions[key] || []).map(s => ({ value: s, label: s }))}
                                    placeholder={`Type or select a ${createLabel(key).toLowerCase()}`}
                                    emptyText={`No saved options. Type to add a new one.`}
                                />
                            </div>
                        );
                    }
                    return (
                        <div key={key} className="space-y-2">
                            <Label htmlFor={key} className="text-white">{createLabel(key)} *</Label>
                            <Input id={key} value={details[key] || ""} onChange={(e) => handleInputChange(key, e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                    )
                });
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <CardHeader className="shrink-0">
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Status Details</CardTitle>
                            <CardDescription className="text-gray-400">Update the information for this status entry.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="overflow-y-auto pr-3">
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-4">
                            {renderFormContent()}
                        </div>

                        <div className="space-y-4">
                            <h3 className="text-sm font-medium text-white border-b border-gray-700 pb-2">Custom Details</h3>
                            {customFields.map((field, index) => (
                                <div key={index} className="flex items-end gap-2">
                                    <div className="flex-1 space-y-2">
                                        <Label htmlFor={`custom-key-${index}`} className="text-white text-xs">Detail Name</Label>
                                        <Input id={`custom-key-${index}`} value={field.key} onChange={(e) => handleCustomFieldChange(index, 'key', e.target.value)} placeholder="e.g., Part Replaced" className="bg-gray-700 border-gray-600 text-white" />
                                    </div>
                                    <div className="flex-1 space-y-2">
                                        <Label htmlFor={`custom-value-${index}`} className="text-white text-xs">Detail Value</Label>
                                        <Input id={`custom-value-${index}`} value={field.value} onChange={(e) => handleCustomFieldChange(index, 'value', e.target.value)} placeholder="e.g., Motherboard" className="bg-gray-700 border-gray-600 text-white" />
                                    </div>
                                    <Button type="button" variant="destructive" size="icon" onClick={() => removeCustomField(index)}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            ))}
                            <Button type="button" variant="outline" className="w-full border-dashed border-gray-600 text-gray-400 hover:bg-gray-700 hover:text-white" onClick={addCustomField}>
                                <Plus className="h-4 w-4 mr-2" />
                                Add More Details
                            </Button>
                        </div>
                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={loading || initialLoading} className="bg-red-600 hover:bg-red-700">
                                {loading ? "Saving..." : "Save Changes"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
