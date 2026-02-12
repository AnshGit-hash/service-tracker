"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface CreateEngineerModalProps {
    onClose: () => void;
    onSubmit: () => void;
}

export function CreateEngineerModal({ onClose, onSubmit }: CreateEngineerModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        phone: "",
        password: "",
        address: ""
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.name || !formData.email || !formData.password || !formData.address) {
            toast({ title: "Missing Fields", description: "All fields are required, including Address.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch("/api/firm-admin/engineers", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData)
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to create engineer.");

            toast({ title: "Success", description: "Engineer enrolled successfully." });
            onSubmit();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="bg-gray-800 text-white border-gray-700 sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>Enroll New Engineer</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="name">Full Name</Label>
                        <Input id="name" name="name" placeholder="John Doe" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="email">Email</Label>
                        <Input id="email" name="email" type="email" placeholder="john@example.com" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="phone">Phone</Label>
                        <Input id="phone" name="phone" placeholder="9876543210" onChange={handleChange} className="bg-gray-700 border-gray-600" />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="address">Base Address (Mandatory)</Label>
                        <Input id="address" name="address" placeholder="Sector 5, Gorakhpur" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                        <p className="text-xs text-gray-400">Used for proximity assignment.</p>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="password">Password</Label>
                        <Input id="password" name="password" type="password" onChange={handleChange} className="bg-gray-700 border-gray-600" required />
                    </div>
                    <DialogFooter className="pt-4">
                        <Button type="button" variant="ghost" onClick={onClose} className="text-gray-400 hover:text-white">Cancel</Button>
                        <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={loading}>
                            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Enroll Engineer"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}