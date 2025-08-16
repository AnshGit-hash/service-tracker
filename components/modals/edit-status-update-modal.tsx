"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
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
    serviceId: string;
    statusUpdate: StatusUpdate;
    onClose: () => void;
    onSubmit: () => void;
}

export function EditStatusUpdateModal({ serviceId, statusUpdate, onClose, onSubmit }: EditStatusUpdateModalProps) {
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
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);

    useEffect(() => {
        const setupForm = async () => {
            setInitialLoading(true);
            const { details, status } = statusUpdate;

            // Pre-fill forms based on the status and existing details
            if (status === 'closed') {
                setHandoverNotes(details.handoverNotes || "");
                setParts(details.partsAndServices || [{ name: '', cost: '' }]);
                setServiceCharge(details.serviceCharge || '0');
            } else if (status === 'same_day_replacement') {
                // Fetch the original request to get old serial numbers
                try {
                    const response = await fetch(`/api/employee/service-requests/${serviceId}`);
                    if (!response.ok) throw new Error("Failed to load service request details.");
                    const data = await response.json();
                    setServiceRequest(data);

                    // Pre-fill the replacements state from the details
                    const initialReplacements: Record<string, string> = {};
                    if (details.replacements && Array.isArray(details.replacements)) {
                        details.replacements.forEach((rep: { oldSerial: string, newSerial: string }) => {
                            initialReplacements[rep.oldSerial] = rep.newSerial;
                        });
                    }
                    setReplacements(initialReplacements);
                } catch (error) {
                    console.error(error);
                    toast({ title: "Error", description: "Could not load request details for replacement editing.", variant: "destructive" });
                }
            } else if (status === 'rejected_for_service') {
                setRejectionReason(details.reason || "");
            }

            // Separate any other details into custom fields
            const primaryKeys = ['handoverNotes', 'partsAndServices', 'serviceCharge', 'totalAmount', 'replacements', 'reason', 'from', 'to', 'notes'];
            const customDetails = Object.entries(details)
                .filter(([key]) => !primaryKeys.includes(key))
                .map(([key, value]) => ({ key, value: String(value) }));
            setCustomFields(customDetails);

            setInitialLoading(false);
        };
        setupForm();
    }, [serviceId, statusUpdate, toast]);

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

        let finalDetails: Record<string, any> = {};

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

        // Preserve original metadata
        if (statusUpdate.details.from) finalDetails.from = statusUpdate.details.from;
        if (statusUpdate.details.to) finalDetails.to = statusUpdate.details.to;

        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}/status/${statusUpdate.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ details: finalDetails }),
            });
            if (!response.ok) throw new Error("Failed to update status details.");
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
                return <p className="text-gray-400 text-center">Manage custom details for this status update below.</p>;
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
                        {renderFormContent()}
                        <div className="space-y-4">
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-gray-600"></span></div>
                                <div className="relative flex justify-center text-xs uppercase"><span className="bg-gray-800 px-2 text-gray-400">Custom Details</span></div>
                            </div>
                            {customFields.map((field, index) => (
                                <div key={index} className="flex items-end gap-2">
                                    <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Detail Name</Label><Input value={field.key} onChange={(e) => handleCustomFieldChange(index, 'key', e.target.value)} className="bg-gray-700 border-gray-600" /></div>
                                    <div className="flex-1 space-y-2"><Label className="text-xs text-gray-400">Detail Value</Label><Input value={field.value} onChange={(e) => handleCustomFieldChange(index, 'value', e.target.value)} className="bg-gray-700 border-gray-600" /></div>
                                    <Button type="button" variant="destructive" size="icon" onClick={() => removeCustomField(index)}><Trash2 className="h-4 w-4" /></Button>
                                </div>
                            ))}
                            <Button type="button" variant="outline" className="w-full border-dashed" onClick={addCustomField}><Plus className="h-4 w-4 mr-2" />Add Custom Detail</Button>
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
    );
}
