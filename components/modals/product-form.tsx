"use client"

import React, { useState, useMemo, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { PlusCircle, Check, ChevronsUpDown, History } from "lucide-react";
import { computeInWarranty, formatDateDisplay } from "@/lib/utils";
import { SerialHistoryModal } from "@/components/modals/serial-history-modal";
import { UnitDamageTicks } from "@/components/modals/serviced-product-card";
import { SerialAnchorDate } from "@/components/serial-anchor/serial-anchor-date";
import { anchorIsEnforced, anchorLocksDate, validatePurchaseDate, type SerialAnchorView } from "@/hooks/use-serial-anchor";

// --- Self-Contained Combobox Component (Unchanged) ---
interface ComboboxOption {
    value: string;
    label: string;
}
interface ComboboxProps {
    options: ComboboxOption[];
    value: string;
    onChange: (value: string) => void;
    onUnmatchedSubmit?: (value: string) => void;
    placeholder?: string;
    emptyText?: string;
}
const Combobox: React.FC<ComboboxProps> = ({ options, value, onChange, onUnmatchedSubmit, placeholder, emptyText }) => {
    const [open, setOpen] = useState(false);
    const [inputValue, setInputValue] = useState("");
    const wrapperRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const selectedLabel = options.find(o => o.value === value)?.label || "";
        setInputValue(selectedLabel);
    }, [value, options]);
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [wrapperRef]);
    const filteredOptions = useMemo(() =>
        options.filter(option =>
            option.label.toLowerCase().includes(inputValue.toLowerCase())
        ), [options, inputValue]);
    const handleSelect = (currentValue: string) => {
        onChange(currentValue);
        const selectedLabel = options.find(o => o.value === currentValue)?.label || "";
        setInputValue(selectedLabel);
        setOpen(false);
    };
    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
        if (!open) setOpen(true);
    };
    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter' && onUnmatchedSubmit && filteredOptions.length === 0 && inputValue) {
            e.preventDefault();
            onUnmatchedSubmit(inputValue);
            setOpen(false);
        }
    };
    return (
        <div className="relative w-full" ref={wrapperRef}>
            <div className="relative">
                <Input
                    placeholder={placeholder}
                    value={inputValue}
                    onChange={handleInputChange}
                    onFocus={() => setOpen(true)}
                    onKeyDown={handleInputKeyDown}
                    className="bg-gray-700 border-gray-600 text-white pr-10"
                />
                <Button type="button" variant="ghost" size="sm" className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 px-2" onClick={() => setOpen(!open)}>
                    <ChevronsUpDown className="h-4 w-4 text-gray-400" />
                </Button>
            </div>
            {open && (
                <div className="absolute z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded-md shadow-lg max-h-60 overflow-auto">
                    <div className="p-1">
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((option) => (
                                <div
                                    key={option.value}
                                    className="text-sm text-white rounded-sm px-2 py-1.5 cursor-pointer hover:bg-gray-700 flex items-center justify-between"
                                    onClick={() => handleSelect(option.value)}
                                >
                                    {option.label}
                                    {value === option.value && <Check className="h-4 w-4" />}
                                </div>
                            ))
                        ) : (
                            <div
                                className="text-sm text-gray-400 px-2 py-1.5 cursor-pointer hover:bg-gray-700"
                                onClick={() => {
                                    if (onUnmatchedSubmit && inputValue) {
                                        onUnmatchedSubmit(inputValue);
                                        setOpen(false);
                                    }
                                }}
                            >
                                {emptyText}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};


// --- Interfaces (Updated) ---
interface Product { id: string; name: string; modelNo: string; companyId: string; companyName: string; warranty: number; serviceCharge: number; }
interface Company { id: string; name: string; }

interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
    waterDamage?: boolean;
    physicalDamage?: boolean;
}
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
interface ProductFormProps {
    allProducts: Product[];
    allCompanies: Company[];
    contactId?: string; // Customer this RMA belongs to — scopes warranty-date inheritance to their own history
    onProductAdd: (product: NewServicedProduct) => void;
    onDataRefresh: () => void;
}

interface ReplacementHistoryHop {
    rmaCode: string;
    contactName: string;
    eventDate: string;
    fromSerial: string;
    toSerial: string;
    fromPurchaseDate: string | null;
}

interface ReplacementLineage {
    hasHistory: boolean;
    history: ReplacementHistoryHop[];
    sameCustomer: {
        issuedAt: string;
        rmaCode: string;
        oldSerialNumber: string;
        originalPurchaseDate: string | null;
        originalRmaCode: string;
        source?: 'rma' | 'on_site';
        originalSource?: 'rma' | 'on_site';
    } | null;
    anchor?: SerialAnchorView | null; // absent when purchase-date locking is off
}

interface InstallationLineage {
    installed: boolean;
    installationCode?: string;
    installationDate?: string | null;
    warrantyMonths?: number;
    inWarranty?: boolean;
}


export function ProductForm({ allProducts, allCompanies, contactId, onProductAdd, onDataRefresh }: ProductFormProps) {
    const { toast } = useToast();

    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [isCreatingNewProduct, setIsCreatingNewProduct] = useState(false);
    const [newProductDetails, setNewProductDetails] = useState({ name: "", modelNo: "", category: "", warranty: 12, serviceCharge: 0 });
    const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
    const [isCreatingNewCompany, setIsCreatingNewCompany] = useState(false);
    const [newCompanyDetails, setNewCompanyDetails] = useState({ name: "", email: "", contact: "", address: "", website: "" });
    const [quantity, setQuantity] = useState(1);
    const [items, setItems] = useState<Omit<ServicedItem, 'serviceCharge'>[]>([
        { serialNumber: '', problemDescription: '', purchaseDate: '', inWarranty: true, waterDamage: false, physicalDamage: false }
    ]);
    const [isLoading, setIsLoading] = useState(false);
    const [lineageByIndex, setLineageByIndex] = useState<Record<number, ReplacementLineage | null>>({});
    const [lineageLoadingIndex, setLineageLoadingIndex] = useState<number | null>(null);
    const [lineageCheckedSerial, setLineageCheckedSerial] = useState<Record<number, string>>({});
    const [historyModalIndex, setHistoryModalIndex] = useState<number | null>(null);
    const [installLineageByIndex, setInstallLineageByIndex] = useState<Record<number, InstallationLineage | null>>({});
    // What the server says about each item's serial (purchase-date anchor); null when unknown or locking is off.
    const [anchorByIndex, setAnchorByIndex] = useState<Record<number, SerialAnchorView | null>>({});
    const [anchorTick, setAnchorTick] = useState(0); // bumped after an admin corrects a date, to reload every item's anchor

    const productOptions = useMemo(() => allProducts.map(p => ({ value: p.id, label: `${p.modelNo} (${p.name})` })), [allProducts]);
    const companyOptions = useMemo(() => allCompanies.map(c => ({ value: c.id, label: c.name })), [allCompanies]);

    const handleProductSelect = (productId: string) => {
        const product = allProducts.find(p => p.id === productId);
        if (product) {
            setSelectedProduct(product);
            setIsCreatingNewProduct(false);
        }
    };
    const handleProductCreate = (modelNo: string) => {
        const existingProduct = allProducts.find(p => p.modelNo.toLowerCase() === modelNo.toLowerCase());
        if (existingProduct) {
            toast({
                title: "Product Exists",
                description: `A product with model "${modelNo}" already exists. Please select it from the list.`,
                variant: "destructive"
            });
            return;
        }
        setIsCreatingNewProduct(true);
        setSelectedProduct(null);
        setNewProductDetails(prev => ({ ...prev, name: "", modelNo: modelNo }));
    };
    const handleCompanySelect = (companyId: string) => {
        const company = allCompanies.find(c => c.id === companyId);
        setSelectedCompany(company || null);
        setIsCreatingNewCompany(false);
    };
    const handleCompanyCreate = (companyName: string) => {
        setIsCreatingNewCompany(true);
        setSelectedCompany(null);
        setNewCompanyDetails(prev => ({ ...prev, name: companyName }));
    };
    const handleQuantityChange = (qty: number) => {
        const newQuantity = Math.max(1, qty);
        setQuantity(newQuantity);
        const currentLength = items.length;

        if (newQuantity > currentLength) {
            const diff = newQuantity - currentLength;
            const newItems = Array(diff).fill({
                serialNumber: '',
                problemDescription: '',
                purchaseDate: '',
                inWarranty: true,
                waterDamage: false,
                physicalDamage: false
            });
            setItems(prev => [...prev, ...newItems]);
        } else if (newQuantity < currentLength) {
            setItems(prev => prev.slice(0, newQuantity));
        }
    };
    const handleItemChange = (index: number, field: keyof Omit<ServicedItem, 'serviceCharge'>, value: string | boolean) => {
        setItems(prev => {
            const newItems = [...prev];
            const updatedItem = { ...newItems[index], [field]: value };

            // Suggest In/Out of Warranty from the purchase date + this product's
            // warranty period, same as the item-edit form. Staff can still flip
            // the checkbox manually afterward — this only sets the default.
            if (field === 'purchaseDate') {
                const warrantyMonths = selectedProduct?.warranty ?? newProductDetails.warranty;
                updatedItem.inWarranty = computeInWarranty(value as string, warrantyMonths);
            }

            newItems[index] = updatedItem;
            return newItems;
        });
    };

    // A same-day-replaced unit's serial only ever shows up inside a past
    // statusUpdate's `replacements[].newSerial` — never as an item's own serial —
    // so if this serial was ever issued that way, surface where it came from and
    // what purchase date its warranty should actually be judged against.
    const checkReplacementLineage = async (index: number, rawSerial: string, force = false) => {
        const serial = rawSerial.trim();
        if (!serial) {
            setLineageByIndex(prev => ({ ...prev, [index]: null }));
            return;
        }
        if (!force && lineageCheckedSerial[index] === serial) return;

        setLineageLoadingIndex(index);
        try {
            const params = new URLSearchParams({ serialNumber: serial });
            if (contactId) params.set('contactId', contactId);
            const res = await fetch(`/api/firm-admin/service-requests/replacement-lineage?${params.toString()}`);
            const data = res.ok ? await res.json() : null;
            setLineageByIndex(prev => ({ ...prev, [index]: data }));
        } catch {
            setLineageByIndex(prev => ({ ...prev, [index]: null }));
        } finally {
            setLineageCheckedSerial(prev => ({ ...prev, [index]: serial }));
            setLineageLoadingIndex(current => (current === index ? null : current));
        }
    };

    const applyInheritedPurchaseDate = (index: number) => {
        const originalPurchaseDate = lineageByIndex[index]?.sameCustomer?.originalPurchaseDate;
        if (!originalPurchaseDate) return;
        const dateStr = new Date(originalPurchaseDate).toISOString().slice(0, 10);
        handleItemChange(index, 'purchaseDate', dateStr);
    };

    // Separate from replacement lineage — this checks whether we installed this
    // exact serial ourselves, which carries its own exclusive 3-year warranty
    // clock (never the product's own catalog warranty).
    const checkInstallationLineage = async (index: number, rawSerial: string) => {
        const serial = rawSerial.trim();
        if (!serial) {
            setInstallLineageByIndex(prev => ({ ...prev, [index]: null }));
            return;
        }
        try {
            const params = new URLSearchParams({ serialNumber: serial });
            const res = await fetch(`/api/firm-admin/service-requests/installation-lineage?${params.toString()}`);
            const data = res.ok ? await res.json() : null;
            setInstallLineageByIndex(prev => ({ ...prev, [index]: data }));
        } catch {
            setInstallLineageByIndex(prev => ({ ...prev, [index]: null }));
        }
    };

    // Applies the installation date AND the correct in-warranty state in one shot
    // — the in-warranty flag here must come from the 3-year installation-warranty
    // calculation, not the product's own warranty period that handleItemChange's
    // purchaseDate branch would otherwise apply.
    const applyInstallationDate = (index: number) => {
        const lineage = installLineageByIndex[index];
        if (!lineage?.installationDate) return;
        const dateStr = new Date(lineage.installationDate).toISOString().slice(0, 10);
        setItems(prev => {
            const newItems = [...prev];
            newItems[index] = { ...newItems[index], purchaseDate: dateStr, inWarranty: !!lineage.inWarranty };
            return newItems;
        });
    };

    const resetForm = () => {
        setSelectedProduct(null);
        setIsCreatingNewProduct(false);
        setNewProductDetails({ name: "", modelNo: "", category: "", warranty: 12, serviceCharge: 0 });
        setSelectedCompany(null);
        setIsCreatingNewCompany(false);
        setNewCompanyDetails({ name: "", email: "", contact: "", address: "", website: "" });
        setQuantity(1);
        setItems([{ serialNumber: '', problemDescription: '', purchaseDate: '', inWarranty: true, waterDamage: false, physicalDamage: false }]);
        setLineageByIndex({});
        setLineageLoadingIndex(null);
        setLineageCheckedSerial({});
        setHistoryModalIndex(null);
        setAnchorByIndex({});
    };

    const handleAddClick = async () => {
        if (items.some(item => !item.serialNumber.trim() || !item.problemDescription.trim() || !item.purchaseDate)) {
            toast({
                title: "Missing Information",
                description: "Please fill out all serial numbers, problem descriptions, and purchase dates.",
                variant: "destructive"
            });
            return;
        }
        // Same rule as the server: a real date, not in the future, not before 2000. A locked date is already valid.
        const badDate = items.map((item, i) => ({ i, err: validatePurchaseDate(item.purchaseDate, anchorByIndex[i]?.mode) })).find(x => x.err);
        if (badDate) {
            toast({ title: "Check the purchase date", description: `Item ${badDate.i + 1}: ${badDate.err}`, variant: "destructive" });
            return;
        }

        setIsLoading(true);

        const getFinalProductData = async (): Promise<Product> => {
            if (selectedProduct) {
                return selectedProduct;
            }

            if (isCreatingNewProduct) {
                if (!newProductDetails.name) throw new Error("Product Name is required.");

                if (isCreatingNewCompany) {
                    if (!newCompanyDetails.name) throw new Error("Company Name is required for a new company.");
                    const payload = { productData: newProductDetails, companyData: newCompanyDetails };
                    const res = await fetch('/api/firm-admin/products-with-company', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                    if (!res.ok) {
                        const errorData = await res.json();
                        throw new Error(errorData.error || 'Failed to create new product with company.');
                    }
                    const createdProduct = await res.json();
                    return { ...createdProduct, model: createdProduct.modelNo, companyName: newCompanyDetails.name };
                }

                if (selectedCompany) {
                    const { modelNo, ...restDetails } = newProductDetails;
                    const productPayload = { ...restDetails, modelNo, companyId: selectedCompany.id };
                    const productRes = await fetch('/api/firm-admin/products', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(productPayload)
                    });
                    if (!productRes.ok) {
                        const errorData = await productRes.json();
                        throw new Error(errorData.error || 'Failed to create new product.');
                    }
                    const createdProduct = await productRes.json();
                    return { ...createdProduct, companyName: selectedCompany.name };
                }

                throw new Error("A company must be selected or created for the new product.");
            }

            throw new Error("Please select or create a product.");
        };

        try {
            const finalProductData = await getFinalProductData();

            const itemsWithCharge: ServicedItem[] = items.map(item => ({
                ...item,
                serviceCharge: !item.inWarranty ? finalProductData.serviceCharge : 0
            }));

            onProductAdd({
                productId: finalProductData.id,
                productName: finalProductData.name,
                modelNo: finalProductData.modelNo,
                companyId: finalProductData.companyId,
                companyName: finalProductData.companyName,
                quantity,
                items: itemsWithCharge,
                baseServiceCharge: finalProductData.serviceCharge,
            });

            toast({ title: "Success", description: `Product "${finalProductData.name}" added.` });
            onDataRefresh();
            resetForm();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setIsLoading(false);
        }
    };


    return (
        <div className="bg-gray-700/50 p-4 rounded-lg border border-gray-600 space-y-4">
            {!selectedProduct && !isCreatingNewProduct && (
                <Combobox
                    value={selectedProduct?.id || ""}
                    onChange={handleProductSelect}
                    onUnmatchedSubmit={handleProductCreate}
                    options={productOptions}
                    placeholder="Search for a product by Model No..."
                    emptyText="No product found. Enter Model No. to create new."
                />
            )}

            {(selectedProduct || isCreatingNewProduct) && (
                <div className="space-y-4">
                    <div className="p-3 bg-gray-900/30 rounded-md">
                        <h4 className="font-semibold text-white mb-2">{selectedProduct ? "Selected Product" : "Create New Product"}</h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-white text-xs">Product Name</Label>
                                <Input value={selectedProduct?.name || newProductDetails.name} onChange={(e) => setNewProductDetails(p => ({ ...p, name: e.target.value }))} placeholder="Enter Product Name" className="bg-gray-700 border-gray-600" disabled={!!selectedProduct} />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white text-xs">Model No.</Label>
                                <Input value={selectedProduct?.modelNo || newProductDetails.modelNo} onChange={(e) => setNewProductDetails(p => ({ ...p, modelNo: e.target.value }))} placeholder="Model No." className="bg-gray-700 border-gray-600" disabled={!!selectedProduct} />
                            </div>
                            {isCreatingNewProduct && (
                                <>
                                    <div className="space-y-2">
                                        <Label className="text-white text-xs">Category</Label>
                                        <Input value={newProductDetails.category} onChange={(e) => setNewProductDetails(p => ({ ...p, category: e.target.value }))} placeholder="e.g., Camera" className="bg-gray-700 border-gray-600" />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white text-xs">Warranty (Months)</Label>
                                        <Input type="number" value={newProductDetails.warranty} onChange={(e) => setNewProductDetails(p => ({ ...p, warranty: Number(e.target.value) }))} placeholder="e.g., 12" className="bg-gray-700 border-gray-600" />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white text-xs">Service Charge (₹)</Label>
                                        <Input type="number" value={newProductDetails.serviceCharge} onChange={(e) => setNewProductDetails(p => ({ ...p, serviceCharge: Number(e.target.value) }))} placeholder="e.g., 500" className="bg-gray-700 border-gray-600" />
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    {isCreatingNewProduct && (
                        <div className="p-3 bg-gray-900/30 rounded-md space-y-4">
                            <h4 className="font-semibold text-white">Company Information</h4>
                            {!selectedCompany && !isCreatingNewCompany && (
                                <Combobox value={selectedCompany?.id || ""} onChange={handleCompanySelect} onUnmatchedSubmit={handleCompanyCreate} options={companyOptions} placeholder="Search for a company..." emptyText="No company found. Click to create new." />
                            )}
                            {(selectedCompany || isCreatingNewCompany) && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2 md:col-span-2">
                                        <Label className="text-white text-xs">Company Name</Label>
                                        <Input value={selectedCompany?.name || newCompanyDetails.name} onChange={e => setNewCompanyDetails(c => ({ ...c, name: e.target.value }))} placeholder="Company Name" disabled={!!selectedCompany} className="bg-gray-700 border-gray-600" />
                                    </div>
                                    {isCreatingNewCompany && (
                                        <>
                                            <div className="space-y-2"><Label className="text-white text-xs">Company Email</Label><Input value={newCompanyDetails.email} onChange={e => setNewCompanyDetails(c => ({ ...c, email: e.target.value }))} placeholder="e.g., contact@company.com" type="email" className="bg-gray-700 border-gray-600" /></div>
                                            <div className="space-y-2"><Label className="text-white text-xs">Company Contact</Label><Input value={newCompanyDetails.contact} onChange={e => setNewCompanyDetails(c => ({ ...c, contact: e.target.value }))} placeholder="e.g., +91 1234567890" className="bg-gray-700 border-gray-600" /></div>
                                            <div className="space-y-2 md:col-span-2"><Label className="text-white text-xs">Company Address</Label><Input value={newCompanyDetails.address} onChange={e => setNewCompanyDetails(c => ({ ...c, address: e.target.value }))} placeholder="Company Address" className="bg-gray-700 border-gray-600" /></div>
                                            <div className="space-y-2 md:col-span-2"><Label className="text-white text-xs">Company Website (Optional)</Label><Input value={newCompanyDetails.website} onChange={e => setNewCompanyDetails(c => ({ ...c, website: e.target.value }))} placeholder="e.g., [https://company.com](https://company.com)" type="url" className="bg-gray-700 border-gray-600" /></div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2"><Label className="text-white text-xs">Quantity *</Label><Input type="number" min="1" value={quantity} onChange={(e) => handleQuantityChange(Number(e.target.value))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                    </div>

                    <div className="space-y-3">
                        <Label className="text-white text-xs">Item Details *</Label>
                        {items.map((item, index) => (
                            <div key={index} className="space-y-3 p-3 bg-gray-900/50 rounded-md border border-gray-700">
                                <p className="text-sm font-semibold text-white">Item {index + 1}</p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2 md:col-span-2">
                                        <Label htmlFor={`serial-${index}`} className="text-white text-xs">Serial Number</Label>
                                        <Input
                                            id={`serial-${index}`}
                                            value={item.serialNumber}
                                            onChange={(e) => handleItemChange(index, 'serialNumber', e.target.value)}
                                            onBlur={(e) => { checkReplacementLineage(index, e.target.value); checkInstallationLineage(index, e.target.value); }}
                                            placeholder={`Serial Number ${index + 1}`}
                                            className="bg-gray-800 border-gray-600 text-white"
                                            required
                                        />
                                        {lineageLoadingIndex === index && (
                                            <p className="text-xs text-gray-400">Checking replacement history…</p>
                                        )}
                                        {lineageByIndex[index]?.hasHistory && (
                                            <div className="rounded-md border border-amber-600/50 bg-amber-950/30 p-2 text-xs text-amber-100 space-y-1.5">
                                                <p className="flex items-start gap-1.5">
                                                    <History className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                                    <span>
                                                        {lineageByIndex[index]!.sameCustomer ? (
                                                            <>
                                                                This unit was issued as a replacement on {formatDateDisplay(lineageByIndex[index]!.sameCustomer!.issuedAt)} under {lineageByIndex[index]!.sameCustomer!.source === "on_site" ? "on-site job" : "RMA"}{" "}
                                                                <span className="font-mono">{lineageByIndex[index]!.sameCustomer!.rmaCode}</span>.
                                                                {lineageByIndex[index]!.sameCustomer!.originalPurchaseDate && (
                                                                    <> Original purchase date: <span className="font-semibold">{formatDateDisplay(lineageByIndex[index]!.sameCustomer!.originalPurchaseDate!)}</span> ({lineageByIndex[index]!.sameCustomer!.originalSource === "on_site" ? "on-site job" : "RMA"}{" "}
                                                                    <span className="font-mono">{lineageByIndex[index]!.sameCustomer!.originalRmaCode}</span>).</>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <>This serial has prior service history under a different account.</>
                                                        )}
                                                    </span>
                                                </p>
                                                <div className="flex gap-2">
                                                    {lineageByIndex[index]!.sameCustomer?.originalPurchaseDate && !anchorIsEnforced(lineageByIndex[index]!.anchor ?? anchorByIndex[index]) && (
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            className="h-7 text-xs border-amber-500 text-amber-100 hover:bg-amber-900/40"
                                                            onClick={() => applyInheritedPurchaseDate(index)}
                                                        >
                                                            Use this purchase date
                                                        </Button>
                                                    )}
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-7 text-xs border-amber-500 text-amber-100 hover:bg-amber-900/40"
                                                        onClick={() => setHistoryModalIndex(index)}
                                                    >
                                                        View History
                                                    </Button>
                                                </div>
                                            </div>
                                        )}
                                        {installLineageByIndex[index]?.installed && !anchorLocksDate(anchorByIndex[index]) && (
                                            <div className="rounded-md border border-emerald-600/50 bg-emerald-950/30 p-2 text-xs text-emerald-100 space-y-1.5">
                                                <p className="flex items-start gap-1.5">
                                                    <History className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                                    <span>
                                                        We installed this unit on {formatDateDisplay(installLineageByIndex[index]!.installationDate!)} (installation {installLineageByIndex[index]!.installationCode}) —
                                                        exclusive {installLineageByIndex[index]!.warrantyMonths}-month installation warranty, currently{" "}
                                                        <span className="font-semibold">{installLineageByIndex[index]!.inWarranty ? "in warranty" : "out of warranty"}</span>.
                                                    </span>
                                                </p>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-7 text-xs border-emerald-500 text-emerald-100 hover:bg-emerald-900/40"
                                                    onClick={() => applyInstallationDate(index)}
                                                >
                                                    Use installation date
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                    <SerialAnchorDate
                                        id={`purchaseDate-${index}`}
                                        serial={item.serialNumber}
                                        companyId={selectedCompany?.id}
                                        jobKind="rma"
                                        refreshToken={anchorTick}
                                        value={item.purchaseDate}
                                        onChange={(v) => handleItemChange(index, 'purchaseDate', v)}
                                        onAutofill={(v) => setItems(prev => prev.map((it, i) => (i === index ? { ...it, purchaseDate: v } : it)))}
                                        onAnchor={(a) => setAnchorByIndex(prev => (prev[index] === a ? prev : { ...prev, [index]: a }))}
                                        requiredAlways
                                    />
                                    <div className="space-y-2 md:col-span-2">
                                        <Label htmlFor={`problem-${index}`} className="text-white text-xs">Problem Description</Label>
                                        <Textarea id={`problem-${index}`} value={item.problemDescription} onChange={(e) => handleItemChange(index, 'problemDescription', e.target.value)} placeholder={`Problem for SN ${index + 1}`} className="bg-gray-800 border-gray-600 text-white" rows={2} required />
                                    </div>
                                    <UnitDamageTicks idPrefix={`new-${index}`} unit={item} onChange={(field, value) => handleItemChange(index, field, value)}>
                                        <div className="flex items-center space-x-2">
                                            <Checkbox id={`warranty-${index}`} checked={item.inWarranty} onCheckedChange={(checked) => handleItemChange(index, 'inWarranty', Boolean(checked))} />
                                            <Label htmlFor={`warranty-${index}`} className="text-white text-xs">In Warranty</Label>
                                        </div>
                                    </UnitDamageTicks>
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={resetForm}>Cancel</Button>
                        <Button type="button" onClick={handleAddClick} disabled={isLoading} className="bg-red-600 hover:bg-red-700"><PlusCircle className="h-4 w-4 mr-2" />Add Product to Request</Button>
                    </div>
                </div>
            )}
            {historyModalIndex !== null && (
                <SerialHistoryModal
                    serialNumber={items[historyModalIndex]?.serialNumber || ''}
                    hops={lineageByIndex[historyModalIndex]?.history || []}
                    anchor={lineageByIndex[historyModalIndex]?.anchor ?? anchorByIndex[historyModalIndex] ?? null}
                    onAnchorCorrected={() => { setAnchorTick(t => t + 1); checkReplacementLineage(historyModalIndex, items[historyModalIndex]?.serialNumber || '', true); }}
                    onClose={() => setHistoryModalIndex(null)}
                />
            )}
        </div>
    );
}