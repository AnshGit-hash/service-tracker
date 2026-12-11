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

interface Engineer {
    _id: string;
    name: string;
    email?: string | null;
    phone: string;
    address?: string;
    area?: string;
    pincode?: string;
    status: "active" | "inactive";
    permissions?: string[];
    branchId?: string | null;
    branchName?: string | null;
}

interface EditEngineerModalProps {
    engineer: Engineer;
    onClose: () => void;
    onSubmit: () => void;
}

const OWN_TEAM = "__firm__";

export function EditEngineerModal({ engineer, onClose, onSubmit }: EditEngineerModalProps) {
    const { toast } = useToast();
    const { user } = useAuth();
    // Only the firm admin can move an engineer between its own team and the service centers.
    const canPickCenter = isFirmAdminRole(user?.role);
    const { branches } = useBranchOptions(canPickCenter);
    const [branchId, setBranchId] = useState<string>(engineer.branchId ? String(engineer.branchId) : OWN_TEAM);
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        name: engineer.name || "",
        email: engineer.email || "",
        phone: engineer.phone || "",
        password: "",
        address: engineer.address || "",
        area: engineer.area || "",
        pincode: engineer.pincode || "",
    });
    const [canCreateOnSite, setCanCreateOnSite] = useState(engineer.permissions?.includes('on-site-create') ?? false);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.name.trim() || !formData.phone.trim()) {
            toast({ title: "Validation Error", description: "Name and phone are required.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/firm-admin/engineers/${engineer._id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...formData, permissions: canCreateOnSite ? ['on-site-create'] : [], ...(canPickCenter ? { branchId: branchId === OWN_TEAM ? null : branchId } : {}) }),
            });

            if (res.ok) {
                toast({ title: "Engineer Updated", description: "Engineer details saved successfully." });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to update engineer.", variant: "destructive" });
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
                    <DialogTitle className="text-xl text-white">Edit Field Engineer</DialogTitle>
                    <DialogDescription>
                        <span className="text-gray-400">Update engineer profile details. Leave password empty to keep the current password.</span>
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    {canPickCenter && (
                        <div className="grid gap-2">
                            <Label htmlFor="edit-engineer-center" className="text-gray-300">Team</Label>
                            <select
                                id="edit-engineer-center"
                                value={branchId}
                                onChange={(e) => setBranchId(e.target.value)}
                                className="bg-gray-800 border border-gray-700 text-white rounded-md px-3 py-2 text-sm"
                            >
                                <option value={OWN_TEAM}>Firm&apos;s own engineers</option>
                                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.city ? ` — ${b.city}` : ""}</option>)}
                                {engineer.branchId && !branches.some((b) => b.id === String(engineer.branchId)) && (
                                    <option value={String(engineer.branchId)}>{engineer.branchName || "Current center"} (inactive)</option>
                                )}
                            </select>
                            <p className="text-xs text-gray-500">An engineer with active on-site jobs can&apos;t be moved until those are reassigned or closed.</p>
                        </div>
                    )}

                    <div className="grid gap-2">
                        <Label htmlFor="edit-engineer-name" className="text-gray-300">Full Name <span className="text-red-400">*</span></Label>
                        <Input id="edit-engineer-name" name="name" value={formData.name} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" required />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="edit-engineer-phone" className="text-gray-300">Phone Number <span className="text-red-400">*</span></Label>
                            <Input id="edit-engineer-phone" name="phone" value={formData.phone} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="edit-engineer-email" className="text-gray-300">Email</Label>
                            <Input id="edit-engineer-email" name="email" type="email" value={formData.email} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="edit-engineer-password" className="text-gray-300">New Password</Label>
                        <Input id="edit-engineer-password" name="password" type="password" value={formData.password} onChange={handleChange} placeholder="Leave blank to keep existing password" className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500" />
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="edit-engineer-address" className="text-gray-300">Home/Base Address</Label>
                        <Textarea id="edit-engineer-address" name="address" value={formData.address} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white min-h-[90px]" />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="edit-engineer-area" className="text-gray-300">Engineer Area</Label>
                            <Input id="edit-engineer-area" name="area" value={formData.area} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="edit-engineer-pincode" className="text-gray-300">Engineer Pincode</Label>
                            <Input id="edit-engineer-pincode" name="pincode" value={formData.pincode} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" />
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

                    <DialogFooter className="mt-2">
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
