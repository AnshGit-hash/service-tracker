"use client"

import React, { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { X, Plus, Trash2, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Firm {
    _id: string;
    name: string;
    address: string;
}

interface PreRequestItem {
    id: string;
    productName: string;
    modelNo: string;
    serialNumber: string; // <-- NEW FIELD
    quantity: number;
    problemDescription: string;
}

interface CreatePreServiceRequestModalProps {
    onClose: () => void;
    onSuccess: () => void;
}

export function CreatePreServiceRequestModal({ onClose, onSuccess }: CreatePreServiceRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [firms, setFirms] = useState<Firm[]>([]);
    const [selectedFirmId, setSelectedFirmId] = useState<string>("");
    
    // Initial product state with serialNumber
    const [items, setItems] = useState<PreRequestItem[]>([
        { id: '1', productName: '', modelNo: '', serialNumber: '', quantity: 1, problemDescription: '' }
    ]);

    useEffect(() => {
        const fetchFirms = async () => {
            try {
                const res = await fetch('/api/public/firms');
                if (res.ok) {
                    setFirms(await res.json());
                }
            } catch (error) {
                console.error("Failed to load firms", error);
            }
        };
        fetchFirms();
    }, []);

    const handleAddItem = () => {
        setItems(prev => [...prev, { 
            id: Date.now().toString(), 
            productName: '', 
            modelNo: '', 
            serialNumber: '', // Initialize empty
            quantity: 1, 
            problemDescription: '' 
        }]);
    };

    const handleRemoveItem = (id: string) => {
        if (items.length > 1) {
            setItems(prev => prev.filter(i => i.id !== id));
        }
    };

    const updateItem = (id: string, field: keyof PreRequestItem, value: any) => {
        setItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedFirmId) {
            toast({ title: "Validation Error", description: "Please select a service center.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            // Map items to the structure expected by the backend
            const servicedProducts = items.map(item => ({
                productName: item.productName,
                modelNo: item.modelNo,
                quantity: item.quantity,
                companyName: "Customer Specified", // Default
                items: Array.from({ length: item.quantity }).map((_, index) => ({
                    // Use the entered serial number for the first item, others get placeholder
                    serialNumber: (index === 0 && item.serialNumber) ? item.serialNumber : "Pending Check-in",
                    problemDescription: item.problemDescription,
                    inWarranty: false // Default, confirmed at desk
                }))
            }));

            const response = await fetch("/api/customer/pre-service-requests", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    firmId: selectedFirmId,
                    servicedProducts
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.error || "Failed to create request");
            }

            toast({ 
                title: "Pre-Request Created!", 
                description: `Your Code: ${result.preRmaCode}. Use this at the service center.` 
            });
            onSuccess();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700" onClick={e => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <CardTitle className="text-white">Start New Service Request</CardTitle>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-2">
                            <Label className="text-white">Select Service Center</Label>
                            <Select value={selectedFirmId} onValueChange={setSelectedFirmId}>
                                <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Choose a firm..." />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-700 border-gray-600 text-white">
                                    {firms.map(firm => (
                                        <SelectItem key={firm._id} value={firm._id}>
                                            {firm.name} ({firm.address})
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-4">
                            <Label className="text-white">Product Details</Label>
                            {items.map((item, index) => (
                                <div key={item.id} className="p-4 border border-gray-600 rounded-lg space-y-4 bg-gray-900/50">
                                    <div className="flex justify-between items-center">
                                        <h4 className="text-sm font-medium text-gray-300">Item #{index + 1}</h4>
                                        {items.length > 1 && (
                                            <Button type="button" variant="ghost" size="sm" onClick={() => handleRemoveItem(item.id)} className="text-red-400 hover:text-red-300">
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Product Name</Label>
                                            <Input 
                                                required
                                                value={item.productName} 
                                                onChange={e => updateItem(item.id, 'productName', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. Dell Monitor"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Model No.</Label>
                                            <Input 
                                                required
                                                value={item.modelNo} 
                                                onChange={e => updateItem(item.id, 'modelNo', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. S2240L"
                                            />
                                        </div>
                                        {/* NEW SERIAL NUMBER INPUT */}
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Serial Number (Optional)</Label>
                                            <Input 
                                                value={item.serialNumber} 
                                                onChange={e => updateItem(item.id, 'serialNumber', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. CN-0Y..."
                                            />
                                        </div>
                                        {/* Adjusted Quantity Input */}
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Quantity</Label>
                                            <Input 
                                                type="number"
                                                min={1}
                                                value={item.quantity} 
                                                onChange={e => updateItem(item.id, 'quantity', parseInt(e.target.value) || 1)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-xs text-gray-400">Problem Description</Label>
                                        <Textarea 
                                            required
                                            value={item.problemDescription} 
                                            onChange={e => updateItem(item.id, 'problemDescription', e.target.value)}
                                            className="bg-gray-700 border-gray-600 text-white"
                                            rows={2}
                                            placeholder="Describe the issue..."
                                        />
                                    </div>
                                </div>
                            ))}
                            <Button type="button" variant="outline" onClick={handleAddItem} className="w-full border-dashed border-gray-600 text-gray-400 hover:bg-gray-800">
                                <Plus className="h-4 w-4 mr-2" /> Add Another Product
                            </Button>
                        </div>

                        <div className="flex justify-end space-x-3 pt-4 border-t border-gray-700">
                            <Button type="button" variant="ghost" onClick={onClose} className="text-white hover:bg-gray-700">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Generate Pre-RMA Code
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}