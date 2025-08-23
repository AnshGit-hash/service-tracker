"use client"

import type React from "react"
import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X, Trash2 } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"

// --- Interfaces (Updated) ---
interface Product {
    id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number;
}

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
    model: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    baseServiceCharge: number;
}

interface ServiceRequestForEdit {
    id: string;
    requesterInfo: {
        _id: string;
        name?: string;
        phone?: string;
        address?: string;
        email?: string;
        type: 'customer' | 'dealer';
    };
    servicedProducts: any[];
    billReferenceNo?: string | null;
    overallServiceCharge?: number;
}

interface EditServiceRequestModalProps {
    service: ServiceRequestForEdit;
    onClose: () => void;
    onSubmit: () => void;
}

export function EditServiceRequestModal({ service, onClose, onSubmit }: EditServiceRequestModalProps) {
    const { user } = useAuth();
    const { toast } = useToast();

    const [firmType, setFirmType] = useState<string | null>(null);
    const [allProducts, setAllProducts] = useState<Product[]>([]);

    const [requesterType, setRequesterType] = useState(service.requesterInfo.type);
    const [customerInfo, setCustomerInfo] = useState({
        name: service.requesterInfo?.name || "",
        phone: service.requesterInfo?.phone || "",
        address: service.requesterInfo?.address || "",
        email: service.requesterInfo?.email || ""
    });

    const [billReferenceNo, setBillReferenceNo] = useState(service.billReferenceNo || "");
    const [overallServiceCharge, setOverallServiceCharge] = useState(service.overallServiceCharge?.toString() || "");
    const [loading, setLoading] = useState(false);
    const [comboboxKey, setComboboxKey] = useState(0);
    const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);

    useEffect(() => {
        const initialize = async () => {
            if (user?.firmId) {
                const res = await fetch(`/api/firms/${user.firmId}`);
                if (res.ok) setFirmType((await res.json()).type);
            }
            const productsResponse = await fetch(`/api/firm-admin/products`);
            if (productsResponse.ok) {
                const productsData: Product[] = await productsResponse.json();
                setAllProducts(productsData);

                if (service.servicedProducts) {
                    setServicedProducts(service.servicedProducts.map(p => {
                        const productDetails = productsData.find((ap: Product) => ap.id === p.productId);
                        return {
                            clientId: `product-${p.productId}-${Math.random()}`,
                            productId: p.productId,
                            productName: p.productName,
                            model: p.model,
                            companyId: p.companyId,
                            companyName: p.companyName,
                            quantity: p.items.length,
                            baseServiceCharge: productDetails?.serviceCharge || 0,
                            items: p.items.map((item: any) => ({
                                ...item,
                                purchaseDate: item.purchaseDate ? new Date(item.purchaseDate).toISOString().split('T')[0] : "",
                                serviceCharge: item.serviceCharge || 0
                            }))
                        };
                    }));
                }
            }
        };
        initialize();
    }, [user, service.servicedProducts]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const totalServiceCharge = useMemo(() => {
        const totalItemCharges = servicedProducts.reduce((total, product) => {
            const productTotal = product.items.reduce((itemTotal, item) => itemTotal + item.serviceCharge, 0);
            return total + productTotal;
        }, 0);
        return totalItemCharges + (Number(overallServiceCharge) || 0);
    }, [servicedProducts, overallServiceCharge]);

    const isFormValid = useMemo(() => {
        if (!customerInfo.name.trim() || !customerInfo.phone.trim() || !customerInfo.address.trim()) return false;
        if (servicedProducts.length === 0) return false;
        for (const product of servicedProducts) {
            if (product.items.some(item => !item.serialNumber.trim() || !item.problemDescription.trim() || !item.purchaseDate)) return false;
        }
        return true;
    }, [customerInfo, servicedProducts]);

    const productOptions = useMemo(() => {
        const selectedProductIds = new Set(servicedProducts.map(p => p.productId));
        return allProducts.filter(p => !selectedProductIds.has(p.id)).map(p => ({ value: p.id, label: `${p.name} - ${p.model} (${p.companyName})` }));
    }, [allProducts, servicedProducts]);

    const handleAddProduct = (productId: string) => {
        const product = allProducts.find(p => p.id === productId);
        if (!product) return;
        setServicedProducts(prev => [...prev, {
            clientId: `product-${Date.now()}`, productId: product.id, productName: product.name, model: product.model,
            companyId: product.companyId, companyName: product.companyName, quantity: 1,
            baseServiceCharge: product.serviceCharge,
            items: [{ serialNumber: '', problemDescription: '', purchaseDate: '', inWarranty: true, serviceCharge: 0 }]
        }]);
        setComboboxKey(prev => prev + 1);
    };

    const handleProductUpdate = (clientId: string, field: keyof ServicedProduct, value: any) => {
        setServicedProducts(prev => prev.map(p => {
            if (p.clientId === clientId && field === 'quantity') {
                const newQuantity = Math.max(1, Number(value) || 1);
                const currentLength = p.items.length;
                let newItems = [...p.items];
                if (newQuantity > currentLength) {
                    newItems.push(...Array(newQuantity - currentLength).fill({ serialNumber: '', problemDescription: '', purchaseDate: '', inWarranty: true, serviceCharge: 0 }));
                } else if (newQuantity < currentLength) {
                    newItems = newItems.slice(0, newQuantity);
                }
                return { ...p, quantity: newQuantity, items: newItems };
            }
            return p;
        }));
    };

    const handleItemChange = (clientId: string, itemIndex: number, field: keyof ServicedItem, value: string | boolean) => {
        setServicedProducts(currentProducts =>
            currentProducts.map(p => {
                if (p.clientId === clientId) {
                    const newItems = p.items.map((item, index) => {
                        if (index === itemIndex) {
                            const updatedItem = { ...item, [field]: value };
                            if (field === 'inWarranty') {
                                updatedItem.serviceCharge = !value ? p.baseServiceCharge : 0;
                            }
                            return updatedItem;
                        }
                        return item;
                    });
                    return { ...p, items: newItems };
                }
                return p;
            })
        );
    };

    const handleRemoveProduct = (clientId: string) => {
        setServicedProducts(prev => prev.filter(p => p.clientId !== clientId));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isFormValid) {
            toast({ title: "Validation Error", description: "Please fill all required fields.", variant: "destructive" });
            return;
        }
        setLoading(true);
        try {
            // --- CHANGE: Check if contact info was actually changed ---
            const contactHasChanged =
                customerInfo.name !== service.requesterInfo.name ||
                customerInfo.phone !== service.requesterInfo.phone ||
                customerInfo.address !== service.requesterInfo.address ||
                customerInfo.email !== service.requesterInfo.email ||
                requesterType !== service.requesterInfo.type;

            const contactUpdateData = {
                contactId: service.requesterInfo._id,
                ...customerInfo,
                type: requesterType,
            };
            const contactRes = await fetch('/api/firm-admin/contacts', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(contactUpdateData),
            });
            if (!contactRes.ok) {
                throw new Error("Failed to update contact in directory.");
            }

            const requestData = {
                contactId: service.requesterInfo._id,
                servicedProducts: servicedProducts.map(({ clientId, baseServiceCharge, ...p }) => p),
                billReferenceNo,
                overallServiceCharge: Number(overallServiceCharge) || 0,
            };
            const response = await fetch(`/api/employee/service-requests/${service.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestData),
            });
            if (!response.ok) {
                throw new Error("Failed to update service request");
            }

            // --- CHANGE: Trigger background PDF update if contact changed ---
            if (contactHasChanged) {
                toast({
                    title: "Updating PDFs...",
                    description: "Contact info changed. Updating all related RMA slips in the background.",
                });
                // Fire-and-forget this request. No need to await it.
                fetch('/api/employee/service-requests/bulk-update-pdfs', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contactId: service.requesterInfo._id,
                        currentServiceId: service.id
                    }),
                }).catch(err => console.error("Background PDF update failed:", err));
            }

            onSubmit();
            toast({ title: "Success", description: "Service request and contact details updated." });
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <CardTitle className="text-white">Edit Service Request</CardTitle>
                        <Button variant="ghost" size="sm" onClick={onClose}><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Requester Information</h3>
                            {firmType === 'distributor' && (
                                <RadioGroup
                                    value={requesterType}
                                    onValueChange={(v) => setRequesterType(v as 'customer' | 'dealer')}
                                    className="flex gap-4 mb-4"
                                >
                                    <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1-edit" /><Label htmlFor="r1-edit" className="text-white">Customer</Label></div>
                                    <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2-edit" /><Label htmlFor="r2-edit" className="text-white">Dealer</Label></div>
                                </RadioGroup>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2"><Label htmlFor="customerName-edit" className="text-white">Name *</Label><Input id="customerName-edit" value={customerInfo.name} onChange={(e) => setCustomerInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="phone-edit" className="text-white">Phone *</Label><Input id="phone-edit" value={customerInfo.phone} onChange={(e) => setCustomerInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="email-edit" className="text-white">Email (Optional)</Label><Input id="email-edit" type="email" value={customerInfo.email} onChange={(e) => setCustomerInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                                <div className="space-y-2 md:col-span-2"><Label htmlFor="address-edit" className="text-white">Address *</Label><Textarea id="address-edit" value={customerInfo.address} onChange={(e) => setCustomerInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} required /></div>
                            </div>
                        </div>

                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <div className="flex justify-between items-center">
                                <h3 className="text-lg font-medium text-white">Products for Service</h3>
                                <Combobox
                                    key={comboboxKey} value="" onChange={handleAddProduct}
                                    options={productOptions} placeholder="Search to add a product..."
                                    emptyText="No products found."
                                />
                            </div>
                            <div className="space-y-4">
                                {servicedProducts.map((product) => (
                                    <div key={product.clientId} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600 space-y-4">
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                                                <p className="text-sm text-gray-400">{product.companyName}</p>
                                            </div>
                                            <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => handleRemoveProduct(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                            <div className="space-y-2"><Label className="text-white text-xs">Quantity *</Label><Input type="number" min="1" value={product.quantity} onChange={(e) => handleProductUpdate(product.clientId, 'quantity', e.target.value)} className="bg-gray-800 border-gray-600 text-white" required /></div>
                                        </div>
                                        <div className="space-y-3">
                                            <Label className="text-white text-xs">Item Details *</Label>
                                            {product.items.map((item, index) => (
                                                <div key={index} className="space-y-3 p-3 bg-gray-900/50 rounded-md border border-gray-700">
                                                    <div className="flex justify-between items-center">
                                                        <p className="text-sm font-semibold text-white">Item {index + 1}</p>
                                                        {item.serviceCharge > 0 && (
                                                            <p className="text-sm font-semibold text-yellow-400">Charge: ₹{item.serviceCharge}</p>
                                                        )}
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                        <div className="space-y-2">
                                                            <Label className="text-white text-xs">Serial Number</Label>
                                                            <Input value={item.serialNumber} onChange={(e) => handleItemChange(product.clientId, index, 'serialNumber', e.target.value)} placeholder={`Serial Number ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" required />
                                                        </div>
                                                        <div className="space-y-2">
                                                            <Label className="text-white text-xs">Purchase Date</Label>
                                                            <Input type="date" value={item.purchaseDate} onChange={(e) => handleItemChange(product.clientId, index, 'purchaseDate', e.target.value)} className="bg-gray-800 border-gray-600 text-white" required />
                                                        </div>
                                                        <div className="space-y-2 md:col-span-2">
                                                            <Label className="text-white text-xs">Problem Description</Label>
                                                            <Textarea value={item.problemDescription} onChange={(e) => handleItemChange(product.clientId, index, 'problemDescription', e.target.value)} placeholder={`Problem for SN ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" rows={2} required />
                                                        </div>
                                                        <div className="flex items-center space-x-2">
                                                            <Checkbox checked={item.inWarranty} onCheckedChange={(checked) => handleItemChange(product.clientId, index, 'inWarranty', Boolean(checked))} />
                                                            <Label className="text-white text-xs">In Warranty</Label>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Bill & Charges</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                                <div className="space-y-2">
                                    <Label htmlFor="billReferenceNo-edit" className="text-white">Bill Reference No. (Optional)</Label>
                                    <Input id="billReferenceNo-edit" value={billReferenceNo} onChange={(e) => setBillReferenceNo(e.target.value)} className="bg-gray-800 border-gray-600 text-white" />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="overallServiceCharge-edit" className="text-white">Overall Service Charge (Rs.)</Label>
                                    <Input id="overallServiceCharge-edit" type="number" value={overallServiceCharge} onChange={(e) => setOverallServiceCharge(e.target.value)} className="bg-gray-800 border-gray-600 text-white" placeholder="e.g., 150" />
                                </div>
                                <div className="md:col-span-2 text-right">
                                    <p className="text-sm text-gray-400">Grand Total (Items + Overall)</p>
                                    <p className="text-2xl font-bold text-white">Rs. {totalServiceCharge.toFixed(2)}</p>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={!isFormValid || loading} className="bg-red-600 hover:bg-red-700 disabled:bg-gray-500 disabled:cursor-not-allowed">{loading ? "Saving..." : "Save Changes"}</Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
