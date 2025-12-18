"use client"

import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import Link from "next/link";
import { Loader2 } from "lucide-react";

export default function RegisterPage() {
    const { toast } = useToast();
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        phone: "",
        role: "customer",
        firmName: "",
        address: "",
        website: "",
        adminName: "",
        adminEmail: "",
        adminPhone: "",
    });
    const [loading, setLoading] = useState(false);
    const [submitted, setSubmitted] = useState(false);

    const handleInputChange = (field: string, value: string) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        const payload: any = {
            type: 'registration_request',
            role: formData.role,
        };

        if (formData.role === 'customer') {
            payload.name = formData.name;
            payload.email = formData.email;
            payload.phone = formData.phone;
        } else {
            payload.name = formData.adminName; 
            payload.email = formData.adminEmail;
            payload.phone = formData.adminPhone;
            payload.adminName = formData.adminName;
            payload.adminEmail = formData.adminEmail;
            payload.adminPhone = formData.adminPhone;
            payload.firmName = formData.firmName;
            payload.address = formData.address;
            payload.website = formData.website;
        }

        try {
            const response = await fetch('/api/public/inquiries', {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });

            if (response.ok) {
                setSubmitted(true);
                toast({
                    title: "Request Received",
                    description: "Your registration request has been submitted.",
                    className: "bg-green-600 text-white"
                });
            } else {
                throw new Error("Failed to submit request");
            }
        } catch (error: any) {
            toast({
                title: "Error",
                description: error.message || "Something went wrong.",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    if (submitted) {
        return (
            <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center p-4">
                 <Card className="w-full max-w-md bg-gray-800 border-gray-700 text-center">
                    <CardHeader>
                        <CardTitle className="text-2xl text-green-400">Request Submitted!</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <p className="text-gray-300">
                            Thank you for your interest in SmartCare. We have received your details.
                            <br/><br/>
                            Our onboarding team will review your request and contact you at <strong>{formData.role === 'customer' ? formData.email : formData.adminEmail}</strong> within 24 hours to complete your registration.
                        </p>
                        <Link href="/">
                            <Button className="w-full bg-red-600 hover:bg-red-700 text-white">Return to Home</Button>
                        </Link>
                    </CardContent>
                 </Card>
            </div>
        )
    }

    return (
        <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center p-4">
            <Card className="w-full max-w-md bg-gray-800 border-gray-700">
                <CardHeader className="text-center">
                    <CardTitle className="text-2xl text-white">Partner with SmartCare</CardTitle>
                    <CardDescription className="text-gray-400">
                        Submit a request to join as a Customer, Firm, or Service Center.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-3">
                            <Label className="text-white">I am a... *</Label>
                            <RadioGroup
                                value={formData.role}
                                onValueChange={(value) => handleInputChange("role", value)}
                                className="flex flex-wrap gap-4 pt-1"
                            >
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="customer" id="customer" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="customer" className="text-gray-300">Customer</Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="firmAdmin" id="firmAdmin" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="firmAdmin" className="text-gray-300">Distributor/Firm</Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="service-center" id="service-center" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="service-center" className="text-gray-300">Service Center</Label>
                                </div>
                            </RadioGroup>
                        </div>

                        {/* Firm/Service Center details */}
                        {(formData.role === 'firmAdmin' || formData.role === 'service-center') && (
                            <>
                                <div className="space-y-2 pt-2 border-t border-gray-700">
                                    <Label htmlFor="firmName" className="text-gray-300">
                                        {formData.role === 'firmAdmin' ? 'Firm Name' : 'Service Center Name'} *
                                    </Label>
                                    <Input id="firmName" value={formData.firmName} onChange={(e) => handleInputChange("firmName", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="address" className="text-gray-300">Address</Label>
                                    <Input id="address" value={formData.address} onChange={(e) => handleInputChange("address", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="website" className="text-gray-300">Website</Label>
                                    <Input id="website" type="url" value={formData.website} onChange={(e) => handleInputChange("website", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" placeholder="https://example.com" />
                                </div>

                                <div className="space-y-2 pt-2 border-t border-gray-700">
                                    <Label htmlFor="adminName" className="text-gray-300">Admin Full Name *</Label>
                                    <Input id="adminName" value={formData.adminName} onChange={(e) => handleInputChange("adminName", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="adminEmail" className="text-gray-300">Admin Email *</Label>
                                    <Input id="adminEmail" type="email" value={formData.adminEmail} onChange={(e) => handleInputChange("adminEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="adminPhone" className="text-gray-300">Admin Phone Number *</Label>
                                    <Input id="adminPhone" type="tel" value={formData.adminPhone} onChange={(e) => handleInputChange("adminPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                            </>
                        )}

                        {/* Customer details */}
                        {formData.role === 'customer' && (
                            <>
                                <div className="space-y-2 pt-2 border-t border-gray-700">
                                    <Label htmlFor="name" className="text-gray-300">Full Name *</Label>
                                    <Input id="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="email" className="text-gray-300">Email *</Label>
                                    <Input id="email" type="email" value={formData.email} onChange={(e) => handleInputChange("email", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="phone" className="text-gray-300">Phone Number *</Label>
                                    <Input id="phone" type="tel" value={formData.phone} onChange={(e) => handleInputChange("phone", e.target.value)} className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400" required />
                                </div>
                            </>
                        )}

                        <Button type="submit" disabled={loading} className="w-full bg-red-600 hover:bg-red-700 text-white mt-2">
                            {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> Submitting...</> : "Request Registration"}
                        </Button>
                    </form>
                    <div className="mt-4 text-center text-sm text-gray-400">
                        Already have an account?{" "}
                        <Link href="/dashboard" className="font-medium text-red-500 hover:underline">
                            Log in
                        </Link>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}