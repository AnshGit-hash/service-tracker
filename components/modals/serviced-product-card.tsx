"use client"

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea"; // Import Textarea
import { Trash2, Edit, Save, XCircle } from "lucide-react";

// --- CHANGE 1: Update the interface to handle an array of descriptions ---
interface ServicedProduct {
    clientId: string;
    productId: string;
    productName: string;
    model: string;
    companyId: string;
    companyName: string;
    quantity: number;
    serialNumbers: string[];
    purchaseDate: string;
    inWarranty: boolean;
    problemDescriptions: string[]; // Changed from a single string to an array
}

interface ServicedProductCardProps {
    product: ServicedProduct;
    onUpdate: (clientId: string, updatedProduct: ServicedProduct) => void;
    onRemove: (clientId: string) => void;
}

export function ServicedProductCard({ product, onUpdate, onRemove }: ServicedProductCardProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [editState, setEditState] = useState(product);

    // --- CHANGE 2: Update quantity handler to also manage problemDescriptions array ---
    const handleQuantityChange = (qty: number) => {
        const newQuantity = Math.max(1, qty);
        const oldQuantity = editState.serialNumbers.length;
        let newSerials = [...editState.serialNumbers];
        let newDescriptions = [...editState.problemDescriptions]; // Handle descriptions

        if (newQuantity > oldQuantity) {
            const diff = newQuantity - oldQuantity;
            newSerials.push(...Array(diff).fill(''));
            newDescriptions.push(...Array(diff).fill('')); // Add empty description fields
        } else if (newQuantity < oldQuantity) {
            newSerials = newSerials.slice(0, newQuantity);
            newDescriptions = newDescriptions.slice(0, newQuantity); // Remove description fields
        }
        setEditState(prev => ({ ...prev, quantity: newQuantity, serialNumbers: newSerials, problemDescriptions: newDescriptions }));
    };

    const handleSerialNumberChange = (index: number, value: string) => {
        const newSerials = [...editState.serialNumbers];
        newSerials[index] = value;
        setEditState(prev => ({ ...prev, serialNumbers: newSerials }));
    };

    // --- CHANGE 3: Add a handler for individual problem description changes ---
    const handleDescriptionChange = (index: number, value: string) => {
        const newDescriptions = [...editState.problemDescriptions];
        newDescriptions[index] = value;
        setEditState(prev => ({ ...prev, problemDescriptions: newDescriptions }));
    };

    const handleSave = () => {
        onUpdate(product.clientId, editState);
        setIsEditing(false);
    };

    const handleCancel = () => {
        setEditState(product); // Revert changes
        setIsEditing(false);
    };

    // Display mode when not editing
    if (!isEditing) {
        return (
            <div className="bg-gray-700/50 p-3 rounded-lg border border-gray-600">
                <div className="flex justify-between items-start">
                    <div>
                        <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                        <p className="text-sm text-gray-400">{product.companyName}</p>
                        <p className="text-xs text-gray-400 mt-2">Qty: {product.quantity}</p>
                        {/* --- CHANGE 4: Display serials with their descriptions --- */}
                        <div className="mt-2 space-y-1 text-xs">
                            {product.serialNumbers.map((serial, index) => (
                                <p key={index} className="text-gray-300">
                                    <span className="font-medium text-gray-200">SN: {serial || 'N/A'}</span> - {product.problemDescriptions[index] || 'No description'}
                                </p>
                            ))}
                        </div>
                    </div>
                    <div className="flex gap-1">
                        <Button type="button" variant="ghost" size="icon" className="text-gray-400 hover:text-white" onClick={() => setIsEditing(true)}><Edit className="h-4 w-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => onRemove(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                </div>
            </div>
        );
    }

    // Edit mode
    return (
        <div className="bg-gray-700/80 p-4 rounded-lg border border-red-500 space-y-4">
            <div>
                <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                <p className="text-sm text-gray-400">{product.companyName}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                    <Label className="text-white text-xs">Quantity *</Label>
                    <Input type="number" min="1" value={editState.quantity} onChange={(e) => handleQuantityChange(Number(e.target.value))} className="bg-gray-800 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                    <Label className="text-white text-xs">Purchase Date *</Label>
                    <Input type="date" value={editState.purchaseDate} onChange={(e) => setEditState(p => ({ ...p, purchaseDate: e.target.value }))} className="bg-gray-800 border-gray-600 text-white" required />
                </div>
                <div className="flex items-end pb-2">
                    <div className="flex items-center space-x-2">
                        <Checkbox id={`inWarranty-${product.clientId}`} checked={editState.inWarranty} onCheckedChange={(c) => setEditState(p => ({ ...p, inWarranty: Boolean(c) }))} />
                        <Label htmlFor={`inWarranty-${product.clientId}`} className="text-white">In Warranty</Label>
                    </div>
                </div>
            </div>
            {/* --- CHANGE 5: Render inputs for each serial number and its description --- */}
            <div className="space-y-3">
                <Label className="text-white text-xs">Serial Numbers & Problem Descriptions *</Label>
                {editState.serialNumbers.map((sn, snIndex) => (
                    <div key={snIndex} className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2 bg-gray-900/50 rounded">
                        <Input
                            value={sn}
                            onChange={(e) => handleSerialNumberChange(snIndex, e.target.value)}
                            placeholder={`Serial Number ${snIndex + 1}`}
                            className="bg-gray-800 border-gray-600 text-white"
                            required
                        />
                        <Textarea
                            value={editState.problemDescriptions[snIndex]}
                            onChange={(e) => handleDescriptionChange(snIndex, e.target.value)}
                            placeholder={`Problem for SN ${snIndex + 1}`}
                            className="bg-gray-800 border-gray-600 text-white"
                            rows={1}
                            required
                        />
                    </div>
                ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={handleCancel}><XCircle className="h-4 w-4 mr-2" />Cancel</Button>
                <Button type="button" onClick={handleSave} className="bg-green-600 hover:bg-green-700"><Save className="h-4 w-4 mr-2" />Save Changes</Button>
            </div>
        </div>
    );
}
