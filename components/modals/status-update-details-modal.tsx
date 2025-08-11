"use client"

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";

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
    newStatus: ServiceStatus;
    onClose: () => void;
    onSubmit: () => void;
}

// Helper to format keys into labels (e.g., "engineerName" -> "Engineer Name")
const createLabel = (key: string) => {
    const result = key.replace(/([A-Z])/g, ' $1');
    return result.charAt(0).toUpperCase() + result.slice(1);
};

// **NEW**: Defines the primary, non-deletable fields for each status.
const primaryFields: Partial<Record<ServiceStatus, string[]>> = {
    gone_for_service: ['address'],
    in_house_repair: ['engineerName'],
    back_from_service: ['billDetails', 'finalEstimate'],
    same_day_replacement: ['newSerialNo'],
    rejected_for_service: ['reason'],
    closed: ['handoverNotes'],
};


export function StatusUpdateDetailsModal({ companyId, serviceId, newStatus, onClose, onSubmit }: StatusUpdateDetailsModalProps) {
    const { toast } = useToast();
    const [details, setDetails] = useState<Record<string, any>>({});
    const [loading, setLoading] = useState(false);
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);
    const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
    const [visibleDefaultFields, setVisibleDefaultFields] = useState<string[]>([]);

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

    useEffect(() => {
        const setupForm = async () => {
            let initialFields: string[] = [];
            let fetchedSuggestions = false;

            if (companyId) {
                try {
                    const response = await fetch(`/api/firm-admin/companies/${companyId}/common-details`);
                    if (response.ok) {
                        const data = await response.json();
                        const statusSuggestions = data[newStatus] || {};
                        const suggestionKeys = Object.keys(statusSuggestions);
                        if (suggestionKeys.length > 0) {
                            setSuggestions(statusSuggestions);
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
        };

        setupForm();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [companyId, newStatus, onClose]);


    const addCustomField = () => {
        setCustomFields([...customFields, { key: '', value: '' }]);
    };

    const handleCustomFieldChange = (index: number, field: 'key' | 'value', value: string) => {
        const newFields = [...customFields];
        newFields[index][field] = value;
        setCustomFields(newFields);
    };

    const removeCustomField = (index: number) => {
        const newFields = customFields.filter((_, i) => i !== index);
        setCustomFields(newFields);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        const finalDetails = { ...details };
        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStatus, details: finalDetails }),
            });
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update status.");
            }
            toast({ title: "Success", description: "Service request has been updated." });
            onSubmit();
            onClose();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const renderFormFields = () => {
        if (visibleDefaultFields.length === 0) {
            const hadFieldsInitially = Object.keys(suggestions).length > 0 || (primaryFields[newStatus] || []).length > 0;
            if (hadFieldsInitially) {
                return <p className="text-gray-400 text-center">All optional fields removed. You can add custom details below.</p>;
            }
            return <p className="text-gray-400 text-center">No additional details required for this status. You can add custom details below.</p>;
        }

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

        return (
            <div className="space-y-4">
                {visibleDefaultFields.map(key => {
                    const fieldConfig = {
                        address: (
                            <Textarea id="address" value={details.address || ""} onChange={(e) => handleInputChange("address", e.target.value)} placeholder="Enter the service center address" className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        engineerName: (
                            <Input id="engineerName" value={details.engineerName || ""} onChange={(e) => handleInputChange("engineerName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        billDetails: (
                            <Textarea id="billDetails" value={details.billDetails || ""} onChange={(e) => handleInputChange("billDetails", e.target.value)} placeholder="e.g., Screen replaced, battery calibrated." className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        finalEstimate: (
                            <Input id="finalEstimate" type="number" value={details.finalEstimate || ""} onChange={(e) => handleInputChange("finalEstimate", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        newSerialNo: (
                            <Input id="newSerialNo" value={details.newSerialNo || ""} onChange={(e) => handleInputChange("newSerialNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        reason: (
                            <Textarea id="reason" value={details.reason || ""} onChange={(e) => handleInputChange("reason", e.target.value)} placeholder="e.g., Liquid damage, physical damage not covered." className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                        handoverNotes: (
                            <Textarea id="handoverNotes" value={details.handoverNotes || ""} onChange={(e) => handleInputChange("handoverNotes", e.target.value)} placeholder="e.g., Handed over to customer Ansh Singh." className="bg-gray-700 border-gray-600 text-white" required />
                        ),
                    }[key];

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
                            fieldConfig
                        )}
                    </>);
                })}
            </div>
        );
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Add Status Details</CardTitle>
                            <CardDescription className="text-gray-400">Please provide the following information.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        {renderFormFields()}

                        <div className="space-y-4">
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-gray-600"></span></div>
                                <div className="relative flex justify-center text-xs uppercase"><span className="bg-gray-800 px-2 text-gray-400">Or Add Custom Details</span></div>
                            </div>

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
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading ? "Submitting..." : "Submit Update"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}