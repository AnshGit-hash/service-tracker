"use client"

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { X, Truck, Save } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface EditTransportChallanModalProps {
    challan: any;
    onClose: () => void;
    onSuccess: () => void;
}

export function EditTransportChallanModal({ challan, onClose, onSuccess }: EditTransportChallanModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [notes, setNotes] = useState(challan.notes || "");

    // Note: Editing items in a challan is complex because items might have moved status. 
    // For this version, we allow editing Notes. 
    // To Edit Items, it's often safer to Delete and Re-create the challan to ensure stock consistency.
    
    const handleSubmit = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ notes })
            });

            if (!res.ok) throw new Error("Failed to update challan");

            toast({ title: "Success", description: "Challan updated successfully." });
            onSuccess();
            onClose();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-lg bg-gray-900 border-gray-800 text-white shadow-2xl">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <Truck className="h-6 w-6 text-blue-500" /> 
                            Edit Challan: {challan.challanNumber}
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-6">
                    <div className="space-y-1">
                        <Label className="text-gray-400">Receiver</Label>
                        <div className="text-lg font-medium">{challan.serviceCenterName}</div>
                    </div>

                    <div className="space-y-1">
                        <Label className="text-gray-400">Items Included</Label>
                        <div className="p-3 bg-gray-800 rounded-md text-sm text-gray-300 max-h-40 overflow-y-auto">
                            <ul className="list-disc pl-4 space-y-1">
                                {challan.items.map((item: any, idx: number) => (
                                    <li key={idx}>
                                        <span className="text-white">{item.productName}</span> 
                                        <span className="text-gray-500"> ({item.serialNumber})</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <p className="text-xs text-yellow-500 mt-2">
                            * To add/remove items, please delete this challan and create a new one to ensure stock counts are accurate.
                        </p>
                    </div>

                    <div className="space-y-2">
                        <Label>Notes / Instructions</Label>
                        <Textarea 
                            value={notes} 
                            onChange={e => setNotes(e.target.value)}
                            placeholder="Update notes..."
                            className="bg-gray-800 border-gray-700 min-h-[100px]"
                        />
                    </div>

                    <div className="pt-4 flex justify-end gap-3 border-t border-gray-800">
                        <Button variant="ghost" onClick={onClose}>Cancel</Button>
                        <Button onClick={handleSubmit} disabled={loading} className="bg-blue-600 hover:bg-blue-700">
                            {loading ? "Saving..." : <><Save className="w-4 h-4 mr-2" /> Save Changes</>}
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}