"use client"

import type React from "react"
import { useState, useEffect, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"
import { ProductForm } from "@/components/modals/product-form"
import { ExistingContactNotice, saveNewContact, useExistingContact, type PickedContact } from "@/components/contacts/existing-contact"
import { ServicedProductCard } from "@/components/modals/serviced-product-card"
import { anchorErrorFromResponse } from "@/hooks/use-serial-anchor"
import { loadedDamageTicks } from "@/lib/utils/intake-damage"

// --- Interfaces (Updated) ---
interface Product {
    id: string; name: string; modelNo: string; companyId: string; companyName: string; warranty: number; serviceCharge: number;
}

interface Company {
    id: string;
    name: string;
}

type Contact = PickedContact;

interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
    waterDamage?: boolean;
    physicalDamage?: boolean;
    /** The serial as loaded from the server; lets the server keep the item's status/charge/history when the serial is corrected. */
    previousSerialNumber?: string;
}

// Interface for products already in the list
interface ServicedProduct {
    clientId: string;
    productId: string;
    productName: string;
    modelNo: string; // <-- Changed from model
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    baseServiceCharge: number;
}

// Interface for a newly added product from ProductForm
interface NewServicedProduct {
  productId: string;
  productName: string;
  modelNo: string;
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
    const [allCompanies, setAllCompanies] = useState<Company[]>([]); // <-- ADDED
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
    const { existing: existingContact, setTaken } = useExistingContact(allContacts, newContactInfo.phone, isCreatingNewContact);
    const requesterRef = useRef<HTMLDivElement>(null);

