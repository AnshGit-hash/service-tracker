"use client"

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, Edit, Save, XCircle } from "lucide-react";

// --- Interfaces ---
interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
}

interface ServicedProduct {
    clientId: string;
    productId: string;
    productName: string;
    modelNo: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    baseServiceCharge: number;
}

interface Company {
    id: string;
    name: string;
}

interface ServicedProductCardProps {
    product: ServicedProduct;
    allCompanies: Company[]; // <-- NEW PROP
    onUpdate: (clientId: string, updatedProduct: ServicedProduct) => void;
    onRemove: (clientId: string) => void;
}

export function ServicedProductCard({ product, allCompanies, onUpdate, onRemove }: ServicedProductCardProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [editState, setEditState] = useState(product);

    const handleQuantityChange = (qty: number) => {
        const newQuantity = Math.max(1, qty);
        const oldQuantity = editState.items.length;
        let newItems = [...editState.items];

        if (newQuantity > oldQuantity) {
            const diff = newQuantity - oldQuantity;
            const blankItems = Array(diff).fill({
                serialNumber: '',
                problemDescription: '',
                purchaseDate: '',
                inWarranty: true,
                serviceCharge: 0
            });
            newItems.push(...blankItems);
        } else if (newQuantity < oldQuantity) {
            newItems = newItems.slice(0, newQuantity);
        }
        setEditState(prev => ({ ...prev, quantity: newQuantity, items: newItems }));
    };

    const handleItemChange = (index: number, field: keyof ServicedItem, value: string | boolean) => {
        const newItems = [...editState.items];
        const updatedItem = { ...newItems[index], [field]: value };

        if (field === 'inWarranty') {
            updatedItem.serviceCharge = !value ? editState.baseServiceCharge : 0;
        }

        newItems[index] = updatedItem;
        setEditState(prev => ({ ...prev, items: newItems }));
    };

    const handleCompanyChange = (companyId: string) => {
        const selectedCompany = allCompanies.find(c => c.id === companyId);
        if (selectedCompany) {
            setEditState(prev => ({
                ...prev,
                companyId: selectedCompany.id,
                companyName: selectedCompany.name
            }));
        }
    };

    const handleSave = () => {
        onUpdate(product.clientId, editState);
        setIsEditing(false);
    };

    const handleCancel = () => {
        setEditState(product);
        setIsEditing(false);
    };

    if (!isEditing) {
        return (
            <div className="bg-gray-700/50 p-3 rounded-lg border border-gray-600">
                <div className="flex justify-between items-start">
                    <div>
                        <p className="font-semibold text-white">{product.productName} - {product.modelNo}</p>
                        <p className="text-sm text-gray-400">{product.companyName}</p>
                        <p className="text-xs text-gray-400 mt-2">Qty: {product.quantity}</p>
                        <div className="mt-2 space-y-2 text-xs">
                            {product.items.map((item, index) => (
                                <div key={index} className="text-gray-300 border-t border-gray-600/50 pt-1">
                                    <p><span className="font-medium text-gray-200">SN:</span> {item.serialNumber || 'N/A'}</p>
                                    <p><span className="font-medium text-gray-200">Problem:</span> {item.problemDescription || 'No description'}</p>
                                    <p>
                                        <span className="font-medium text-gray-200">Purchased:</span> {item.purchaseDate || 'N/A'} (<span className={item.inWarranty ? 'text-green-400' : 'text-yellow-400'}>{item.inWarranty ? 'In Warranty' : 'Out of Warranty'}</span>)
                                        {item.serviceCharge > 0 && (
                                            <span className="text-yellow-400 ml-2">(Charge: ₹{item.serviceCharge})</span>
                                        )}
                                    </p>
                                </div>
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

    return (
        <div className="bg-gray-700/80 p-4 rounded-lg border border-red-500 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Product Name & Model (Read-Only for now, or you can make them editable if needed) */}
                <div>
                     <Label className="text-white text-xs">Product Details</Label>
                     <p className="font-semibold text-white mt-1">{product.productName} - {product.modelNo}</p>
                </div>
                
                {/* NEW: Editable Company Selection */}
                <div className="space-y-2">
                    <Label className="text-white text-xs">Company *</Label>
                    <Select value={editState.companyId} onValueChange={handleCompanyChange}>
                        <SelectTrigger className="bg-gray-800 border-gray-600 text-white h-9">
                            <SelectValue placeholder="Select Company" />
                        </SelectTrigger>
                        <SelectContent className="bg-gray-700 border-gray-600 text-white">
                            {allCompanies.map((company) => (
                                <SelectItem key={company.id} value={company.id}>
                                    {company.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            </div>

            <div className="space-y-2">
                <Label className="text-white text-xs">Quantity *</Label>
                <Input type="number" min="1" value={editState.quantity} onChange={(e) => handleQuantityChange(Number(e.target.value))} className="bg-gray-800 border-gray-600 text-white w-24" required />
            </div>

            <div className="space-y-3">
                <Label className="text-white text-xs">Item Details *</Label>
                {editState.items.map((item, index) => (
                    <div key={index} className="space-y-3 p-3 bg-gray-900/50 rounded-md border border-gray-700">
                        <div className="flex justify-between items-center">
                            <p className="text-sm font-semibold text-white">Item {index + 1}</p>
                            {item.serviceCharge > 0 && (
                                <p className="text-sm font-semibold text-yellow-400">Charge: ₹{item.serviceCharge}</p>
                            )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor={`edit-serial-${index}`} className="text-white text-xs">Serial Number</Label>
                                <Input id={`edit-serial-${index}`} value={item.serialNumber} onChange={(e) => handleItemChange(index, 'serialNumber', e.target.value)} placeholder={`Serial Number ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor={`edit-purchaseDate-${index}`} className="text-white text-xs">Purchase Date</Label>
                                <Input id={`edit-purchaseDate-${index}`} type="date" value={item.purchaseDate} onChange={(e) => handleItemChange(index, 'purchaseDate', e.target.value)} className="bg-gray-800 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2 md:col-span-2">
                                <Label htmlFor={`edit-problem-${index}`} className="text-white text-xs">Problem Description</Label>
                                <Textarea id={`edit-problem-${index}`} value={item.problemDescription} onChange={(e) => handleItemChange(index, 'problemDescription', e.target.value)} placeholder={`Problem for SN ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" rows={2} required />
                            </div>
                            <div className="flex items-center space-x-2">
                                <Checkbox id={`edit-warranty-${index}`} checked={item.inWarranty} onCheckedChange={(checked) => handleItemChange(index, 'inWarranty', Boolean(checked))} />
                                <Label htmlFor={`edit-warranty-${index}`} className="text-white text-xs">In Warranty</Label>
                            </div>
                        </div>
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