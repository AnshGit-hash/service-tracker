"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface CreateOnSiteRequestModalProps {
    onClose: () => void;
    onSubmit: () => void;
}

function isValidPhone(phone: string) {
    const digits = phone.replace(/\D/g, "");
    const local = digits.startsWith("91") && digits.length === 12
        ? digits.slice(2)
        : digits.startsWith("0")
            ? digits.slice(1)
            : digits;
    return local.length === 10;
}

export function CreateOnSiteRequestModal({ onClose, onSubmit }: CreateOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);

    const [formData, setFormData] = useState({
        customerName: "",
        customerPhone: "",
        alternatePhone: "",
        customerAddress: "",
        customerPincode: "",
        productName: "",
        productModel: "",
        productSerialNumber: "",
        problemDescription: "",
        billerName: "",
        billingDate: "",
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.customerName || !formData.customerPhone || !formData.customerAddress || !formData.productName || !formData.problemDescription) {
            toast({ title: "Validation Error", description: "Please fill in all required fields.", variant: "destructive" });
            return;
        }

        if (!isValidPhone(formData.customerPhone)) {
            toast({ title: "Validation Error", description: "Please enter a valid 10-digit customer phone number.", variant: "destructive" });
            return;
        }

        if (formData.alternatePhone && !isValidPhone(formData.alternatePhone)) {
            toast({ title: "Validation Error", description: "Please enter a valid 10-digit alternate phone number.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const payload = {
                customerDetails: {
                    name: formData.customerName,
                    phone: formData.customerPhone,
                    alternatePhone: formData.alternatePhone,
                    address: formData.customerAddress,
                    pincode: formData.customerPincode,
                },
                productDetails: {
                    name: formData.productName,
                    model: formData.productModel,
                    serialNumber: formData.productSerialNumber,
                    problemDescription: formData.problemDescription
                },
                billingDetails: {
                    billerName: formData.billerName,
                    billingDate: formData.billingDate || null,
                },
            };

            const res = await fetch("/api/on-site/requests", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            const data = await res.json().catch(() => ({}));

            if (res.ok) {
                if (data.notificationSent) {
                    toast({
                        title: "Request Created",
                        description: `Ticket ${data.ticketId} logged and customer notified on WhatsApp.`,
                    });
                } else {
                    toast({
                        title: "Request Created",
                        description: data.notificationReason
                            ? `Ticket ${data.ticketId} saved. ${data.notificationReason}`
                            : `Ticket ${data.ticketId} saved, but WhatsApp notification was not sent.`,
                    });
                }
                onSubmit();
            } else {
                toast({ title: "Error", description: data.error || "Failed to create request.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Create On-Site Request</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Log a new field service visit. The customer will receive a WhatsApp confirmation when messaging is enabled.
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    <div className="text-sm font-medium text-gray-200">Customer</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="customerName" className="text-gray-300">Customer Name <span className="text-red-500">*</span></Label>
                            <Input id="customerName" name="customerName" value={formData.customerName} onChange={handleChange} placeholder="John Doe" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="customerPhone" className="text-gray-300">Phone Number <span className="text-red-500">*</span></Label>
                            <Input id="customerPhone" name="customerPhone" value={formData.customerPhone} onChange={handleChange} placeholder="9876543210" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="alternatePhone" className="text-gray-300">Alternate Phone</Label>
                            <Input id="alternatePhone" name="alternatePhone" value={formData.alternatePhone} onChange={handleChange} placeholder="Optional backup number" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="customerPincode" className="text-gray-300">Customer Pincode</Label>
                            <Input id="customerPincode" name="customerPincode" value={formData.customerPincode} onChange={handleChange} placeholder="e.g. 226010" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="customerAddress" className="text-gray-300">Site Address <span className="text-red-500">*</span></Label>
                        <Textarea id="customerAddress" name="customerAddress" value={formData.customerAddress} onChange={handleChange} placeholder="Complete physical address..." className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500 min-h-[88px]" required />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4 mt-2 border-gray-800">
                        <div className="md:col-span-2 text-sm font-medium text-gray-200">Product / Issue</div>
                        <div className="grid gap-2">
                            <Label htmlFor="productName" className="text-gray-300">Product/System <span className="text-red-500">*</span></Label>
                            <Input id="productName" name="productName" value={formData.productName} onChange={handleChange} placeholder="e.g. 8-Ch NVR System" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="productModel" className="text-gray-300">Model (Optional)</Label>
                            <Input id="productModel" name="productModel" value={formData.productModel} onChange={handleChange} placeholder="Model Number" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                        <div className="grid gap-2 md:col-span-2">
                            <Label htmlFor="productSerialNumber" className="text-gray-300">Serial Number</Label>
                            <Input id="productSerialNumber" name="productSerialNumber" value={formData.productSerialNumber} onChange={handleChange} placeholder="Product serial number" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="problemDescription" className="text-gray-300">Reported Issue <span className="text-red-500">*</span></Label>
                        <Textarea id="problemDescription" name="problemDescription" value={formData.problemDescription} onChange={handleChange} placeholder="Describe the problem reported by the customer..." className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500 min-h-[100px]" required />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4 mt-2 border-gray-800">
                        <div className="md:col-span-2 text-sm font-medium text-gray-200">Billing (Optional)</div>
                        <div className="grid gap-2">
                            <Label htmlFor="billerName" className="text-gray-300">Biller Name</Label>
                            <Input id="billerName" name="billerName" value={formData.billerName} onChange={handleChange} placeholder="Billing party or operator" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="billingDate" className="text-gray-300">Billing Date</Label>
                            <Input id="billingDate" name="billingDate" type="date" value={formData.billingDate} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>

                    <DialogFooter className="mt-4">
                        <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                        <Button type="submit" disabled={loading} className="bg-blue-600 hover:bg-blue-700 text-white">
                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create Request
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
