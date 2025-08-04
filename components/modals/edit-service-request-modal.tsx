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

interface Product {
    id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number;
}

interface ServicedProduct {
    clientId: string; productId: string; productName: string; model: string; companyId: string; companyName: string;
    serviceCharge: number; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean;
}

interface Dealer {
    id: string;
    name: string;
    email: string;
    phone: string;
    address: string;
}

interface ServiceRequestForEdit {
    id: string;
    requesterType: 'customer' | 'dealer';
    requesterInfo: {
        name?: string; phone?: string; address?: string; dealerId?: string; email?: string;
    };
    servicedProducts: Omit<ServicedProduct, 'clientId'>[];
    problemDescription: string;
    billReferenceNo?: string | null;
    estimatedCost?: number | null;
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
    const [allProducts, setAllProducts] = useState<Product[]>([])
    const [allDealers, setAllDealers] = useState<Dealer[]>([])
    const [requesterType, setRequesterType] = useState(service.requesterType);

    const [customerInfo, setCustomerInfo] = useState({
        name: service.requesterInfo.name || "",
        phone: service.requesterInfo.phone || "",
        address: service.requesterInfo.address || "",
        email: service.requesterInfo.email || ""
    });
    const [selectedDealerId, setSelectedDealerId] = useState(service.requesterInfo.dealerId || "");

    const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>(
        service.servicedProducts.map(p => ({
            ...p,
            clientId: `product-${p.productId}-${Math.random()}`,
            purchaseDate: p.purchaseDate ? new Date(p.purchaseDate).toISOString().split('T')[0] : "",
        }))
    );
    const [problemDescription, setProblemDescription] = useState(service.problemDescription);
    const [billReferenceNo, setBillReferenceNo] = useState(service.billReferenceNo || "");
    const [estimatedCost, setEstimatedCost] = useState<string>(service.estimatedCost?.toString() || "");

    const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(
        service.servicedProducts.length > 0 ? service.servicedProducts[0].companyId : null
    );
    const [loading, setLoading] = useState(false);
    const [comboboxKey, setComboboxKey] = useState(0);

    useEffect(() => {
        const initialize = async () => {
            if (user?.firmId) {
                try {
                    const res = await fetch(`/api/firms/${user.firmId}`);
                    if (res.ok) {
                        const firmData = await res.json();
                        setFirmType(firmData.type);
                        if (firmData.type === 'distributor') {
                            fetchDealers();
                        }
                    }
                } catch (error) {
                    console.error("Error fetching firm type:", error);
                }
            }
            fetchProducts();
        };
        initialize();
    }, [user]);

    const isAnyProductOutOfWarranty = useMemo(() => {
        return servicedProducts.some(p => !p.inWarranty);
    }, [servicedProducts]);

    const isFormValid = useMemo(() => {
        if (requesterType === 'customer' && (!customerInfo.name.trim() || !customerInfo.phone.trim() || !customerInfo.address.trim())) { return false; }
        if (requesterType === 'dealer' && !selectedDealerId) { return false; }
        if (!problemDescription.trim()) { return false; }
        if (servicedProducts.length === 0) { return false; }
        for (const product of servicedProducts) {
            if (product.serialNumbers.length === 0 || product.serialNumbers.some(sn => !sn.trim())) { return false; }
        }
        return true;
    }, [requesterType, customerInfo, selectedDealerId, problemDescription, servicedProducts]);

    const fetchProducts = async () => {
        try {
            const response = await fetch(`/api/firm-admin/products`);
            if (response.ok) setAllProducts(await response.json());
        } catch (error) { console.error("Error fetching products:", error); }
    };

    const fetchDealers = async () => {
        try {
            const response = await fetch(`/api/firm-admin/dealers`);
            if (response.ok) setAllDealers(await response.json());
        } catch (error) {
            console.error("Error fetching dealers:", error);
        }
    };

    const handleDealerSelect = (dealerId: string) => {
        setSelectedDealerId(dealerId);
        if (!dealerId) {
            setCustomerInfo({ name: "", phone: "", email: "", address: "" });
            return;
        }
        const selectedDealer = allDealers.find(d => d.id === dealerId);
        if (selectedDealer) {
            setCustomerInfo({
                name: selectedDealer.name,
                phone: selectedDealer.phone,
                email: selectedDealer.email,
                address: selectedDealer.address,
            });
        }
    };

