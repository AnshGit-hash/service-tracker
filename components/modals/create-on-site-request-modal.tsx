"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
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
        model: "",
        problemDescription: ""
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const res = await fetch("/api/on-site/requests", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData)
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to create request.");

            toast({ title: "Success", description: "On-Site Request Created." });
            onSubmit();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="bg-gray-800 text-white border-gray-700 sm:max-w-[500px]">
                <DialogHeader>
                    <DialogTitle>New On-Site Request</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Customer Section */}
                    <div className="space-y-2 border-b border-gray-700 pb-2">
                        <h3 className="text-sm font-semibold text-gray-300">Customer Details</h3>
                        <div className="grid grid-cols-2 gap-2">
                            <Input name="customerName" placeholder="Name" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                            <Input name="customerPhone" placeholder="Phone" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                        </div>
                        <Textarea name="customerAddress" placeholder="Full Address (Critical for assignment)" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                    </div>

                    {/* Product Section */}
                    <div className="space-y-2">
                        <h3 className="text-sm font-semibold text-gray-300">Product Info</h3>
                        <div className="grid grid-cols-2 gap-2">
                            <Input name="productName" placeholder="Product Name (e.g. CCTV Camera)" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                            <Input name="model" placeholder="Model Number" onChange={handleChange} className="bg-gray-700 border-gray-600" />
                        </div>
                        <Textarea name="problemDescription" placeholder="Describe the issue..." onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                    </div>

                    <DialogFooter className="pt-4">
                        <Button type="button" variant="ghost" onClick={onClose} className="text-gray-400 hover:text-white">Cancel</Button>
                        <Button type="submit" className="bg-green-600 hover:bg-green-700" disabled={loading}>
                            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Create Request"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}