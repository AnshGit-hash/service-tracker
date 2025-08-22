"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Dealer {
    id: string
    name: string
    email: string
    phone: string
    status: 'active' | 'inactive'
}

interface EditDealerModalProps {
    dealer: Dealer;
    onClose: () => void
    onSubmit: () => void
}

export function EditDealerModal({ dealer, onClose, onSubmit }: EditDealerModalProps) {
    const { toast } = useToast()
    const [formData, setFormData] = useState({
        name: dealer.name,
        email: dealer.email,
        phone: dealer.phone,
        password: "",
        status: dealer.status,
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
            // Since there's no dedicated edit route for dealers yet,
            // we can reuse the firm-admin routes for now, as the data structure is identical.
            // In a real-world scenario, you would create dedicated dealer management routes.
            const apiCalls = [];

            // 1. Update user details
            const userDetailsPayload = {
                name: formData.name,
                email: formData.email,
                phone: formData.phone,
            };
            apiCalls.push(
                fetch(`/api/master-admin/dealers/${dealer.id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(userDetailsPayload),
                })
            );

            // 2. Update password if provided
            if (formData.password) {
                apiCalls.push(
                    fetch(`/api/master-admin/dealers/${dealer.id}/password`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ password: formData.password }),
                    })
                );
            }

            // 3. Update status
            apiCalls.push(
                fetch(`/api/master-admin/dealers/${dealer.id}/status`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ status: formData.status }),
                })
            );

            const responses = await Promise.all(apiCalls);

            for (const response of responses) {
                if (!response.ok) {
                    const errorData = await response.json();
                    throw new Error(errorData.error || "An error occurred during the update.");
                }
            }

            onSubmit()
            toast({ title: "Dealer Updated", description: `${formData.name} has been updated successfully.` })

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
                            <CardTitle className="text-white">Edit Dealer</CardTitle>
                            <CardDescription className="text-gray-400">Update details for {dealer.name}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="name" className="text-white">Full Name *</Label>
                            <Input id="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="username" className="text-white">Username *</Label>
                            <Input id="username" type="text" value={formData.email} onChange={(e) => handleInputChange("email", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="phone" className="text-white">Phone</Label>
                            <Input id="phone" value={formData.phone} onChange={(e) => handleInputChange("phone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="password" className="text-white">New Password</Label>
                            <Input id="password" type="password" value={formData.password} onChange={(e) => handleInputChange("password", e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Leave blank to keep current password" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-white">Status</Label>
                            <RadioGroup
                                value={formData.status}
                                onValueChange={(value) => handleInputChange("status", value)}
                                className="flex space-x-4 pt-2"
                            >
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="active" id="active" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="active" className="text-white">Active</Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="inactive" id="inactive" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="inactive" className="text-white">Inactive</Label>
                                </div>
                            </RadioGroup>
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
