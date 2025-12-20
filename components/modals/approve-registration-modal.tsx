"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { X, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

interface ApproveRegistrationModalProps {
  inquiry: any
  onClose: () => void
  onSubmit: () => void
}

export function ApproveRegistrationModal({ inquiry, onClose, onSubmit }: ApproveRegistrationModalProps) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(false)

  // Pre-fill data from Inquiry
  const [formData, setFormData] = useState({
    firmName: inquiry.firmName || "",
    firmEmail: inquiry.email || "", // Fallback if specific firm email wasn't captured separate from admin
    firmPhone: inquiry.phone || "",
    address: inquiry.address || "",
    website: inquiry.website || "",
    
    adminName: inquiry.adminName || inquiry.name || "",
    adminEmail: inquiry.adminEmail || inquiry.email || "",
    adminPhone: inquiry.adminPhone || inquiry.phone || "",
    password: "", // Admin must generate a temporary password
    
    role: inquiry.role || "firmAdmin",
    
    // Optional Payment Details
    hasPayment: "no",
    amount: "",
    paymentMode: "cash",
    referenceId: "",
    subscriptionValidity: "1", // In months
  })

  const handleInputChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    // Prepare payload
    const payload: any = {
        inquiryId: inquiry._id,
        role: formData.role,
        firmName: formData.firmName,
        firmEmail: formData.firmEmail,
        firmPhone: formData.firmPhone,
        address: formData.address,
        website: formData.website,
        adminName: formData.adminName,
        adminEmail: formData.adminEmail,
        adminPhone: formData.adminPhone,
        password: formData.password,
        subscriptionValidity: formData.subscriptionValidity
    };

    if (formData.hasPayment === 'yes') {
        payload.initialPayment = {
            amount: formData.amount,
            mode: formData.paymentMode,
            referenceId: formData.referenceId
        };
    }

    try {
      const response = await fetch("/api/master-admin/approve-registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      const data = await response.json();

      if (response.ok) {
        toast({
          title: "Registration Approved",
          description: "Account created successfully.",
          className: "bg-green-600 text-white"
        })
        onSubmit()
      } else {
        throw new Error(data.error || "Failed to approve registration")
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <Card className="w-full max-w-3xl bg-gray-800 border-gray-700 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle className="text-white">Approve Registration Request</CardTitle>
              <CardDescription className="text-gray-400">Review details and create the account.</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            
            {/* --- Account Details Section --- */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="col-span-2"><h3 className="text-white font-semibold">Organization Details</h3></div>
                
                <div className="space-y-2">
                    <Label className="text-white">Firm/Center Name</Label>
                    <Input value={formData.firmName} onChange={(e) => handleInputChange("firmName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                    <Label className="text-white">Official Email</Label>
                    <Input type="email" value={formData.firmEmail} onChange={(e) => handleInputChange("firmEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                    <Label className="text-white">Phone</Label>
                    <Input value={formData.firmPhone} onChange={(e) => handleInputChange("firmPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                    <Label className="text-white">Address</Label>
                    <Input value={formData.address} onChange={(e) => handleInputChange("address", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                </div>

                <div className="col-span-2 pt-2"><h3 className="text-white font-semibold">Administrator Details</h3></div>

                <div className="space-y-2">
                    <Label className="text-white">Admin Name</Label>
                    <Input value={formData.adminName} onChange={(e) => handleInputChange("adminName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                 <div className="space-y-2">
                    <Label className="text-white">Admin Email</Label>
                    <Input type="email" value={formData.adminEmail} onChange={(e) => handleInputChange("adminEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                 <div className="space-y-2">
                    <Label className="text-white">Admin Phone</Label>
                    <Input value={formData.adminPhone} onChange={(e) => handleInputChange("adminPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                 <div className="space-y-2">
                    <Label className="text-white">Assign Password *</Label>
                    <Input type="text" placeholder="Create a temporary password" value={formData.password} onChange={(e) => handleInputChange("password", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
            </div>

            <Separator className="bg-gray-700 my-4" />

            {/* --- Payment & Subscription Section --- */}
            <div>
                <h3 className="text-white font-semibold mb-4">Initial Payment & Subscription</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                        <Label className="text-white">Record Initial Payment?</Label>
                        <Select value={formData.hasPayment} onValueChange={(val) => handleInputChange("hasPayment", val)}>
                            <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                            <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                <SelectItem value="no">No (Free Trial / Later)</SelectItem>
                                <SelectItem value="yes">Yes (Record Transaction)</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="space-y-2">
                         <Label className="text-white">Subscription Validity (Months)</Label>
                         <Input type="number" min="1" value={formData.subscriptionValidity} onChange={(e) => handleInputChange("subscriptionValidity", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                    </div>

                    {formData.hasPayment === 'yes' && (
                        <>
                             <div className="space-y-2">
                                <Label className="text-white">Amount Paid</Label>
                                <Input type="number" value={formData.amount} onChange={(e) => handleInputChange("amount", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Payment Mode</Label>
                                <Select value={formData.paymentMode} onValueChange={(val) => handleInputChange("paymentMode", val)}>
                                    <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                        <SelectItem value="cash">Cash</SelectItem>
                                        <SelectItem value="upi">UPI / Online</SelectItem>
                                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                                        <SelectItem value="cheque">Cheque</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2 md:col-span-2">
                                <Label className="text-white">Reference / Transaction ID</Label>
                                <Input value={formData.referenceId} onChange={(e) => handleInputChange("referenceId", e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="Optional" />
                            </div>
                        </>
                    )}
                </div>
            </div>

            <div className="flex justify-end space-x-4 pt-4">
              <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
              <Button type="submit" disabled={loading} className="bg-green-600 hover:bg-green-700 text-white">
                {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> Processing...</> : "Approve & Create Account"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}