    const productOptions = useMemo(() => {
        const selectedProductIds = new Set(servicedProducts.map(p => p.productId));
        const companyFilteredProducts = selectedCompanyId
            ? allProducts.filter(p => p.companyId === selectedCompanyId)
            : allProducts;

        return companyFilteredProducts
            .filter(p => !selectedProductIds.has(p.id))
            .map(p => ({ value: p.id, label: `${p.name} - ${p.model} (${p.companyName})` }));
    }, [allProducts, servicedProducts, selectedCompanyId]);

    const handleAddProduct = (productId: string) => {
        const product = allProducts.find(p => p.id === productId);
        if (!product) return;
        if (!selectedCompanyId) setSelectedCompanyId(product.companyId);
        setServicedProducts(prev => [...prev, {
            clientId: `product-${Date.now()}-${Math.random()}`,
            productId: product.id, productName: product.name, model: product.model,
            companyId: product.companyId, companyName: product.companyName, serviceCharge: product.serviceCharge,
            quantity: 1, serialNumbers: [''], purchaseDate: '', inWarranty: true,
        }]);
        setComboboxKey(prev => prev + 1);
    };

    const handleProductUpdate = (clientId: string, field: keyof ServicedProduct, value: any) => {
        setServicedProducts(prevProducts =>
            prevProducts.map(p => {
                if (p.clientId === clientId) {
                    const updatedProduct = { ...p };
                    if (field === 'quantity') {
                        const newQuantity = Math.max(1, Number(value) || 1);
                        updatedProduct.quantity = newQuantity;
                        const oldQuantity = updatedProduct.serialNumbers.length;
                        if (newQuantity > oldQuantity) {
                            updatedProduct.serialNumbers.push(...Array(newQuantity - oldQuantity).fill(''));
                        } else if (newQuantity < oldQuantity) {
                            updatedProduct.serialNumbers = updatedProduct.serialNumbers.slice(0, newQuantity);
                        }
                    } else {
                        (updatedProduct[field] as any) = value;
                    }
                    return updatedProduct;
                }
                return p;
            })
        );
    };

    const handleSerialNumberChange = (clientId: string, snIndex: number, value: string) => {
        setServicedProducts(prevProducts =>
            prevProducts.map(p => {
                if (p.clientId === clientId) {
                    const updatedSerials = [...p.serialNumbers];
                    updatedSerials[snIndex] = value;
                    return { ...p, serialNumbers: updatedSerials };
                }
                return p;
            })
        );
    };

    const handleRemoveProduct = (clientId: string) => {
        const updatedProducts = servicedProducts.filter(p => p.clientId !== clientId);
        setServicedProducts(updatedProducts);
        if (updatedProducts.length === 0) setSelectedCompanyId(null);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isFormValid) {
            toast({ title: "Validation Error", description: "Please fill all required fields, including all serial numbers.", variant: "destructive" });
            return;
        }
        setLoading(true);

        const requestData = {
            requesterType,
            requesterInfo: requesterType === 'customer'
                ? customerInfo
                : { ...customerInfo, dealerId: selectedDealerId },
            servicedProducts: servicedProducts.map(({ clientId, ...rest }) => rest),
            problemDescription,
            billReferenceNo,
            estimatedCost: isAnyProductOutOfWarranty && estimatedCost ? Number(estimatedCost) : null,
        };

