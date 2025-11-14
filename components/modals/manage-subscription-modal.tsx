// components/modals/manage-subscription-modal.tsx
"use client"

import React, { useState, useEffect } from "react";
// --- MODIFIED: Added Switch ---
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input"; // Import Input
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch"; // Import Switch
import { useToast } from "@/hooks/use-toast";

interface FirmOrServiceCenter {
    id: string;
    name: string;
    subscriptionTier: 'basic' | 'advanced';
    subscriptionExpiryDate?: string; // Comes as string or undefined
    // --- ADDED NEW FIELD ---
    enableWhatsApp?: boolean;
}

interface ManageSubscriptionModalProps {
    firm: FirmOrServiceCenter;
    onClose: () => void;
    onSubmit: () => void; // Callback after successful submission
}

// Helper to format Date to YYYY-MM-DD for input value
const formatDateForInput = (date: Date | undefined): string => {
    if (!date) return "";
    // Adjust for timezone offset before formatting to prevent date shifts
    const adjustedDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjustedDate.toISOString().split('T')[0];
};

export function ManageSubscriptionModal({ firm, onClose, onSubmit }: ManageSubscriptionModalProps) {
    const { toast } = useToast();
    const [tier, setTier] = useState<'basic' | 'advanced'>(firm.subscriptionTier);
    // --- Store expiry date as YYYY-MM-DD string ---
    const [expiryDateString, setExpiryDateString] = useState<string>(
        firm.subscriptionExpiryDate ? formatDateForInput(new Date(firm.subscriptionExpiryDate)) : ""
    );
    // --- ADDED WHATSAPP STATE ---
    const [enableWhatsApp, setEnableWhatsApp] = useState<boolean>(firm.enableWhatsApp || false);
    const [loading, setLoading] = useState(false);

    // --- Add useEffect for Esc key close ---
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
    // --- End useEffect ---

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            // --- Convert string back to Date/null for API ---
            let expiryDateISO: string | null = null;
            if (expiryDateString) {
                // Parse the YYYY-MM-DD string as UTC to avoid timezone issues when converting back
                const dateParts = expiryDateString.split('-').map(Number);
                if (dateParts.length === 3) {
                     // Construct date in UTC
                    expiryDateISO = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).toISOString();
                } else {
                    throw new Error("Invalid date format entered.");
                }
            }
            // --- End conversion ---

            // --- MODIFIED PAYLOAD ---
            const payload = {
                subscriptionTier: tier,
                subscriptionExpiryDate: expiryDateISO, // Send ISO string or null
                enableWhatsApp: enableWhatsApp,
            };

            const response = await fetch(`/api/master-admin/firms/${firm.id}/subscription`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });

            if (response.ok) {
                onSubmit(); // Refresh data in the parent component
                toast({ title: "Success", description: `Subscription for ${firm.name} updated.` });
                onClose(); // Close the modal
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update subscription");
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-md bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Manage Subscription</CardTitle>
                            <CardDescription className="text-gray-400">For {firm.name}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="tier" className="text-white">Subscription Tier *</Label>
                            <Select value={tier} onValueChange={(value: 'basic' | 'advanced') => setTier(value)}>
                                <SelectTrigger id="tier" className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Select tier" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                    <SelectItem value="basic">Basic</SelectItem>
                                    <SelectItem value="advanced">Advanced</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {/* --- Replaced Popover with Input type="date" --- */}
                        <div className="space-y-2">
                            <Label htmlFor="expiryDate" className="text-white">Subscription Expiry Date</Label>
                            <Input
                                id="expiryDate"
                                type="date"
                                value={expiryDateString}
                                onChange={(e) => setExpiryDateString(e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                            />
                            <p className="text-xs text-gray-400">Leave blank for no expiry.</p>
                        </div>
                        {/* --- End Replacement --- */}

                        {/* --- ADDED THIS NEW SECTION FOR THE SWITCH --- */}
                        <div className="flex items-center justify-between space-x-2 pt-4 border-t border-gray-700">
                            <Label htmlFor="whatsapp-toggle" className="text-white">
                                Enable WhatsApp Notifications
                            </Label>
                            <Switch
                                id="whatsapp-toggle"
                                checked={enableWhatsApp}
                                onCheckedChange={setEnableWhatsApp}
                            />
                        </div>
                        {/* --- END OF NEW SECTION --- */}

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
    );
}