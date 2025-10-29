// components/modals/create-replacement-stock-modal.tsx
"use client"

import React, { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea"; // Use Textarea for multi-line SN input
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { X, Plus, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox"; // Reuse existing combobox

interface ProductOption {
    value: string; // Product ID
    label: string; // Product Name - Model (Company)
}

interface CreateReplacementStockModalProps {
    onClose: () => void;
    onSubmitSuccess: () => void; // Callback on successful submission
}

export function CreateReplacementStockModal({ onClose, onSubmitSuccess }: CreateReplacementStockModalProps) {
    const { toast } = useToast();
    const [products, setProducts] = useState<ProductOption[]>([]);
    const [selectedProductId, setSelectedProductId] = useState<string>("");
    const [serialNumbersInput, setSerialNumbersInput] = useState<string>(""); // Use Textarea for input
    const [loading, setLoading] = useState(false);
    const [loadingProducts, setLoadingProducts] = useState(true);

    useEffect(() => {
        const fetchProducts = async () => {
            setLoadingProducts(true);
            try {
                const res = await fetch('/api/firm-admin/products');
                if (!res.ok) throw new Error("Failed to fetch products");
                const data = await res.json();
                const options = data.map((p: any) => ({
                    value: p.id,
                    label: `${p.name} - ${p.modelNo} (${p.companyName})`,
                }));
                setProducts(options);
            } catch (error: any) {
                toast({ title: "Error", description: `Could not load products: ${error.message}`, variant: "destructive" });
            } finally {
                setLoadingProducts(false);
            }
        };
        fetchProducts();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose, toast]);

    // Parse serial numbers from textarea
    const serialNumbers = useMemo(() => {
        return serialNumbersInput
            .split(/[\n,;\s]+/) // Split by newline, comma, semicolon, or space
            .map(sn => sn.trim())
            .filter(sn => sn); // Remove empty strings
    }, [serialNumbersInput]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedProductId) {
            toast({ title: "Validation Error", description: "Please select a product.", variant: "destructive" });
            return;
        }
        if (serialNumbers.length === 0) {
            toast({ title: "Validation Error", description: "Please enter at least one valid serial number.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const response = await fetch("/api/firm-admin/replacement-stock", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ productId: selectedProductId, serialNumbers }),
            });

            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to add replacement stock.");
            }

            toast({ title: "Success", description: result.message || "Replacement stock added." });
            onSubmitSuccess(); // Call the success callback
            onClose(); // Close modal

        } catch (error: any) {
            toast({ title: "Error Adding Stock", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[60]" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Add Replacement Stock</CardTitle>
                            <CardDescription className="text-gray-400">Add new units available for replacement.</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
                    {loadingProducts ? (
                         <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
                    ) : (
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="product" className="text-white">Product *</Label>
                                <Combobox
                                    value={selectedProductId}
                                    onChange={setSelectedProductId}
                                    options={products}
                                    placeholder="Select a product..."
                                    emptyText="No products found."
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="serialNumbers" className="text-white">Serial Numbers *</Label>
                                <Textarea
                                    id="serialNumbers"
                                    value={serialNumbersInput}
                                    onChange={(e) => setSerialNumbersInput(e.target.value)}
                                    placeholder="Enter each serial number on a new line, or separate by comma, semicolon, or space."
                                    className="bg-gray-700 border-gray-600 text-white min-h-[100px]"
                                    required
                                />
                                <p className="text-xs text-gray-400">Found {serialNumbers.length} valid serial number(s).</p>
                            </div>

                            <div className="flex justify-end space-x-4 pt-4">
                                <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                                <Button type="submit" disabled={loading || loadingProducts || !selectedProductId || serialNumbers.length === 0} className="bg-red-600 hover:bg-red-700">
                                    {loading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Adding...</> : <><Plus className="h-4 w-4 mr-2" />Add Stock</>}
                                </Button>
                            </div>
                        </form>
                     )}
                </CardContent>
            </Card>
        </div>
    );
}