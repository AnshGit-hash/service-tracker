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

export function CreateOnSiteRequestModal({ onClose, onSubmit }: CreateOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    
    const [formData, setFormData] = useState({
        customerName: "",
        customerPhone: "",
        customerAddress: "",
        productName: "",
        productModel: "",
        problemDescription: ""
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

        setLoading(true);
        try {
            const payload = {
                customerDetails: {
                    name: formData.customerName,
                    phone: formData.customerPhone,
                    address: formData.customerAddress
                },
                productDetails: {
                    name: formData.productName,
                    model: formData.productModel,
                    problemDescription: formData.problemDescription
                }
            };

            const res = await fetch("/api/on-site/requests", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                toast({ title: "Request Created", description: "On-site request logged and customer notified." });
                onSubmit();
            } else {
                const data = await res.json();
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
            <DialogContent className="sm:max-w-[500px] bg-white text-gray-900 dark:bg-gray-900 dark:text-white">
                <DialogHeader>
                    <DialogTitle>Create On-Site Request</DialogTitle>
                    <DialogDescription>
                        Log a new field service visit. The customer will receive a WhatsApp confirmation.
                    </DialogDescription>
                </DialogHeader>
                
                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    <div className="grid grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="customerName">Customer Name <span className="text-red-500">*</span></Label>
                            <Input id="customerName" name="customerName" value={formData.customerName} onChange={handleChange} placeholder="John Doe" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="customerPhone">Phone Number <span className="text-red-500">*</span></Label>
                            <Input id="customerPhone" name="customerPhone" value={formData.customerPhone} onChange={handleChange} placeholder="9876543210" required />
                        </div>
                    </div>
                    
                    <div className="grid gap-2">
                        <Label htmlFor="customerAddress">Site Address <span className="text-red-500">*</span></Label>
                        <Textarea id="customerAddress" name="customerAddress" value={formData.customerAddress} onChange={handleChange} placeholder="Complete physical address..." required />
                    </div>

                    <div className="grid grid-cols-2 gap-4 border-t pt-4 mt-2 border-gray-200 dark:border-gray-800">
                        <div className="grid gap-2">
                            <Label htmlFor="productName">Product/System <span className="text-red-500">*</span></Label>
                            <Input id="productName" name="productName" value={formData.productName} onChange={handleChange} placeholder="e.g. 8-Ch NVR System" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="productModel">Model (Optional)</Label>
                            <Input id="productModel" name="productModel" value={formData.productModel} onChange={handleChange} placeholder="Model Number" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="problemDescription">Reported Issue <span className="text-red-500">*</span></Label>
                        <Textarea id="problemDescription" name="problemDescription" value={formData.problemDescription} onChange={handleChange} placeholder="Describe the problem reported by the customer..." required />
                    </div>

                    <DialogFooter className="mt-4">
                        <Button type="button" variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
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