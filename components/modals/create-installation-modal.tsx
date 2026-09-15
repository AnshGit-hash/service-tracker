"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface CreateInstallationModalProps {
    onClose: () => void;
    onSubmit: () => void;
}

export function CreateInstallationModal({ onClose, onSubmit }: CreateInstallationModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        name: "",
        phone: "",
        alternatePhone: "",
        address: "",
        pincode: "",
        totalCharge: "",
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.name.trim() || !formData.phone.trim() || !formData.address.trim()) {
            toast({ title: "Validation Error", description: "Customer name, phone, and address are required.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch("/api/installation/requests", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    customerDetails: {
                        name: formData.name.trim(),
                        phone: formData.phone.trim(),
                        alternatePhone: formData.alternatePhone.trim(),
                        address: formData.address.trim(),
                        pincode: formData.pincode.trim(),
                    },
                    totalCharge: formData.totalCharge ? Number(formData.totalCharge) : undefined,
                }),
            });

            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                toast({ title: "Installation Created", description: `Ticket ${data.installationCode} created.` });
                onSubmit();
            } else {
                toast({ title: "Error", description: data.error || "Failed to create installation.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[520px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">New Installation Request</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Log where an installation is needed. You&apos;ll assign engineers, upload the bill, and record installed items separately.
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label htmlFor="name" className="text-gray-300">Customer Name <span className="text-red-400">*</span></Label>
                        <Input id="name" name="name" value={formData.name} onChange={handleChange} required className="bg-gray-800 border-gray-700 text-white" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="phone" className="text-gray-300">Phone <span className="text-red-400">*</span></Label>
                            <Input id="phone" name="phone" value={formData.phone} onChange={handleChange} required className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="alternatePhone" className="text-gray-300">Alternate Phone</Label>
                            <Input id="alternatePhone" name="alternatePhone" value={formData.alternatePhone} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="address" className="text-gray-300">Installation Address <span className="text-red-400">*</span></Label>
                        <Textarea id="address" name="address" value={formData.address} onChange={handleChange} required className="bg-gray-800 border-gray-700 text-white min-h-[90px]" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="pincode" className="text-gray-300">Pincode</Label>
                            <Input id="pincode" name="pincode" value={formData.pincode} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="totalCharge" className="text-gray-300">Expected Total Charge (Rs.)</Label>
                            <Input id="totalCharge" name="totalCharge" type="number" min="0" step="0.01" value={formData.totalCharge} onChange={handleChange} placeholder="From the bill, if known" className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>

                    <DialogFooter className="mt-2">
                        <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                        <Button type="submit" disabled={loading} className="bg-blue-600 hover:bg-blue-700 text-white">
                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create Installation
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
