"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useBranchOptions } from "@/components/on-site/use-branch-options"
import { isFirmAdminRole } from "@/lib/auth/roles"

interface CreateEngineerModalProps {
    onClose: () => void;
    onSubmit: () => void;
    /** Pre-selects a service center for the firm admin (e.g. when adding from a center's own list). */
    defaultBranchId?: string | null;
}

const OWN_TEAM = "__firm__";

export function CreateEngineerModal({ onClose, onSubmit, defaultBranchId }: CreateEngineerModalProps) {
    const { toast } = useToast();
    const { user } = useAuth();
    // A center's manager always adds to their own center, so only the firm admin picks one.
    const canPickCenter = isFirmAdminRole(user?.role);
    const { branches } = useBranchOptions(canPickCenter);
    const [branchId, setBranchId] = useState<string>(defaultBranchId || OWN_TEAM);
    const [loading, setLoading] = useState(false);
    
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        phone: "",
        password: "",
        address: "",
        area: "",
        pincode: ""
    });
    const [canCreateOnSite, setCanCreateOnSite] = useState(false);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        
        if (!formData.name || !formData.phone || !formData.password) {
            toast({ title: "Validation Error", description: "Name, phone, and password are required.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch("/api/firm-admin/engineers", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...formData, permissions: canCreateOnSite ? ['on-site-create'] : [], ...(canPickCenter ? { branchId: branchId === OWN_TEAM ? null : branchId } : {}) })
            });

            if (res.ok) {
                toast({ title: "Engineer Enrolled", description: "Field engineer account created successfully." });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to enroll engineer.", variant: "destructive" });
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
                    <DialogTitle className="text-xl text-white">Enroll Field Engineer</DialogTitle>
                    <DialogDescription>
                        <span className="text-gray-400">Create an account for a new on-site field engineer. They will use these credentials to log into the Engineer App.</span>
                    </DialogDescription>
                </DialogHeader>
                
                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    {canPickCenter && (
                        <div className="grid gap-2">
                            <Label htmlFor="engineer-center" className="text-gray-300">Team</Label>
                            <select
                                id="engineer-center"
                                value={branchId}
                                onChange={(e) => setBranchId(e.target.value)}
                                className="bg-gray-800 border border-gray-700 text-white rounded-md px-3 py-2 text-sm"
                            >
                                <option value={OWN_TEAM}>Firm&apos;s own engineers</option>
                                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.city ? ` — ${b.city}` : ""}</option>)}
                            </select>
                            <p className="text-xs text-gray-500">Engineers of a service center only get that center&apos;s tickets.</p>
                        </div>
                    )}

                    <div className="grid gap-2">
                        <Label htmlFor="name" className="text-gray-300">Full Name <span className="text-red-400">*</span></Label>
                        <Input id="name" name="name" value={formData.name} onChange={handleChange} placeholder="Engineer Name" required className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="phone" className="text-gray-300">Phone Number <span className="text-red-400">*</span></Label>
                            <Input id="phone" name="phone" value={formData.phone} onChange={handleChange} placeholder="10-digit number" required className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="email" className="text-gray-300">Email (Optional)</Label>
                            <Input id="email" name="email" type="email" value={formData.email} onChange={handleChange} placeholder="Email address" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="password" className="text-gray-300">Login Password <span className="text-red-400">*</span></Label>
                        <Input id="password" name="password" type="password" value={formData.password} onChange={handleChange} placeholder="Enter a secure password" required className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="address" className="text-gray-300">Home/Base Address</Label>
                        <Textarea id="address" name="address" value={formData.address} onChange={handleChange} placeholder="Address for dispatch references..." className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500 min-h-[100px]" />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="area" className="text-gray-300">Engineer Area</Label>
                            <Input id="area" name="area" value={formData.area} onChange={handleChange} placeholder="e.g. Gomti Nagar" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="pincode" className="text-gray-300">Engineer Pincode</Label>
                            <Input id="pincode" name="pincode" value={formData.pincode} onChange={handleChange} placeholder="e.g. 226010" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                        </div>
                    </div>

                    <label className="flex items-start gap-2 text-sm text-gray-200 cursor-pointer rounded-md border border-gray-700 bg-gray-900/40 p-3">
                        <input
                            type="checkbox"
                            checked={canCreateOnSite}
                            onChange={(e) => setCanCreateOnSite(e.target.checked)}
                            className="h-4 w-4 mt-0.5"
                        />
                        <span>
                            Can create on-site tickets (main engineer)
                            <span className="block text-xs text-gray-400">
                                Lets this engineer log new on-site service requests, not just work ones already assigned to them.
                            </span>
                        </span>
                    </label>

                    <DialogFooter className="mt-4">
                        <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                        <Button type="submit" disabled={loading} className="bg-green-600 hover:bg-green-700 text-white">
                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create Account
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
