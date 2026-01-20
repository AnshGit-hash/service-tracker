"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

// --- UPDATED INTERFACE ---
interface Contact {
  _id: string; 
  name: string;
  phone: string;
  email: string;
  address: string;
  type: 'customer' | 'dealer' | 'service_center'; // Added service_center
}

interface EditContactModalProps {
  contact: Contact;
  onClose: () => void
  onSubmit: () => void
}

export function EditContactModal({ contact, onClose, onSubmit }: EditContactModalProps) {
  const { toast } = useToast()
  const [formData, setFormData] = useState({
    name: contact.name,
    phone: contact.phone,
    email: contact.email,
    address: contact.address,
    type: contact.type,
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
      const response = await fetch(`/api/firm-admin/contacts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...formData, contactId: contact._id }),
      })

      if (response.ok) {
        onSubmit()
        toast({ title: "Contact Updated", description: `${formData.name} has been updated successfully.` })
      } else {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to update contact")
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
              <CardTitle className="text-white">Edit Contact</CardTitle>
              <CardDescription className="text-gray-400">Update details for {contact.name}</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name" className="text-white">Full Name *</Label>
                <Input id="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone" className="text-white">Phone *</Label>
                <Input id="phone" value={formData.phone} onChange={(e) => handleInputChange("phone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-white">Email</Label>
                <Input id="email" type="email" value={formData.email} onChange={(e) => handleInputChange("email", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
              </div>
              <div className="space-y-2">
                <Label className="text-white">Type *</Label>
                <RadioGroup
                  value={formData.type}
                  onValueChange={(value) => handleInputChange("type", value)}
                  className="flex flex-wrap gap-4 pt-2"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="customer" id="customer-edit" className="text-red-600 border-gray-600" />
                    <Label htmlFor="customer-edit" className="text-white">Customer</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="dealer" id="dealer-edit" className="text-red-600 border-gray-600" />
                    <Label htmlFor="dealer-edit" className="text-white">Dealer</Label>
                  </div>
                  {/* --- ADDED OPTION --- */}
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="service_center" id="sc-edit" className="text-red-600 border-gray-600" />
                    <Label htmlFor="sc-edit" className="text-white">Service Center</Label>
                  </div>
                </RadioGroup>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="address" className="text-white">Address</Label>
              <Textarea id="address" value={formData.address} onChange={(e) => handleInputChange("address", e.target.value)} className="bg-gray-700 border-gray-600 text-white" rows={3} />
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