        try {
            const response = await fetch(`/api/employee/service-requests/${service.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestData),
            });
            if (response.ok) {
                onSubmit();
                toast({ title: "Success", description: "Service request has been updated." });
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update service request");
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700">
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <CardTitle className="text-white">Edit Service Request</CardTitle>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Requester Information</h3>

                            {firmType === 'distributor' && (
                                <RadioGroup value={requesterType} onValueChange={(v) => setRequesterType(v as any)} className="flex gap-4">
                                    <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1-edit" /><Label htmlFor="r1-edit" className="text-white">Customer</Label></div>
                                    <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2-edit" /><Label htmlFor="r2-edit" className="text-white">Dealer</Label></div>
                                </RadioGroup>
                            )}

                            {requesterType === 'dealer' && firmType === 'distributor' && (
                                <div className="space-y-2 pb-4">
                                    <Label htmlFor="dealerId-edit" className="text-white">Select Dealer *</Label>
                                    <Combobox
                                        value={selectedDealerId}
                                        onChange={handleDealerSelect}
                                        options={allDealers.map(d => ({ value: d.id, label: d.name }))}
                                        placeholder="Search and select a dealer"
                                        emptyText="No dealers found."
                                    />
                                </div>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2"><Label htmlFor="customerName-edit" className="text-white">Name *</Label><Input id="customerName-edit" value={customerInfo.name} onChange={(e) => setCustomerInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="phone-edit" className="text-white">Phone *</Label><Input id="phone-edit" value={customerInfo.phone} onChange={(e) => setCustomerInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="email-edit" className="text-white">Email (Optional)</Label><Input id="email-edit" type="email" value={customerInfo.email} onChange={(e) => setCustomerInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                                <div className="space-y-2 md:col-span-2"><Label htmlFor="address-edit" className="text-white">Address *</Label><Textarea id="address-edit" value={customerInfo.address} onChange={(e) => setCustomerInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} required /></div>
                            </div>
                        </div>

                        {/* ... Rest of the form is unchanged ... */}
                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <div className="flex justify-between items-center">
                                <h3 className="text-lg font-medium text-white">Products for Service</h3>
                                <Combobox
                                    key={comboboxKey}
                                    value=""
                                    onChange={handleAddProduct}
                                    options={productOptions}
                                    placeholder="Search to add a product..."
                                    emptyText="No products found."
                                />
                            </div>
                            <div className="space-y-4">
                                {servicedProducts.map((product) => (
                                    <div key={product.clientId} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600 space-y-4">
                                        <div className="flex justify-between items-start">
                                            <div><p className="font-semibold text-white">{product.productName} - {product.model}</p><p className="text-sm text-gray-400">{product.companyName}</p><p className="text-sm text-gray-400">Service Charge: {product.serviceCharge.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}</p></div>
                                            <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => handleRemoveProduct(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                            <div className="space-y-2"><Label className="text-white">Quantity *</Label><Input type="number" min="1" value={product.quantity} onChange={(e) => handleProductUpdate(product.clientId, 'quantity', e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                            <div className="space-y-2"><Label className="text-white">Purchase Date *</Label><Input type="date" value={product.purchaseDate} onChange={(e) => handleProductUpdate(product.clientId, 'purchaseDate', e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                            <div className="flex items-end pb-2"><div className="flex items-center space-x-2"><Checkbox checked={product.inWarranty} onCheckedChange={(c) => handleProductUpdate(product.clientId, 'inWarranty', c)} /><Label className="text-white">In Warranty</Label></div></div>
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Serial Numbers *</Label>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                                {product.serialNumbers.map((sn, snIndex) => (
                                                    <Input key={snIndex} value={sn} onChange={(e) => handleSerialNumberChange(product.clientId, snIndex, e.target.value)} placeholder={`Serial Number ${snIndex + 1}`} className="bg-gray-700 border-gray-600 text-white" required />
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Issue & Bill Details</h3>
                            <div className="space-y-2"><Label htmlFor="problem-edit" className="text-white">Problem Description *</Label><Textarea id="problem-edit" value={problemDescription} onChange={(e) => setProblemDescription(e.target.value)} className="bg-gray-700 border-gray-600 text-white" rows={3} required /></div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="billReferenceNo-edit" className="text-white">Bill Reference No. (Optional)</Label>
                                    <Input id="billReferenceNo-edit" value={billReferenceNo} onChange={(e) => setBillReferenceNo(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                </div>
                                {isAnyProductOutOfWarranty && (
                                    <div className="space-y-2">
                                        <Label htmlFor="estimatedCost-edit" className="text-white">Estimated Cost (Optional)</Label>
                                        <Input
                                            id="estimatedCost-edit"
                                            type="number"
                                            value={estimatedCost}
                                            onChange={(e) => setEstimatedCost(e.target.value)}
                                            className="bg-gray-700 border-gray-600 text-white"
                                            placeholder="Enter cost for out-of-warranty items"
                                        />
                                    </div>
                                )}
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
    )
}
