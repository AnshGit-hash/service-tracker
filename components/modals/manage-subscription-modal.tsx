// components/modals/manage-subscription-modal.tsx
"use client"

import React, { useState, useEffect } from "react";
// --- MODIFIED: Added Switch, Checkbox, Loader2 ---
import { X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox"; // Import Checkbox
import { useToast } from "@/hooks/use-toast";
import { ScrollArea } from "@/components/ui/scroll-area"; // Import ScrollArea

interface FirmOrServiceCenter {
    id: string;
    name: string;
    subscriptionTier: 'basic' | 'advanced';
    subscriptionExpiryDate?: string; // Comes as string or undefined
    enableWhatsApp?: boolean;
    accessibleTallyCollections?: string[]; // <-- ADDED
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
    const [expiryDateString, setExpiryDateString] = useState<string>(
        firm.subscriptionExpiryDate ? formatDateForInput(new Date(firm.subscriptionExpiryDate)) : ""
    );
    const [enableWhatsApp, setEnableWhatsApp] = useState<boolean>(firm.enableWhatsApp || false);
    
    // --- NEW STATE FOR TALLY COLLECTIONS ---
    const [loadingTally, setLoadingTally] = useState(true);
    const [allTallyCollections, setAllTallyCollections] = useState<string[]>([]);
    const [selectedTallyCollections, setSelectedTallyCollections] = useState<Record<string, boolean>>(
        (firm.accessibleTallyCollections || []).reduce((acc, collectionName) => {
            acc[collectionName] = true;
            return acc;
        }, {} as Record<string, boolean>)
    );
    // --- END NEW STATE ---

    const [loading, setLoading] = useState(false);

    useEffect(() => {
        // --- NEW: Fetch Tally Collections ---
        const fetchTallyCollections = async () => {
            setLoadingTally(true);
            try {
                const res = await fetch("/api/master-admin/tally-collections");
                if (res.ok) {
                    const collections: string[] = await res.json();
                    setAllTallyCollections(collections.sort());
                } else {
                    toast({ title: "Error", description: "Could not load Tally collections.", variant: "destructive" });
                }
            } catch (error: any) {
                toast({ title: "Error", description: error.message, variant: "destructive" });
            } finally {
                setLoadingTally(false);
            }
        };
        
        fetchTallyCollections();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose, toast]);

    // --- NEW: Tally Checkbox Handler ---
    const handleTallyCheckChange = (collectionName: string, checked: boolean) => {
        setSelectedTallyCollections(prev => ({
            ...prev,
            [collectionName]: checked,
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            let expiryDateISO: string | null = null;
            if (expiryDateString) {
                const dateParts = expiryDateString.split('-').map(Number);
                if (dateParts.length === 3) {
                    expiryDateISO = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).toISOString();
                } else {
                    throw new Error("Invalid date format entered.");
                }
            }

            // --- NEW: Get selected Tally collections ---
            const accessibleTallyCollections = Object.entries(selectedTallyCollections)
                .filter(([_, isSelected]) => isSelected)
                .map(([collectionName, _]) => collectionName);
            // --- END NEW ---

            const payload = {
                subscriptionTier: tier,
                subscriptionExpiryDate: expiryDateISO,
                enableWhatsApp: enableWhatsApp,
                accessibleTallyCollections: accessibleTallyCollections, // <-- ADDED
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
            <Card className="w-full max-w-md bg-gray-800 border-gray-700 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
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
                <CardContent className="flex-grow overflow-y-auto">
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

                        {/* --- NEW TALLY PERMISSIONS SECTION --- */}
                        <div className="space-y-2 pt-4 border-t border-gray-700">
                            <Label className="text-white">Tally Data Access</Label>
                            <p className="text-xs text-gray-400">Select which Tally collections this firm can access.</p>
                            {loadingTally ? (
                                <div className="flex items-center justify-center h-20">
                                    <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
                                </div>
                            ) : (
                                <ScrollArea className="h-32 w-full rounded-md border border-gray-700 bg-gray-900 p-2">
                                    {allTallyCollections.length > 0 ? (
                                        allTallyCollections.map(collectionName => (
                                            <div key={collectionName} className="flex items-center space-x-2 p-1.5">
                                                <Checkbox
                                                    id={`tally-${collectionName}`}
                                                    checked={!!selectedTallyCollections[collectionName]}
                                                    onCheckedChange={(checked) => handleTallyCheckChange(collectionName, !!checked)}
                                                    className="border-gray-500"
                                                />
                                                <Label htmlFor={`tally-${collectionName}`} className="text-sm font-medium text-gray-300">
                                                    {collectionName}
                                                </Label>
                                            </div>
                                        ))
                                    ) : (
                                        <p className="text-sm text-gray-500 text-center p-4">No Tally collections found.</p>
                                    )}
                                </ScrollArea>
                            )}
                        </div>
                        {/* --- END NEW TALLY SECTION --- */}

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