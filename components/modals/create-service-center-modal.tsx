"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface CreateServiceCenterModalProps {
    onClose: () => void
    onSubmit: () => void
}

export function CreateServiceCenterModal({ onClose, onSubmit }: CreateServiceCenterModalProps) {
    const { toast } = useToast()
    const [formData, setFormData] = useState({
        adminName: "",
        adminEmail: "",
        adminPhone: "",
        password: "",
        firmName: "",
        firmEmail: "",
        firmPhone: "",
        address: "",
        website: "",
        role: "service-center",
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
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const response = await fetch("/api/auth/register", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData),
            })

            const data = await response.json();

            if (response.ok) {
                onSubmit()
                toast({
                    title: "Service Center Created",
                    description: `Account for ${formData.firmName} has been created successfully.`,
                })
            } else {
                throw new Error(data.error || "Failed to create service center")
            }
        } catch (error: any) {
            toast({
                title: "Error",
                description: error.message || "Failed to create account. Please try again.",
                variant: "destructive",
            })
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
                            <CardTitle className="text-white">Create Service Center</CardTitle>
                            <CardDescription className="text-gray-400">Create a new service center and its administrator account</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div>
                            <h3 className="text-lg font-medium text-white mb-4">Service Center Details</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="firmName" className="text-white">Service Center Name *</Label>
                                    <Input id="firmName" value={formData.firmName} onChange={(e) => handleInputChange("firmName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="firmEmail" className="text-white">Email *</Label>
                                    <Input id="firmEmail" type="email" value={formData.firmEmail} onChange={(e) => handleInputChange("firmEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="firmPhone" className="text-white">Phone *</Label>
                                    <Input id="firmPhone" value={formData.firmPhone} onChange={(e) => handleInputChange("firmPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="address" className="text-white">Address</Label>
                                    <Input id="address" value={formData.address} onChange={(e) => handleInputChange("address", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                </div>
                                <div className="space-y-2 md:col-span-2">
                                    <Label htmlFor="website" className="text-white">Website</Label>
                                    <Input id="website" type="url" value={formData.website} onChange={(e) => handleInputChange("website", e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="https://example.com" />
                                </div>
                            </div>
                        </div>

                        <div>
                            <h3 className="text-lg font-medium text-white mb-4">Admin Account Details</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="adminName" className="text-white">Admin Name *</Label>
                                    <Input id="adminName" value={formData.adminName} onChange={(e) => handleInputChange("adminName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="adminEmail" className="text-white">Admin Email *</Label>
                                    <Input id="adminEmail" type="email" value={formData.adminEmail} onChange={(e) => handleInputChange("adminEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="adminPhone" className="text-white">Admin Phone *</Label>
                                    <Input id="adminPhone" value={formData.adminPhone} onChange={(e) => handleInputChange("adminPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="password" className="text-white">Password *</Label>
                                    <Input id="password" type="password" value={formData.password} onChange={(e) => handleInputChange("password", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-end space-x-4 pt-4">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading ? "Creating..." : "Create Service Center"}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}