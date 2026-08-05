"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface EditOnSiteRequestModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

const formatDateForInput = (value?: string | Date | null) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toISOString().slice(0, 10);
};

function isValidPhone(phone: string) {
    const digits = phone.replace(/\D/g, "");
    const local = digits.startsWith("91") && digits.length === 12
        ? digits.slice(2)
        : digits.startsWith("0")
            ? digits.slice(1)
            : digits;
    return local.length === 10;
}

export function EditOnSiteRequestModal({ request, onClose, onSubmit }: EditOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);

    const [formData, setFormData] = useState({
        customerName: request.customerDetails?.name || "",
        customerPhone: request.customerDetails?.phone || "",
        alternatePhone: request.customerDetails?.alternatePhone || "",
        customerAddress: request.customerDetails?.address || "",
        customerPincode: request.customerDetails?.pincode || "",
        productName: request.productDetails?.name || "",
        productModel: request.productDetails?.model || "",
        productSerialNumber: request.productDetails?.serialNumber || "",
        problemDescription: request.productDetails?.problemDescription || "",
        billerName: request.billingDetails?.billerName || "",
        billingDate: formatDateForInput(request.billingDetails?.billingDate),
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
                    problemDescription: formData.problemDescription,
                },
                billingDetails: {
                    billerName: formData.billerName,
                    billingDate: formData.billingDate || null,
                },
            };

            const res = await fetch(`/api/on-site/requests/${request._id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });

            if (res.ok) {
                toast({ title: "Request Updated", description: "On-site request details have been saved." });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to update request.", variant: "destructive" });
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
                    <DialogTitle className="text-xl text-white">Edit On-Site Request</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Update customer, product, and billing details for ticket {request.ticketId}.
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="customerName" className="text-gray-300">Customer Name <span className="text-red-500">*</span></Label>
                            <Input id="customerName" name="customerName" value={formData.customerName} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="customerPhone" className="text-gray-300">Phone Number <span className="text-red-500">*</span></Label>
                            <Input id="customerPhone" name="customerPhone" value={formData.customerPhone} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="alternatePhone" className="text-gray-300">Alternate Phone</Label>
                            <Input id="alternatePhone" name="alternatePhone" value={formData.alternatePhone} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="customerPincode" className="text-gray-300">Customer Pincode</Label>
                            <Input id="customerPincode" name="customerPincode" value={formData.customerPincode} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="customerAddress" className="text-gray-300">Site Address <span className="text-red-500">*</span></Label>
                        <Textarea id="customerAddress" name="customerAddress" value={formData.customerAddress} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white min-h-[88px]" required />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4 mt-2 border-gray-800">
                        <div className="grid gap-2">
                            <Label htmlFor="productName" className="text-gray-300">Product/System <span className="text-red-500">*</span></Label>
                            <Input id="productName" name="productName" value={formData.productName} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="productModel" className="text-gray-300">Model</Label>
                            <Input id="productModel" name="productModel" value={formData.productModel} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                        <div className="grid gap-2 md:col-span-2">
                            <Label htmlFor="productSerialNumber" className="text-gray-300">Serial Number</Label>
                            <Input id="productSerialNumber" name="productSerialNumber" value={formData.productSerialNumber} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="problemDescription" className="text-gray-300">Reported Issue <span className="text-red-500">*</span></Label>
                        <Textarea id="problemDescription" name="problemDescription" value={formData.problemDescription} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white min-h-[100px]" required />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4 mt-2 border-gray-800">
                        <div className="grid gap-2">
                            <Label htmlFor="billerName" className="text-gray-300">Biller Name</Label>
                            <Input id="billerName" name="billerName" value={formData.billerName} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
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
                            Save Changes
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
