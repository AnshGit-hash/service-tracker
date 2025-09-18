"use client"

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

// New type for service center specific statuses
type ServiceCenterStatus = "accepted" | "rejected" | "under_repair" | "awaiting_parts" | "ready_for_pickup";

interface ServiceItem {
    serialNumber: string;
    problemDescription: string;
}

interface ServiceCenterStatusModalProps {
    serviceId: string;
    item: ServiceItem;
    onClose: () => void;
    onSubmit: () => void;
}

// New dedicated status options for the service center
const serviceCenterStatusOptions: { value: ServiceCenterStatus, label: string }[] = [
    { value: "accepted", label: "Accepted" },
    { value: "under_repair", label: "Under Repair" },
    { value: "awaiting_parts", label: "Awaiting Parts" },
    { value: "ready_for_pickup", label: "Ready for Pickup" },
    { value: "rejected", label: "Rejected" },
];

export function ServiceCenterStatusModal({ serviceId, item, onClose, onSubmit }: ServiceCenterStatusModalProps) {
    const { toast } = useToast();
    const [newStatus, setNewStatus] = useState<ServiceCenterStatus | "">("");
    const [notes, setNotes] = useState("");
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newStatus) {
            toast({ title: "Validation Error", description: "Please select a status.", variant: "destructive" });
            return;
        }
        setLoading(true);

        try {
            const response = await fetch(`/api/service-center/requests/${serviceId}/items/${item.serialNumber}/status`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    status: newStatus,
                    details: { notes: notes || "Status updated." }
                }),
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update status.");
            }

            toast({ title: "Success", description: "Status has been updated." });
            onSubmit();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Update Service Center Status</CardTitle>
                            <CardDescription className="text-gray-400">For Serial No: {item.serialNumber}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="status" className="text-white">New Status *</Label>
                            <Select value={newStatus} onValueChange={(value: ServiceCenterStatus) => setNewStatus(value)}>
                                <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Select a status" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                    {serviceCenterStatusOptions.map((opt) => (
                                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="notes" className="text-white">Notes / Details</Label>
                            <Textarea
                                id="notes"
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                                placeholder="Add any relevant notes for this update..."
                            />
                        </div>
                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading ? "Updating..." : "Update Status"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}