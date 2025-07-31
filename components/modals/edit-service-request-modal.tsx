"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import { X, Search } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useAuth } from "@/components/auth-provider"

interface ServiceRequest {
    id: string
    customerName: string
    phone: string
    address: string
    productName: string
    productModel: string
    productId: string
    serialNumber: string
    purchaseDate: string
    problem: string
    inWarranty: boolean
    billReferenceNo?: string | null
    customerEmail?: string | null
    // **NEW**: Added estimatedCost to the interface
    estimatedCost?: number | null;
}

interface Product {
    id: string
    name: string
    model: string
    companyName: string
    serviceCharge: number
}

interface EditServiceRequestModalProps {
    service: ServiceRequest;
    onClose: () => void;
    onSubmit: () => void;
}

export function EditServiceRequestModal({ service, onClose, onSubmit }: EditServiceRequestModalProps) {
    const { user } = useAuth();
    const { toast } = useToast();
    const [products, setProducts] = useState<Product[]>([]);
    const [filteredProducts, setFilteredProducts] = useState<Product[]>([]);
    const [searchTerm, setSearchTerm] = useState("");
    const [formData, setFormData] = useState({
        customerName: service.customerName,
        customerPhone: service.phone,
        customerEmail: service.customerEmail || "",
        customerAddress: service.address,
        productId: service.productId,
        serialNo: service.serialNumber,
        purchaseDate: service.purchaseDate ? new Date(service.purchaseDate).toISOString().split('T')[0] : "",
        problemDescription: service.problem,
        inWarranty: service.inWarranty,
        billReferenceNo: service.billReferenceNo || "",
        // **NEW**: Initialize estimatedCost in the form state
        estimatedCost: service.estimatedCost || null,
    })
    const [loading, setLoading] = useState(false)
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

    useEffect(() => {
        fetchProducts();
    }, [])

    useEffect(() => {
        const filtered = products.filter(
            (product) =>
                product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                product.model.toLowerCase().includes(searchTerm.toLowerCase()),
        )
        setFilteredProducts(filtered)
    }, [searchTerm, products])

    // **NEW**: This effect handles the dynamic cost calculation
    useEffect(() => {
        if (!formData.inWarranty && selectedProduct) {
            setFormData(prev => ({ ...prev, estimatedCost: selectedProduct.serviceCharge }));
        } else {
            setFormData(prev => ({ ...prev, estimatedCost: null }));
        }
    }, [formData.inWarranty, selectedProduct]);


    const fetchProducts = async () => {
        try {
            const response = await fetch(`/api/firm-admin/products`);
            if (response.ok) {
                const data = await response.json();
                setProducts(data);
                const initialProduct = data.find((p: Product) => p.id === service.productId);
                if (initialProduct) {
                    setSelectedProduct(initialProduct);
                }
            }
        } catch (error) {
            console.error("Error fetching products:", error);
        }
    };

    const handleInputChange = (field: string, value: string | boolean) => {
        setFormData((prev) => ({ ...prev, [field]: value }))
    }

    const handleProductSelect = (productId: string) => {
        const product = products.find((p) => p.id === productId);
        setSelectedProduct(product || null);
        setFormData((prev) => ({ ...prev, productId }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const response = await fetch(`/api/employee/service-requests/${service.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData),
            })

            if (response.ok) {
                onSubmit()
                toast({ title: "Success", description: "Service request has been updated." })
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update service request")
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700">
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Service Request</CardTitle>
                            <CardDescription className="text-gray-400">Update details for {service.customerName}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Customer Information</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2"><Label htmlFor="customerName" className="text-white">Customer Name *</Label><Input id="customerName" value={formData.customerName} onChange={(e) => handleInputChange("customerName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="customerPhone" className="text-white">Phone *</Label><Input id="customerPhone" value={formData.customerPhone} onChange={(e) => handleInputChange("customerPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="customerEmail" className="text-white">Email</Label><Input id="customerEmail" type="email" value={formData.customerEmail} onChange={(e) => handleInputChange("customerEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" /></div>
                            </div>
                            <div className="space-y-2"><Label htmlFor="customerAddress" className="text-white">Address *</Label><Textarea id="customerAddress" value={formData.customerAddress} onChange={(e) => handleInputChange("customerAddress", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                        </div>

                        <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                            <h3 className="text-lg font-medium text-white">Product & Issue Details</h3>
                            <div className="space-y-2">
                                <Label htmlFor="productId" className="text-white">Product *</Label>
                                <Select value={formData.productId} onValueChange={handleProductSelect}>
                                    <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue placeholder="Select a product" /></SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-600 max-h-60">
                                        <div className="p-2"><div className="relative"><Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" /><Input placeholder="Search..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="pl-10 bg-gray-700 border-gray-600 text-white" /></div></div>
                                        {filteredProducts.map((p) => (<SelectItem key={p.id} value={p.id}>{p.name} - {p.model}</SelectItem>))}
                                    </SelectContent>
                                </Select>
                            </div>

                            {selectedProduct && (
                                <div className="bg-gray-700 p-4 rounded-lg">
                                    <h4 className="text-white font-medium mb-2">Selected Product Details</h4>
                                    <div className="grid grid-cols-2 gap-4 text-sm text-gray-300">
                                        <div><strong>Product:</strong> {selectedProduct.name}</div>
                                        <div><strong>Model:</strong> {selectedProduct.model}</div>
                                        <div><strong>Company:</strong> {selectedProduct.companyName}</div>
                                        <div><strong>Service Charge:</strong> ₹{selectedProduct.serviceCharge}</div>
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2"><Label htmlFor="serialNo" className="text-white">Serial Number *</Label><Input id="serialNo" value={formData.serialNo} onChange={(e) => handleInputChange("serialNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                                <div className="space-y-2"><Label htmlFor="purchaseDate" className="text-white">Purchase Date *</Label><Input id="purchaseDate" type="date" value={formData.purchaseDate} onChange={(e) => handleInputChange("purchaseDate", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                            </div>
                            <div className="space-y-2"><Label htmlFor="problemDescription" className="text-white">Problem Description *</Label><Textarea id="problemDescription" value={formData.problemDescription} onChange={(e) => handleInputChange("problemDescription", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                                <div className="flex items-center space-x-2 pt-6"><Checkbox id="inWarranty" checked={formData.inWarranty} onCheckedChange={(checked) => handleInputChange("inWarranty", checked as boolean)} className="border-gray-600" /><Label htmlFor="inWarranty" className="text-white">Product is in warranty</Label></div>
                                <div className="space-y-2"><Label htmlFor="billReferenceNo" className="text-white">Bill Reference No.</Label><Input id="billReferenceNo" value={formData.billReferenceNo} onChange={(e) => handleInputChange("billReferenceNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" /></div>
                            </div>

                            {/* **NEW**: Display the estimated cost if out of warranty */}
                            {!formData.inWarranty && selectedProduct && (
                                <div className="bg-red-900/20 border border-red-600 p-4 rounded-lg mt-4">
                                    <h4 className="text-red-400 font-medium mb-2">Out of Warranty Service</h4>
                                    <p className="text-gray-300 text-sm">Estimated service charge: <strong className="text-xl">₹{selectedProduct.serviceCharge}</strong></p>
                                </div>
                            )}
                        </div>

                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">{loading ? "Saving..." : "Save Changes"}</Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
