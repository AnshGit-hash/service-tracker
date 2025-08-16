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
    const [serviceCharge, setServiceCharge] = useState('0');
    const [replacements, setReplacements] = useState<Record<string, string>>({});
    const [rejectionReason, setRejectionReason] = useState("");
    const [handoverNotes, setHandoverNotes] = useState("");

    // State for generic forms
    const [details, setDetails] = useState<Record<string, any>>({});
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);
    const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);
            const { details: existingDetails, status } = statusUpdate;

            // Pre-fill forms based on the status and existing details
            if (status === 'closed') {
                setHandoverNotes(existingDetails.handoverNotes || "");
                setParts(existingDetails.partsAndServices || [{ name: '', cost: '' }]);
                setServiceCharge(existingDetails.serviceCharge || '0');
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
            const primaryKeys = ['handoverNotes', 'partsAndServices', 'serviceCharge', 'totalAmount', 'replacements', 'reason', 'from', 'to', 'notes', 'address', 'engineerName', 'billDetails', 'finalEstimate'];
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

    const totalAmount = useMemo(() => {
        const partsTotal = parts.reduce((sum, part) => sum + (Number(part.cost) || 0), 0);
        const charge = Number(serviceCharge) || 0;
        return (partsTotal + charge).toFixed(2);
    }, [parts, serviceCharge]);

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

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        let finalDetails: Record<string, any> = { ...details };

        if (statusUpdate.status === 'closed') {
            finalDetails.handoverNotes = handoverNotes;
            finalDetails.partsAndServices = parts.filter(p => p.name && p.cost);
            finalDetails.serviceCharge = serviceCharge;
            finalDetails.totalAmount = totalAmount;
        } else if (statusUpdate.status === 'same_day_replacement') {
            finalDetails.replacements = Object.entries(replacements)
                .filter(([_, newSn]) => newSn.trim() !== "")
                .map(([oldSn, newSn]) => ({ oldSerial: oldSn, newSerial: newSn }));
        } else if (statusUpdate.status === 'rejected_for_service') {
            finalDetails.reason = rejectionReason;
        }

        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        if (statusUpdate.details.from) finalDetails.from = statusUpdate.details.from;
        if (statusUpdate.details.to) finalDetails.to = statusUpdate.details.to;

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

            toast({ title: "Success", description: "Status details have been updated." });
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
                        <div className="flex justify-end items-center gap-4">
                            <Label className="text-white">Service Charge</Label>
                            <Input type="number" value={serviceCharge} onChange={(e) => setServiceCharge(e.target.value)} className="bg-gray-700 border-gray-600 w-32" />
                        </div>
                        <div className="flex justify-end items-center gap-4 font-bold text-lg">
                            <Label className="text-white">Total Amount</Label>
                            <span className="text-green-400">Rs. {totalAmount}</span>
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
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Status Details</CardTitle>
                            <CardDescription className="text-gray-400">Update the information for this status entry.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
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
