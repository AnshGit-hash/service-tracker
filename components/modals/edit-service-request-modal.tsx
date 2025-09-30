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

// --- Interfaces ---
interface Product {
    id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number;
}

interface Contact {
    _id: string; name: string; phone: string; email: string; address: string; type: 'customer' | 'dealer';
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
    const [allContacts, setAllContacts] = useState<Contact[]>([]);

    const [requesterAction, setRequesterAction] = useState<'update' | 'change'>('update');

    // State for 'update' action
    const [originalContactInfo, setOriginalContactInfo] = useState({
        name: service.requesterInfo?.name || "",
        phone: service.requesterInfo?.phone || "",
        address: service.requesterInfo?.address || "",
        email: service.requesterInfo?.email || ""
    });
    const [originalRequesterType, setOriginalRequesterType] = useState(service.requesterInfo.type);

    // State for 'change' action
    const [newContactInfo, setNewContactInfo] = useState({ name: "", phone: "", email: "", address: "" });
    const [newRequesterType, setNewRequesterType] = useState<'customer' | 'dealer'>('customer');
    const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
    const [isCreatingNewContact, setIsCreatingNewContact] = useState(false);

    const [billReferenceNo, setBillReferenceNo] = useState(service.billReferenceNo || "");
    const [overallServiceCharge, setOverallServiceCharge] = useState(service.overallServiceCharge?.toString() || "");
    const [loading, setLoading] = useState(false);
    const [comboboxKey, setComboboxKey] = useState(0);
    const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);

    useEffect(() => {
        const initialize = async () => {
            if (user?.firmId) {
                const [firmRes, productsRes, contactsRes] = await Promise.all([
                    fetch(`/api/firms/${user.firmId}`),
                    fetch(`/api/firm-admin/products`),
                    fetch(`/api/firm-admin/contacts`)
                ]);

                if (firmRes.ok) setFirmType((await firmRes.json()).type);
                if (contactsRes.ok) setAllContacts(await contactsRes.json());
                if (productsRes.ok) {
                    const productsData: Product[] = await productsRes.json();
                    setAllProducts(productsData);

                    if (service.servicedProducts) {
                        setServicedProducts(service.servicedProducts.map(p => {
                            const productDetails = productsData.find((ap: Product) => ap.id === p.productId);
                            return {
                                clientId: `product-${p.productId}-${Math.random()}`,
                                productId: p.productId, productName: p.productName, model: p.model,
                                companyId: p.companyId, companyName: p.companyName,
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
            }
        };
        initialize();
    }, [user, service.servicedProducts]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const contactOptions = useMemo(() => {
        return allContacts.map(c => ({ value: c._id, label: `${c.name} - ${c.phone} (${c.type})` }));
    }, [allContacts]);

    const handleContactSelect = (contactId: string) => {
        const contact = allContacts.find(c => c._id === contactId);
        if (contact) {
            setSelectedContact(contact);
            setIsCreatingNewContact(false);
        }
    };
    const handleContactCreate = (inputValue: string) => {
        setIsCreatingNewContact(true);
        setSelectedContact(null);
        setNewRequesterType('customer');
        const parts = inputValue.split(/[-–—\s]+/);
        if (parts.length > 1 && /\d/.test(parts[parts.length - 1])) {
            setNewContactInfo({ name: parts.slice(0, -1).join(' '), phone: parts[parts.length - 1], email: "", address: "" });
        } else {
            setNewContactInfo({ name: inputValue, phone: "", email: "", address: "" });
        }
    };

    const isFormValid = useMemo(() => {
        if (requesterAction === 'update') {
            if (!originalContactInfo.name.trim() || !originalContactInfo.phone.trim()) return false;
        } else { // 'change'
            if (isCreatingNewContact) {
                if (!newContactInfo.name.trim() || !newContactInfo.phone.trim()) return false;
            } else if (!selectedContact) {
                return false;
            }
        }
        if (servicedProducts.length === 0) return false;
        for (const product of servicedProducts) {
            if (product.items.some(item => !item.serialNumber.trim() || !item.problemDescription.trim() || !item.purchaseDate)) return false;
        }
        return true;
    }, [requesterAction, originalContactInfo, selectedContact, isCreatingNewContact, newContactInfo, servicedProducts]);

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
            let finalContactId = service.requesterInfo._id;
            let contactHasChanged = false;

            if (requesterAction === 'update') {
                contactHasChanged =
                    originalContactInfo.name !== service.requesterInfo.name ||
                    originalContactInfo.phone !== service.requesterInfo.phone ||
                    originalContactInfo.address !== service.requesterInfo.address ||
                    originalContactInfo.email !== service.requesterInfo.email ||
                    originalRequesterType !== service.requesterInfo.type;

                if (contactHasChanged) {
                    const contactUpdateData = { contactId: service.requesterInfo._id, ...originalContactInfo, type: originalRequesterType };
                    const contactRes = await fetch('/api/firm-admin/contacts', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(contactUpdateData),
                    });
                    if (!contactRes.ok) throw new Error("Failed to update contact in directory.");
                }
            } else { // 'change' action
                contactHasChanged = true; // Always true when changing the contact
                if (isCreatingNewContact) {
                    const res = await fetch('/api/firm-admin/contacts', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ...newContactInfo, type: newRequesterType })
                    });
                    if (!res.ok) throw new Error('Failed to save new contact.');
                    const newContact = await res.json();
                    finalContactId = newContact._id;
                } else if (selectedContact) {
                    finalContactId = selectedContact._id;
                } else {
                    throw new Error("Please select or create a new requester to change to.");
                }
            }

            const requestData = {
                contactId: finalContactId,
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
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update service request");
            }

            if (contactHasChanged && requesterAction === 'update') {
                toast({
                    title: "Updating PDFs...",
                    description: "Contact info changed. Updating all related RMA slips in the background.",
                });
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
            toast({ title: "Success", description: "Service request updated." });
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
                            <h3 className="text-lg font-medium text-white">Requester Action</h3>
                            <RadioGroup value={requesterAction} onValueChange={(v) => setRequesterAction(v as 'update' | 'change')} className="flex gap-4">
                                <div className="flex items-center space-x-2"><RadioGroupItem value="update" id="ra-update" /><Label htmlFor="ra-update" className="text-white">Update Current Contact</Label></div>
                                <div className="flex items-center space-x-2"><RadioGroupItem value="change" id="ra-change" /><Label htmlFor="ra-change" className="text-white">Change Requester for This Request</Label></div>
                            </RadioGroup>

                            {requesterAction === 'update' && (
                                <div className="space-y-4 pt-4 border-t border-gray-600">
                                    {firmType === 'firmAdmin' && (
                                        <RadioGroup value={originalRequesterType} onValueChange={(v) => setOriginalRequesterType(v as 'customer' | 'dealer')} className="flex gap-4 mb-4">
                                            <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1-edit" /><Label htmlFor="r1-edit" className="text-white">Customer</Label></div>
                                            <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2-edit" /><Label htmlFor="r2-edit" className="text-white">Dealer</Label></div>
                                        </RadioGroup>
                                    )}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div className="space-y-2"><Label htmlFor="customerName-edit" className="text-white">Name *</Label><Input id="customerName-edit" value={originalContactInfo.name} onChange={(e) => setOriginalContactInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                        <div className="space-y-2"><Label htmlFor="phone-edit" className="text-white">Phone *</Label><Input id="phone-edit" value={originalContactInfo.phone} onChange={(e) => setOriginalContactInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                        <div className="space-y-2"><Label htmlFor="email-edit" className="text-white">Email</Label><Input id="email-edit" type="email" value={originalContactInfo.email} onChange={(e) => setOriginalContactInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                                        <div className="space-y-2 md:col-span-2"><Label htmlFor="address-edit" className="text-white">Address</Label><Textarea id="address-edit" value={originalContactInfo.address} onChange={(e) => setOriginalContactInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} /></div>
                                    </div>
                                </div>
                            )}

                            {requesterAction === 'change' && (
                                <div className="space-y-4 pt-4 border-t border-gray-600">
                                    <Combobox
                                        value={selectedContact?._id || ""}
                                        onChange={handleContactSelect}
                                        onUnmatchedSubmit={handleContactCreate}
                                        options={contactOptions}
                                        placeholder="Search for a contact to switch to..."
                                        emptyText="No contact found. Type to create a new one."
                                    />
                                    {isCreatingNewContact && (
                                        <div className="space-y-4 pt-4">
                                            {firmType === 'firmAdmin' && (
                                                <RadioGroup value={newRequesterType} onValueChange={(v) => setNewRequesterType(v as 'customer' | 'dealer')} className="flex gap-4">
                                                    <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1-new" /><Label htmlFor="r1-new" className="text-white">Customer</Label></div>
                                                    <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2-new" /><Label htmlFor="r2-new" className="text-white">Dealer</Label></div>
                                                </RadioGroup>
                                            )}
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div className="space-y-2"><Label className="text-white">Name *</Label><Input value={newContactInfo.name} onChange={(e) => setNewContactInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                                <div className="space-y-2"><Label className="text-white">Phone *</Label><Input value={newContactInfo.phone} onChange={(e) => setNewContactInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                                <div className="space-y-2"><Label className="text-white">Email</Label><Input type="email" value={newContactInfo.email} onChange={(e) => setNewContactInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                                                <div className="space-y-2 md:col-span-2"><Label className="text-white">Address</Label><Textarea value={newContactInfo.address} onChange={(e) => setNewContactInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} /></div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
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