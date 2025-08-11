"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Firm {
    id: string
    name: string
    address: string
    phone: string
    email: string
    website?: string
}

interface EditFirmModalProps {
    firm: Firm;
    onClose: () => void
    onSubmit: () => void
}

export function EditFirmModal({ firm, onClose, onSubmit }: EditFirmModalProps) {
    const { toast } = useToast()
    const [formData, setFormData] = useState({
        name: firm.name,
        address: firm.address,
        phone: firm.phone,
        email: firm.email,
        website: firm.website || "",
    })
    const [loading, setLoading] = useState(false)

    const handleInputChange = (field: string, value: string) => {
        setFormData((prev) => ({ ...prev, [field]: value }))
    }

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };

        // Add event listener when the modal is mounted
        document.addEventListener('keydown', handleKeyDown);

        // Remove event listener when the modal is unmounted
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const response = await fetch(`/api/master-admin/firms/${firm.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData),
            })

            if (response.ok) {
                onSubmit()
                toast({ title: "Firm Updated", description: `${formData.name} has been updated successfully.` })
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to update firm")
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Edit Firm</CardTitle>
                            <CardDescription className="text-gray-400">Update the details for {firm.name}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        {/* Form fields here, similar to CreateFirmModal */}
                        <div className="space-y-2">
                            <Label htmlFor="name" className="text-white">Firm Name *</Label>
                            <Input id="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email" className="text-white">Email *</Label>
                            <Input id="email" type="email" value={formData.email} onChange={(e) => handleInputChange("email", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="phone" className="text-white">Phone</Label>
                            <Input id="phone" value={formData.phone} onChange={(e) => handleInputChange("phone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="address" className="text-white">Address</Label>
                            <Input id="address" value={formData.address} onChange={(e) => handleInputChange("address", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="website" className="text-white">Website</Label>
                            <Input id="website" value={formData.website} onChange={(e) => handleInputChange("website", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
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
