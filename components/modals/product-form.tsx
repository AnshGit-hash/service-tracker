"use client"

import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { useToast } from "@/hooks/use-toast";
import { PlusCircle } from "lucide-react";

// Interfaces
interface Product { id: string; name: string; model: string; companyId: string; companyName: string; warranty: number; }
interface Company { id: string; name: string; }
interface NewServicedProduct { productId: string; productName: string; model: string; companyId: string; companyName: string; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean; }

interface ProductFormProps {
    allProducts: Product[];
    allCompanies: Company[];
    onProductAdd: (product: NewServicedProduct) => void;
    onDataRefresh: () => void;
}

export function ProductForm({ allProducts, allCompanies, onProductAdd, onDataRefresh }: ProductFormProps) {
    const { toast } = useToast();

    // State for the form
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [isCreatingNewProduct, setIsCreatingNewProduct] = useState(false);

    const [newProductDetails, setNewProductDetails] = useState({ name: "", modelNo: "", category: "", warranty: 12 });
    const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
    const [isCreatingNewCompany, setIsCreatingNewCompany] = useState(false);
    const [newCompanyDetails, setNewCompanyDetails] = useState({ name: "", email: "", contact: "", address: "", website: "" });

    const [quantity, setQuantity] = useState(1);
    const [serialNumbers, setSerialNumbers] = useState<string[]>(['']);
    const [purchaseDate, setPurchaseDate] = useState("");
    const [inWarranty, setInWarranty] = useState(true);

    const [isLoading, setIsLoading] = useState(false);

    const productOptions = useMemo(() => allProducts.map(p => ({ value: p.id, label: `${p.name} - ${p.model}` })), [allProducts]);
    const companyOptions = useMemo(() => allCompanies.map(c => ({ value: c.id, label: c.name })), [allCompanies]);

    const handleProductSelect = (productId: string) => {
        const product = allProducts.find(p => p.id === productId);
        setSelectedProduct(product || null);
        setIsCreatingNewProduct(false);
    };

    const handleProductCreate = (productName: string) => {
        setIsCreatingNewProduct(true);
        setSelectedProduct(null);
        setNewProductDetails(prev => ({ ...prev, name: productName }));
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
        const diff = newQuantity - serialNumbers.length;
        if (diff > 0) {
            setSerialNumbers(prev => [...prev, ...Array(diff).fill('')]);
        } else if (diff < 0) {
            setSerialNumbers(prev => prev.slice(0, newQuantity));
        }
    };

    const handleSerialNumberChange = (index: number, value: string) => {
        setSerialNumbers(prev => {
            const newSerials = [...prev];
            newSerials[index] = value;
            return newSerials;
        });
    };

    const resetForm = () => {
        setSelectedProduct(null);
        setIsCreatingNewProduct(false);
        setNewProductDetails({ name: "", modelNo: "", category: "", warranty: 12 });
        setSelectedCompany(null);
        setIsCreatingNewCompany(false);
        setNewCompanyDetails({ name: "", email: "", contact: "", address: "", website: "" });
        setQuantity(1);
        setSerialNumbers(['']);
        setPurchaseDate("");
        setInWarranty(true);
    };

    const handleAddClick = async () => {
        setIsLoading(true);
        try {
            let finalProductData: Omit<Product, 'companyName'>;
            let finalCompanyName: string;

            if (selectedProduct) {
                finalProductData = selectedProduct;
                const company = allCompanies.find(c => c.id === finalProductData.companyId);
                finalCompanyName = company ? company.name : "Unknown Company";
            } else if (isCreatingNewProduct) {
                let companyForProduct: Company;

                if (selectedCompany) {
                    companyForProduct = selectedCompany;
                } else if (isCreatingNewCompany) {
                    const companyRes = await fetch('/api/firm-admin/companies', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(newCompanyDetails)
                    });
                    if (!companyRes.ok) throw new Error('Failed to create new company.');
                    companyForProduct = await companyRes.json() as Company;
                } else {
                    throw new Error("Please select or create a company.");
                }

                finalCompanyName = companyForProduct.name;

                const productRes = await fetch('/api/firm-admin/products', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...newProductDetails, companyId: companyForProduct.id })
                });
                if (!productRes.ok) throw new Error('Failed to create new product.');
                finalProductData = await productRes.json() as Omit<Product, 'companyName'>;
            } else {
                throw new Error("Please select or create a product.");
            }

            onProductAdd({
                productId: finalProductData.id,
                productName: finalProductData.name,
                model: finalProductData.model,
                companyId: finalProductData.companyId,
                companyName: finalCompanyName,
                quantity,
                serialNumbers,
                purchaseDate,
                inWarranty,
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
                    placeholder="Search for a product by name or model..."
                    emptyText="No product found. Click to create new."
                />
            )}

            {(selectedProduct || isCreatingNewProduct) && (
                <div className="space-y-4">
                    <div className="p-3 bg-gray-900/30 rounded-md">
                        <h4 className="font-semibold text-white mb-2">{selectedProduct ? "Selected Product" : "Create New Product"}</h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-white">Product Name</Label>
                                <Input value={selectedProduct?.name || newProductDetails.name} onChange={(e) => setNewProductDetails(p => ({ ...p, name: e.target.value }))} placeholder="Product Name" className="bg-gray-700 border-gray-600" disabled={!!selectedProduct} />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Model No.</Label>
                                <Input value={selectedProduct?.model || newProductDetails.modelNo} onChange={(e) => setNewProductDetails(p => ({ ...p, modelNo: e.target.value }))} placeholder="Model No." className="bg-gray-700 border-gray-600" disabled={!!selectedProduct} />
                            </div>
                            {isCreatingNewProduct && (
                                <>
                                    <div className="space-y-2">
                                        <Label className="text-white">Category</Label>
                                        <Input value={newProductDetails.category} onChange={(e) => setNewProductDetails(p => ({ ...p, category: e.target.value }))} placeholder="e.g., Camera" className="bg-gray-700 border-gray-600" />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Warranty (Months)</Label>
                                        <Input type="number" value={newProductDetails.warranty} onChange={(e) => setNewProductDetails(p => ({ ...p, warranty: Number(e.target.value) }))} placeholder="e.g., 12" className="bg-gray-700 border-gray-600" />
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    {isCreatingNewProduct && (
                        <div className="p-3 bg-gray-900/30 rounded-md space-y-4">
                            <h4 className="font-semibold text-white">Company Information</h4>
                            {!selectedCompany && !isCreatingNewCompany && (
                                <Combobox
                                    value={selectedCompany?.id || ""}
                                    onChange={handleCompanySelect}
                                    onUnmatchedSubmit={handleCompanyCreate}
                                    options={companyOptions}
                                    placeholder="Search for a company..."
                                    emptyText="No company found. Click to create new."
                                />
                            )}
                            {(selectedCompany || isCreatingNewCompany) && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2 md:col-span-2">
                                        <Label className="text-white">Company Name</Label>
                                        <Input value={selectedCompany?.name || newCompanyDetails.name} onChange={e => setNewCompanyDetails(c => ({ ...c, name: e.target.value }))} placeholder="Company Name" disabled={!!selectedCompany} className="bg-gray-700 border-gray-600" />
                                    </div>
                                    {isCreatingNewCompany && (
                                        <>
                                            <div className="space-y-2">
                                                <Label className="text-white">Company Email</Label>
                                                <Input value={newCompanyDetails.email} onChange={e => setNewCompanyDetails(c => ({ ...c, email: e.target.value }))} placeholder="e.g., contact@company.com" type="email" className="bg-gray-700 border-gray-600" />
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="text-white">Company Contact</Label>
                                                <Input value={newCompanyDetails.contact} onChange={e => setNewCompanyDetails(c => ({ ...c, contact: e.target.value }))} placeholder="e.g., +91 1234567890" className="bg-gray-700 border-gray-600" />
                                            </div>
                                            <div className="space-y-2 md:col-span-2">
                                                <Label className="text-white">Company Address</Label>
                                                <Input value={newCompanyDetails.address} onChange={e => setNewCompanyDetails(c => ({ ...c, address: e.target.value }))} placeholder="Company Address" className="bg-gray-700 border-gray-600" />
                                            </div>
                                            <div className="space-y-2 md:col-span-2">
                                                <Label className="text-white">Company Website (Optional)</Label>
                                                <Input value={newCompanyDetails.website} onChange={e => setNewCompanyDetails(c => ({ ...c, website: e.target.value }))} placeholder="e.g., https://company.com" type="url" className="bg-gray-700 border-gray-600" />
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-2"><Label className="text-white">Quantity *</Label><Input type="number" min="1" value={quantity} onChange={(e) => handleQuantityChange(Number(e.target.value))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                        <div className="space-y-2"><Label className="text-white">Purchase Date *</Label><Input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                        <div className="flex items-end pb-2"><div className="flex items-center space-x-2"><Checkbox checked={inWarranty} onCheckedChange={(c) => setInWarranty(Boolean(c))} /><Label className="text-white">In Warranty</Label></div></div>
                    </div>
                    <div className="space-y-2">
                        <Label className="text-white">Serial Numbers *</Label>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {serialNumbers.map((sn, snIndex) => (
                                <Input key={snIndex} value={sn} onChange={(e) => handleSerialNumberChange(snIndex, e.target.value)} placeholder={`Serial Number ${snIndex + 1}`} className="bg-gray-700 border-gray-600 text-white" required />
                            ))}
                        </div>
                    </div>

                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={resetForm}>Cancel</Button>
                        <Button type="button" onClick={handleAddClick} disabled={isLoading} className="bg-red-600 hover:bg-red-700"><PlusCircle className="h-4 w-4 mr-2" />Add Product to Request</Button>
                    </div>
                </div>
            )}
        </div>
    );
}
