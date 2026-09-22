"use client"

import React, { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { X, Plus, Trash2, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Firm {
    _id: string;
    name: string;
    address: string;
}

interface PreRequestUnit {
    id: string;
    serialNumber: string;
    problemDescription: string;
    inWarranty: boolean;
}

interface PreRequestProduct {
    id: string;
    productName: string;
    modelNo: string;
    companyName: string;
    units: PreRequestUnit[];
}

interface CreatePreServiceRequestModalProps {
    onClose: () => void;
    onSuccess: () => void;
}

function newUnit(): PreRequestUnit {
    return { id: `${Date.now()}-${Math.random()}`, serialNumber: "", problemDescription: "", inWarranty: true };
}

function newProduct(): PreRequestProduct {
    return { id: `${Date.now()}-${Math.random()}`, productName: "", modelNo: "", companyName: "", units: [newUnit()] };
}

export function CreatePreServiceRequestModal({ onClose, onSuccess }: CreatePreServiceRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [firms, setFirms] = useState<Firm[]>([]);
    const [selectedFirmId, setSelectedFirmId] = useState<string>("");
    const [products, setProducts] = useState<PreRequestProduct[]>([newProduct()]);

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

    const handleAddProduct = () => setProducts(prev => [...prev, newProduct()]);
    const handleRemoveProduct = (id: string) => {
        if (products.length > 1) setProducts(prev => prev.filter(p => p.id !== id));
    };
    const updateProduct = (id: string, field: keyof PreRequestProduct, value: any) => {
        setProducts(prev => prev.map(p => p.id === id ? { ...p, [field]: value } : p));
    };

    const handleAddUnit = (productId: string) => {
        setProducts(prev => prev.map(p => p.id === productId ? { ...p, units: [...p.units, newUnit()] } : p));
    };
    const handleRemoveUnit = (productId: string, unitId: string) => {
        setProducts(prev => prev.map(p => {
            if (p.id !== productId || p.units.length <= 1) return p;
            return { ...p, units: p.units.filter(u => u.id !== unitId) };
        }));
    };
    const updateUnit = (productId: string, unitId: string, field: keyof PreRequestUnit, value: any) => {
        setProducts(prev => prev.map(p => p.id !== productId ? p : {
            ...p,
            units: p.units.map(u => u.id === unitId ? { ...u, [field]: value } : u),
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedFirmId) {
            toast({ title: "Validation Error", description: "Please select a service center.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            // Every unit carries its own serial number and problem description — a
            // real per-unit warranty flag, and the customer's own brand/company text
            // if they gave one — instead of one shared placeholder set for the whole
            // product line.
            const servicedProducts = products.map(p => ({
                productName: p.productName,
                modelNo: p.modelNo,
                quantity: p.units.length,
                companyName: p.companyName.trim(),
                items: p.units.map(u => ({
                    serialNumber: u.serialNumber.trim(),
                    problemDescription: u.problemDescription,
                    inWarranty: u.inWarranty,
                })),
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
                            {products.map((product, productIndex) => (
                                <div key={product.id} className="p-4 border border-gray-600 rounded-lg space-y-4 bg-gray-900/50">
                                    <div className="flex justify-between items-center">
                                        <h4 className="text-sm font-medium text-gray-300">Product #{productIndex + 1}</h4>
                                        {products.length > 1 && (
                                            <Button type="button" variant="ghost" size="sm" onClick={() => handleRemoveProduct(product.id)} className="text-red-400 hover:text-red-300">
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Product Name</Label>
                                            <Input
                                                required
                                                value={product.productName}
                                                onChange={e => updateProduct(product.id, 'productName', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. Dell Monitor"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Model No.</Label>
                                            <Input
                                                required
                                                value={product.modelNo}
                                                onChange={e => updateProduct(product.id, 'modelNo', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. S2240L"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-xs text-gray-400">Brand (Optional)</Label>
                                            <Input
                                                value={product.companyName}
                                                onChange={e => updateProduct(product.id, 'companyName', e.target.value)}
                                                className="bg-gray-700 border-gray-600 text-white h-8"
                                                placeholder="e.g. Dell"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-3">
                                        <Label className="text-xs text-gray-400">Units</Label>
                                        {product.units.map((unit, unitIndex) => (
                                            <div key={unit.id} className="p-3 rounded-md border border-gray-700 bg-gray-900/60 space-y-3">
                                                <div className="flex justify-between items-center">
                                                    <span className="text-xs font-medium text-gray-400">Unit {unitIndex + 1}</span>
                                                    {product.units.length > 1 && (
                                                        <Button type="button" variant="ghost" size="sm" onClick={() => handleRemoveUnit(product.id, unit.id)} className="text-red-400 hover:text-red-300 h-6 px-2">
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        </Button>
                                                    )}
                                                </div>
                                                <div className="space-y-2">
                                                    <Label className="text-xs text-gray-400">Serial Number (Optional)</Label>
                                                    <Input
                                                        value={unit.serialNumber}
                                                        onChange={e => updateUnit(product.id, unit.id, 'serialNumber', e.target.value)}
                                                        className="bg-gray-700 border-gray-600 text-white h-8"
                                                        placeholder="e.g. CN-0Y..."
                                                    />
                                                </div>
                                                <div className="space-y-2">
                                                    <Label className="text-xs text-gray-400">Problem Description</Label>
                                                    <Textarea
                                                        required
                                                        value={unit.problemDescription}
                                                        onChange={e => updateUnit(product.id, unit.id, 'problemDescription', e.target.value)}
                                                        className="bg-gray-700 border-gray-600 text-white"
                                                        rows={2}
                                                        placeholder="Describe the issue..."
                                                    />
                                                </div>
                                                <div className="flex items-center space-x-2">
                                                    <Checkbox
                                                        id={`warranty-${unit.id}`}
                                                        checked={unit.inWarranty}
                                                        onCheckedChange={checked => updateUnit(product.id, unit.id, 'inWarranty', Boolean(checked))}
                                                    />
                                                    <Label htmlFor={`warranty-${unit.id}`} className="text-xs text-gray-400">Still in warranty (confirmed at desk)</Label>
                                                </div>
                                            </div>
                                        ))}
                                        <Button type="button" variant="outline" size="sm" onClick={() => handleAddUnit(product.id)} className="w-full border-dashed border-gray-600 text-gray-400 hover:bg-gray-800">
                                            <Plus className="h-3.5 w-3.5 mr-2" /> Add Another Unit
                                        </Button>
                                    </div>
                                </div>
                            ))}
                            <Button type="button" variant="outline" onClick={handleAddProduct} className="w-full border-dashed border-gray-600 text-gray-400 hover:bg-gray-800">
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
