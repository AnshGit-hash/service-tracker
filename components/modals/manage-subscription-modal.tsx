// components/modals/manage-subscription-modal.tsx
"use client"

import React, { useState } from "react";
import { format } from "date-fns";
import { Calendar as CalendarIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface FirmOrServiceCenter {
    id: string;
    name: string;
    subscriptionTier: 'basic' | 'advanced';
    subscriptionExpiryDate?: string; // Comes as string or undefined
}

interface ManageSubscriptionModalProps {
    firm: FirmOrServiceCenter;
    onClose: () => void;
    onSubmit: () => void; // Callback after successful submission
}

export function ManageSubscriptionModal({ firm, onClose, onSubmit }: ManageSubscriptionModalProps) {
    const { toast } = useToast();
    const [tier, setTier] = useState<'basic' | 'advanced'>(firm.subscriptionTier);
    const [expiryDate, setExpiryDate] = useState<Date | undefined>(
        firm.subscriptionExpiryDate ? new Date(firm.subscriptionExpiryDate) : undefined
    );
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            const payload = {
                subscriptionTier: tier,
                subscriptionExpiryDate: expiryDate ? expiryDate.toISOString() : null,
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

                        <div className="space-y-2">
                            <Label htmlFor="expiryDate" className="text-white">Subscription Expiry Date</Label>
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button
                                        variant={"outline"}
                                        className={cn(
                                            "w-full justify-start text-left font-normal bg-gray-700 border-gray-600 text-white hover:bg-gray-600 hover:text-white",
                                            !expiryDate && "text-gray-400"
                                        )}
                                    >
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {expiryDate ? format(expiryDate, "PPP") : <span>Pick a date</span>}
                                    </Button>
                                </PopoverTrigger>
                                {/* --- FIX: Apply width constraint --- */}
                                <PopoverContent
                                    className="w-auto p-0 bg-gray-800 border-gray-700"
                                    style={{ width: "var(--radix-popover-trigger-width)" }} // Use trigger width
                                    align="start"
                                >
                                {/* --- END FIX --- */}
                                    <Calendar
                                        mode="single"
                                        selected={expiryDate}
                                        onSelect={setExpiryDate}
                                        initialFocus
                                        className="text-white" // Base text color
                                        // classNames can be used here for finer overrides if needed
                                    />
                                </PopoverContent>
                            </Popover>
                             <p className="text-xs text-gray-400">Leave blank for no expiry.</p>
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
    );
}