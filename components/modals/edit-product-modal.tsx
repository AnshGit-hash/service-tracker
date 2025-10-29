"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Company {
    id: string
    name: string
}

interface Product {
    id: string
    name: string
    modelNo: string
    category: string
    warranty: number
    companyId: string
    // --- CHANGE: Add serviceCharge to the Product interface ---
    serviceCharge: number;
}

interface EditProductModalProps {
    product: Product;
    companies: Company[];
    onClose: () => void
    onSubmit: () => void
}

export function EditProductModal({ product, companies, onClose, onSubmit }: EditProductModalProps) {
    const { toast } = useToast()
    const [formData, setFormData] = useState({
        name: product.name,
        modelNo: product.modelNo,
        category: product.category,
        warranty: product.warranty,
        companyId: product.companyId,
        // --- CHANGE: Initialize serviceCharge in the form state ---
        serviceCharge: product.serviceCharge || 0,
    })
    const [loading, setLoading] = useState(false)

    const handleInputChange = (field: string, value: string | number) => {
        setFormData((prev) => ({ ...prev, [field]: value }))
    }

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const response = await fetch(`/api/firm-admin/products/${product.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...formData,
                    warranty: Number(formData.warranty),
                    // --- CHANGE: Ensure serviceCharge is sent as a number ---
                    serviceCharge: Number(formData.serviceCharge),
                }),
            })

            if (response.ok) {
                onSubmit()
                toast({ title: "Product Updated", description: `${formData.name} has been updated successfully.` })
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update product")
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-2xl bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Product</CardTitle>
                            <CardDescription className="text-gray-400">Update details for {product.name}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="name" className="text-white">Product Name *</Label>
                                <Input id="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="modelNo" className="text-white">Model No. *</Label>
                                <Input id="modelNo" value={formData.modelNo} onChange={(e) => handleInputChange("modelNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="category" className="text-white">Category *</Label>
                                <Input id="category" value={formData.category} onChange={(e) => handleInputChange("category", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="companyId" className="text-white">Company *</Label>
                                <Select value={formData.companyId} onValueChange={(value) => handleInputChange("companyId", value)}>
                                    <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue placeholder="Select company" /></SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-600">
                                        {companies.map((company) => (<SelectItem key={company.id} value={company.id} className="text-white hover:bg-gray-700">{company.name}</SelectItem>))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="warranty" className="text-white">Warranty (months)</Label>
                                <Input id="warranty" type="number" value={formData.warranty} onChange={(e) => handleInputChange("warranty", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            {/* --- CHANGE: Add Service Charge input field --- */}
                            <div className="space-y-2">
                                <Label htmlFor="serviceCharge" className="text-white">Service Charge (₹)</Label>
                                <Input id="serviceCharge" type="number" value={formData.serviceCharge} onChange={(e) => handleInputChange("serviceCharge", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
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