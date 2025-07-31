"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface Dealer {
    id: string;
    name: string;
    email: string;
    phone: string;
    address: string;
    status: "active" | "inactive";
}

interface EditDealerModalProps {
    dealer: Dealer;
    onClose: () => void;
    onSubmit: () => void;
}

export function EditDealerModal({ dealer, onClose, onSubmit }: EditDealerModalProps) {
    const { toast } = useToast()
    const [name, setName] = useState(dealer.name)
    const [email, setEmail] = useState(dealer.email)
    const [phone, setPhone] = useState(dealer.phone)
    const [address, setAddress] = useState(dealer.address)
    const [status, setStatus] = useState<"active" | "inactive">(dealer.status)
    const [loading, setLoading] = useState(false)

    useEffect(() => {
        setName(dealer.name);
        setEmail(dealer.email);
        setPhone(dealer.phone);
        setAddress(dealer.address);
        setStatus(dealer.status);
    }, [dealer]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        try {
            const response = await fetch(`/api/firm-admin/dealers/${dealer.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, email, phone, address, status }),
            })

            const result = await response.json()
            if (!response.ok) {
                throw new Error(result.error || "Failed to update dealer.")
            }

            toast({ title: "Success", description: "Dealer information has been updated." })
            onSubmit()
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700">
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <CardTitle className="text-white">Edit Dealer Information</CardTitle>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                    <CardDescription className="text-gray-400">Update the details for {dealer.name}.</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="name" className="text-white">Dealer Name *</Label>
                            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="email" className="text-white">Email *</Label>
                                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="phone" className="text-white">Phone *</Label>
                                <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="address" className="text-white">Address *</Label>
                            <Textarea id="address" value={address} onChange={(e) => setAddress(e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="status" className="text-white">Status *</Label>
                            <Select value={status} onValueChange={(value: "active" | "inactive") => setStatus(value)}>
                                <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Select status" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                    <SelectItem value="active">Active</SelectItem>
                                    <SelectItem value="inactive">Inactive</SelectItem>
                                </SelectContent>
                            </Select>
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