    const [billReferenceNo, setBillReferenceNo] = useState(service.billReferenceNo || "");
    const [overallServiceCharge, setOverallServiceCharge] = useState(service.overallServiceCharge?.toString() || "");
    const [loading, setLoading] = useState(false);
    const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);

    // --- MODIFIED: fetchData function ---
    const fetchData = async () => {
        if (!user?.firmId) return []; // <-- FIX: Return empty array instead of undefined
        try {
            const [firmRes, productsRes, contactsRes, companiesRes] = await Promise.all([
                fetch(`/api/firms/${user.firmId}`),
                fetch(`/api/firm-admin/products`),
                fetch(`/api/firm-admin/contacts`),
                fetch(`/api/firm-admin/companies`) // <-- Fetch companies
            ]);

            if (firmRes.ok) setFirmType((await firmRes.json()).type);
            if (contactsRes.ok) setAllContacts(await contactsRes.json());
            if (companiesRes.ok) setAllCompanies(await companiesRes.json()); // <-- Set companies
            if (productsRes.ok) {
                const productsData: Product[] = await productsRes.json();
                setAllProducts(productsData);
                return productsData; // Return for initialization
            }
            return [];
        } catch (error) {
            console.error("Error fetching data:", error);
            toast({ title: "Error", description: "Failed to load necessary data.", variant: "destructive" });
            return [];
        }
    };

    // --- MODIFIED: useEffect to use fetchData ---
    useEffect(() => {
        const initialize = async () => {
            const productsData = await fetchData(); // This will now always be Product[]

            // Initialize products already on the service request
            // FIX: These checks are now safe as productsData is guaranteed to be an array.
            if (service.servicedProducts && productsData.length > 0) {
                setServicedProducts(service.servicedProducts.map(p => {
                    const productDetails = productsData.find((ap: Product) => ap.id === p.productId);
                    return {
                        clientId: `product-${p.productId}-${Math.random()}`,
                        productId: p.productId,
                        productName: p.productName,
                        modelNo: p.modelNo || p.model, // <-- Use modelNo, fallback to model
                        companyId: p.companyId,
                        companyName: p.companyName,
                        quantity: p.items.length,
                        baseServiceCharge: productDetails?.serviceCharge || 0,
                        items: p.items.map((item: any) => ({
                            // Every loaded key goes back on save, the two damage ticks included (as true or false).
                            ...item,
                            ...loadedDamageTicks(item),
                            previousSerialNumber: item.serialNumber,
                            purchaseDate: item.purchaseDate ? new Date(item.purchaseDate).toISOString().split('T')[0] : "",
                            serviceCharge: item.serviceCharge || 0
                        }))
                    };
                }));
            }
        };

        initialize();

        const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [user, service.servicedProducts]);
    // --- END MODIFICATION ---

    const contactOptions = useMemo(() => {
        return allContacts.map(c => ({ value: c._id, label: `${c.name} - ${c.phone} (${c.type})` }));
    }, [allContacts]);

    const chooseContact = (contact: Contact) => {
        setAllContacts(prev => prev.some(c => c._id === contact._id) ? prev : [...prev, contact]);
        setSelectedContact(contact);
        setIsCreatingNewContact(false);
    };
    const handleContactSelect = (contactId: string) => {
        const contact = allContacts.find(c => c._id === contactId);
        if (contact) chooseContact(contact);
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
        // Validation now happens inside ServicedProductCard, but we check for empty list
        return true;
    }, [requesterAction, originalContactInfo, selectedContact, isCreatingNewContact, newContactInfo, servicedProducts]);

    // --- REPLACED productOptions, handleAddProduct, handleProductUpdate, handleItemChange ---

    // --- ADDED: Handler from create-service-request-modal.tsx ---
    const handleAddProductToList = (newProduct: NewServicedProduct) => {
        setServicedProducts(prev => [
            ...prev,
            { ...newProduct, clientId: `product-${Date.now()}` }
        ]);
    };

    // --- ADDED: Handler from create-service-request-modal.tsx ---
    const handleUpdateProductInList = (clientId: string, updatedProduct: ServicedProduct) => {
        setServicedProducts(prev => prev.map(p => p.clientId === clientId ? updatedProduct : p));
    };

    const handleRemoveProduct = (clientId: string) => {
        setServicedProducts(prev => prev.filter(p => p.clientId !== clientId));
    };
    // --- END REPLACEMENTS ---


    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        
        // --- ADDED: More robust validation ---
        if (servicedProducts.some(p => p.items.some(item => !item.serialNumber.trim() || !item.problemDescription.trim() || !item.purchaseDate))) {
             toast({
                title: "Missing Information",
                description: "Please fill out all serial numbers, problem descriptions, and purchase dates for all items.",
                variant: "destructive"
            });
            return;
        }
        // --- END ADDITION ---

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
                    if (!contactRes.ok) {
                        const refusal = await contactRes.json().catch(() => null);
                        throw new Error(refusal?.error || "Failed to update contact in directory.");
                    }
                }
            } else { // 'change' action
                contactHasChanged = true; // Always true when changing the contact
                if (isCreatingNewContact) {
                    const saved = await saveNewContact({ ...newContactInfo, type: newRequesterType });
                    if (!saved.contact) {
                        if (saved.existing) setTaken(saved.existing);
                        requesterRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
                        throw new Error(saved.error);
                    }
                    finalContactId = saved.contact._id;
                    chooseContact(saved.contact); // saved now: if the request itself fails, a retry must not save the contact again
                } else if (selectedContact) {
                    finalContactId = selectedContact._id;
                } else {
                    throw new Error("Please select or create a new requester to change to.");
                }
            }

            const requestData = {
                contactId: finalContactId,
                // --- MODIFIED: Use modelNo ---
                servicedProducts: servicedProducts.map(({ clientId, baseServiceCharge, ...p }) => ({
                    ...p,
                    modelNo: p.modelNo, // Ensure modelNo is passed
                })),
                billReferenceNo,
                overallServiceCharge: Number(overallServiceCharge) || 0,
            };

            const response = await fetch(`/api/employee/service-requests/${service.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestData),
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw anchorErrorFromResponse(errorData, "Failed to update service request");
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
                                <div ref={requesterRef} className="space-y-4 pt-4 border-t border-gray-600">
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
                                                {existingContact && <div className="md:col-span-2"><ExistingContactNotice contact={existingContact} onUse={chooseContact} /></div>}
                                                <div className="space-y-2"><Label className="text-white">Email</Label><Input type="email" value={newContactInfo.email} onChange={(e) => setNewContactInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                                                <div className="space-y-2 md:col-span-2"><Label className="text-white">Address</Label><Textarea value={newContactInfo.address} onChange={(e) => setNewContactInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} /></div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Products for Service</h3>
                            
                            {/* --- REPLACED: Display logic with ServicedProductCard --- */}
                            <div className="space-y-4">
                                {servicedProducts.map((product) => (
                                    <ServicedProductCard
                                        key={product.clientId}
                                        product={product}
                                        allCompanies={allCompanies}
                                        warrantyMonths={allProducts.find(p => p.id === product.productId)?.warranty}
                                        contactId={selectedContact?._id || service.requesterInfo._id}
                                        jobId={service.id}
                                        onUpdate={handleUpdateProductInList}
                                        onRemove={handleRemoveProduct}
                                    />
                                ))}
                            </div>
                            {/* --- END REPLACEMENT --- */}

                            {/* --- REPLACED: Combobox with ProductForm --- */}
                            <ProductForm
                                allProducts={allProducts}
                                allCompanies={allCompanies}
                                contactId={selectedContact?._id || service.requesterInfo._id}
                                onProductAdd={handleAddProductToList}
                                onDataRefresh={fetchData}
                            />
                            {/* --- END REPLACEMENT --- */}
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
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700 disabled:bg-gray-500 disabled:cursor-not-allowed">{loading ? "Saving..." : "Save Changes"}</Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}