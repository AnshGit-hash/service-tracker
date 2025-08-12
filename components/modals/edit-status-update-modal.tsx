"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { X, Plus, Trash2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"

// Type definitions
type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "same_day_replacement"
    | "back_from_service"
    | "rejected_for_service";

interface StatusUpdate {
    id: string;
    status: string;
    updatedAt: string;
    updatedBy: string;
    details: Record<string, any>;
    editedAt?: string;
    editedBy?: string;
}

interface EditStatusUpdateModalProps {
    companyId: string | null;
    serviceId: string;
    statusUpdate: StatusUpdate;
    onClose: () => void;
    onSubmit: () => void;
}

// Helper to format keys into human-readable labels
const createLabel = (key: string) => {
    const result = key.replace(/([A-Z])/g, ' $1');
    return result.charAt(0).toUpperCase() + result.slice(1);
};

export function EditStatusUpdateModal({ companyId, serviceId, statusUpdate, onClose, onSubmit }: EditStatusUpdateModalProps) {
    const { toast } = useToast()
    const [details, setDetails] = useState<Record<string, any>>({})
    const [loading, setLoading] = useState(false)
    const [customFields, setCustomFields] = useState<{ key: string, value: string }[]>([]);
    const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});

    // Convert the status from the update object into the snake_case format used by the form logic
    const statusInSnakeCase = statusUpdate.status.replace(/([A-Z])/g, '_$1').toLowerCase() as ServiceStatus;

    useEffect(() => {
        // This effect runs when the modal opens, pre-filling the form with existing details.
        const standardFields = ["address", "engineerName", "billDetails", "finalEstimate", "newSerialNo", "reason"];
        const existingDetails = { ...statusUpdate.details };
        const standardDetails: Record<string, any> = {};
        const customDetails: { key: string, value: string }[] = [];

        // Separate standard fields from custom fields
        Object.entries(existingDetails).forEach(([key, value]) => {
            if (standardFields.includes(key)) {
                standardDetails[key] = value;
            } else if (key !== 'from' && key !== 'to' && key !== 'notes') { // Exclude metadata fields
                customDetails.push({ key, value: String(value) });
            }
        });

        setDetails(standardDetails);
        setCustomFields(customDetails);

        if (companyId) {
            fetchCommonDetails();
        }
    }, [companyId, statusUpdate]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    /**
     * Fetches common/suggested details from the backend.
     */
    const fetchCommonDetails = async () => {
        if (!companyId) return;
        try {
            const response = await fetch(`/api/firm-admin/companies/${companyId}/common-details`);
            if (response.ok) {
                const data = await response.json();
                setSuggestions(data[statusInSnakeCase] || {});
            }
        } catch (error) {
            console.error("Failed to fetch suggestions:", error);
        }
    };

    const handleInputChange = (field: string, value: string) => {
        setDetails(prev => ({ ...prev, [field]: value }))
    }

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

    /**
     * Handles the form submission.
     */
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        const finalDetails = { ...details };
        customFields.forEach(field => {
            if (field.key) { finalDetails[field.key] = field.value; }
        });

        // Preserve metadata
        if (statusUpdate.details.from) finalDetails.from = statusUpdate.details.from;
        if (statusUpdate.details.to) finalDetails.to = statusUpdate.details.to;

        try {
            const response = await fetch(`/api/employee/service-requests/${serviceId}/status/${statusUpdate.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ details: finalDetails }),
            })

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to edit status update.");
            }

            toast({ title: "Success", description: "Status details have been updated." });
            onSubmit();
            onClose();

        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false)
        }
    }

    /**
     * Dynamically renders form fields based on the data in the `details` state.
     * This ensures all standard fields are rendered correctly.
     */
    const renderFormFields = () => {
        const standardDetailKeys = Object.keys(details);

        if (standardDetailKeys.length === 0) {
            return <p className="text-gray-400 text-center">No standard details to edit. You can manage custom details below.</p>;
        }

        return standardDetailKeys.map(key => {
            const currentValue = details[key] || "";
            const fieldLabel = createLabel(key);

            // Check if suggestions exist for this key to determine if it should be a Combobox
            const hasSuggestions = suggestions[key] && Array.isArray(suggestions[key]);

            if (hasSuggestions) {
                const suggestedOptions = suggestions[key] || [];
                // Combine the current value with suggestions, ensuring no duplicates.
                const combinedOptions = [...new Set([currentValue, ...suggestedOptions])]
                    .filter(Boolean) // Remove any potential empty strings
                    .map(s => ({ value: String(s), label: String(s) }));

                return (
                    <div key={key} className="space-y-2">
                        <Label htmlFor={key} className="text-white">{fieldLabel} *</Label>
                        <Combobox
                            value={currentValue}
                            onChange={(value) => handleInputChange(key, value)}
                            options={combinedOptions}
                            placeholder={`Type or select a ${fieldLabel.toLowerCase()}`}
                            emptyText={`No saved options. Type to add a new one.`}
                        />
                    </div>
                );
            }

            // Otherwise, render a standard Input or Textarea.
            const isTextArea = key === 'billDetails' || key === 'reason';
            const InputComponent = isTextArea ? Textarea : Input;
            const inputType = key === 'finalEstimate' ? 'number' : 'text';

            return (
                <div key={key} className="space-y-2">
                    <Label htmlFor={key} className="text-white">{fieldLabel} *</Label>
                    <InputComponent
                        id={key}
                        type={inputType}
                        value={currentValue}
                        onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => handleInputChange(key, e.target.value)}
                        className="bg-gray-700 border-gray-600 text-white"
                        required
                    />
                </div>
            )
        });
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Status Details</CardTitle>
                            <CardDescription className="text-gray-400">Update the information for this status entry.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-4">
                            {renderFormFields()}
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
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading ? "Saving..." : "Save Changes"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
