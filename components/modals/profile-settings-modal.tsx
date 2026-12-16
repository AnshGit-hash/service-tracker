"use client"

import React, { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { X, Save, Loader2, Building2 } from "lucide-react"
import { PlaceholderSerialsSettings } from "@/components/serial-anchor/placeholder-serials-settings"
import { useToast } from "@/hooks/use-toast"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { isFirmAdminRole } from "@/lib/auth/roles"

interface ProfileSettingsModalProps {
    user: any; // Current User Data
    firm?: any; // Current Firm Data (Optional)
    onClose: () => void;
    onSuccess: () => void;
}

export function ProfileSettingsModal({ user, firm, onClose, onSuccess }: ProfileSettingsModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    
    // User Form State
    const [userData, setUserData] = useState({
        name: user?.name || "",
        email: user?.email || "",
        phone: user?.phone || "",
        address: user?.address || "",
        password: "", // Keep empty unless changing
        currentPassword: "", // Required by the server whenever a new password is set
        phoneOtp: "" // Code sent to the new number; required by the server whenever the phone changes
    });
    const [sendingOtp, setSendingOtp] = useState(false);
    const phoneChanged = userData.phone.trim() !== (user?.phone || "");

    const handleSendPhoneOtp = async () => {
        setSendingOtp(true);
        try {
            const res = await fetch("/api/profile/phone-otp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ phone: userData.phone.trim() })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to send OTP");
            toast({ title: "OTP sent", description: `Check WhatsApp on ${data.maskedPhone} for the code.` });
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setSendingOtp(false);
        }
    };

    // Firm Form State
    const [firmData, setFirmData] = useState({
        firmName: firm?.name || "",
        firmAddress: firm?.address || "",
        firmPhone: firm?.phone || "",
        firmWebsite: firm?.website || ""
    });

    const handleUserChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setUserData({ ...userData, [e.target.id]: e.target.value });
    };

    const handleFirmChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setFirmData({ ...firmData, [e.target.id]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            // Only send fields that changed (plus password when set)
            // so unchanged email/phone never trigger false duplicate conflicts.
            const payload: Record<string, string> = {};

            if (userData.name.trim() !== (user?.name || "")) {
                payload.name = userData.name.trim();
            }
            if (userData.email.trim() !== (user?.email || "")) {
                payload.email = userData.email.trim();
            }
            if (phoneChanged) {
                payload.phone = userData.phone.trim();
                payload.phoneOtp = userData.phoneOtp.trim();
            }
            if (userData.address.trim() !== (user?.address || "")) {
                payload.address = userData.address.trim();
            }
            if (userData.password.trim()) {
                payload.password = userData.password.trim();
                payload.currentPassword = userData.currentPassword;
            }

            if (isFirmAdminRole(user?.role)) {
                if (firmData.firmName.trim() !== (firm?.name || "")) {
                    payload.firmName = firmData.firmName.trim();
                }
                if (firmData.firmAddress.trim() !== (firm?.address || "")) {
                    payload.firmAddress = firmData.firmAddress.trim();
                }
                if (firmData.firmPhone.trim() !== (firm?.phone || "")) {
                    payload.firmPhone = firmData.firmPhone.trim();
                }
                if (firmData.firmWebsite.trim() !== (firm?.website || "")) {
                    payload.firmWebsite = firmData.firmWebsite.trim();
                }
            }

            if (Object.keys(payload).length === 0) {
                toast({ title: "No changes", description: "Nothing to update." });
                setLoading(false);
                return;
            }

            const res = await fetch("/api/profile/update", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            const data = await res.json();

            if (!res.ok) throw new Error(data.error || "Update failed");

            toast({ title: "Success", description: "Profile updated successfully." });
            onSuccess();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const isFirmAdmin = isFirmAdminRole(user?.role);
    const serialsOn = useEntitlements().isModuleOn("serial-anchors");

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={e => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <CardTitle className="text-white">Profile Settings</CardTitle>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit}>
                        <Tabs defaultValue="personal" className="w-full">
                            {/* FIX: Only show the Tab Switcher if the user is a Firm Admin */}
                            {isFirmAdmin && (
                                <TabsList className={`grid w-full ${serialsOn ? "grid-cols-3" : "grid-cols-2"} bg-gray-900`}>
                                    <TabsTrigger value="personal">Personal Info</TabsTrigger>
                                    <TabsTrigger value="firm">Firm Details</TabsTrigger>
                                    {serialsOn && <TabsTrigger value="serials">Serial Numbers</TabsTrigger>}
                                </TabsList>
                            )}

                            {/* Personal Info Tab */}
                            <TabsContent value="personal" className="space-y-4 mt-4">
                                <div className="space-y-2">
                                    <Label className="text-white">Full Name</Label>
                                    <Input id="name" value={userData.name} onChange={handleUserChange} className="bg-gray-700 border-gray-600 text-white" required />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label className="text-white">Email</Label>
                                        <Input id="email" type="email" value={userData.email} onChange={handleUserChange} className="bg-gray-700 border-gray-600 text-white" required />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Phone</Label>
                                        <Input id="phone" value={userData.phone} onChange={handleUserChange} className="bg-gray-700 border-gray-600 text-white" required />
                                    </div>
                                </div>
                                {phoneChanged && (
                                    <div className="space-y-2">
                                        <Label className="text-white">Verify new phone number</Label>
                                        <div className="flex gap-2">
                                            <Input id="phoneOtp" placeholder="OTP sent to the new number" value={userData.phoneOtp} onChange={handleUserChange} maxLength={6} className="bg-gray-700 border-gray-600 text-white" />
                                            <Button type="button" variant="outline" disabled={sendingOtp || !userData.phone.trim()} onClick={handleSendPhoneOtp} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                                                {sendingOtp ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send OTP"}
                                            </Button>
                                        </div>
                                    </div>
                                )}
                                <div className="space-y-2">
                                    <Label className="text-white">Address (Optional)</Label>
                                    <Input id="address" value={userData.address} onChange={handleUserChange} className="bg-gray-700 border-gray-600 text-white" />
                                </div>
                                <div className="pt-2 border-t border-gray-700 mt-2">
                                    <Label className="text-yellow-400 text-xs uppercase tracking-wider mb-2 block">Change Password</Label>
                                    <Input 
                                        id="password" 
                                        type="password" 
                                        placeholder="Leave blank to keep current password" 
                                        value={userData.password} 
                                        onChange={handleUserChange} 
                                        className="bg-gray-700 border-gray-600 text-white" 
                                    />
                                    {userData.password.trim() && (
                                        <Input
                                            id="currentPassword"
                                            type="password"
                                            placeholder="Current password (required to set a new one)"
                                            value={userData.currentPassword}
                                            onChange={handleUserChange}
                                            className="bg-gray-700 border-gray-600 text-white mt-2"
                                        />
                                    )}
                                </div>
                            </TabsContent>

                            {/* Firm Info Tab (Only for Admins) */}
                            {isFirmAdmin && (
                                <TabsContent value="firm" className="space-y-4 mt-4">
                                    <div className="p-3 bg-yellow-900/20 border border-yellow-600/30 rounded text-sm text-yellow-200 mb-4 flex gap-2">
                                        <Building2 className="h-4 w-4 mt-0.5" />
                                        <span>These details will appear on all generated PDF Reports and Invoices.</span>
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Firm Name</Label>
                                        <Input id="firmName" value={firmData.firmName} onChange={handleFirmChange} className="bg-gray-700 border-gray-600 text-white" required />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Firm Address</Label>
                                        <Input id="firmAddress" value={firmData.firmAddress} onChange={handleFirmChange} className="bg-gray-700 border-gray-600 text-white" required />
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label className="text-white">Firm Phone</Label>
                                            <Input id="firmPhone" value={firmData.firmPhone} onChange={handleFirmChange} className="bg-gray-700 border-gray-600 text-white" required />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Website</Label>
                                            <Input id="firmWebsite" value={firmData.firmWebsite} onChange={handleFirmChange} className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                    </div>
                                </TabsContent>
                            )}
                            {isFirmAdmin && (
                                <TabsContent value="serials" className="mt-4">
                                    <PlaceholderSerialsSettings />
                                </TabsContent>
                            )}
                        </Tabs>

                        <div className="flex justify-end space-x-3 pt-6 border-t border-gray-700 mt-6">
                            <Button type="button" variant="ghost" onClick={onClose} className="text-white hover:bg-gray-700">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-blue-600 hover:bg-blue-700">
                                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                                Save Changes
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}