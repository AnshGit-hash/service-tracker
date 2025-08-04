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

export default function RegisterPage() {
    const { toast } = useToast();
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        password: "",
        phone: "",
        role: "customer", // Default role
        firmName: "",
        address: "",
        website: "",
    });
    const [loading, setLoading] = useState(false);

    const handleInputChange = (field: string, value: string) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            const response = await fetch('/api/auth/register', {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData),
            });

            const data = await response.json();

            if (response.ok) {
                toast({
                    title: "Registration Successful",
                    description: data.message || "You can now log in with your new account.",
                });
            } else {
                throw new Error(data.error || "Failed to register");
            }
        } catch (error: any) {
            toast({
                title: "Registration Error",
                description: error.message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center p-4">
            <Card className="w-full max-w-md bg-gray-800 border-gray-700">
                <CardHeader className="text-center">
                    <CardTitle className="text-2xl">Create an Account</CardTitle>
                    <CardDescription className="text-gray-400">
                        Join as a Customer, Dealer, or Distributor.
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
                                    <Label htmlFor="customer" className="text-white">Customer</Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="dealer" id="dealer" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="dealer" className="text-white">Dealer</Label>
                                </div>
                                <div className="flex items-center space-x-2">
                                    <RadioGroupItem value="distributor" id="distributor" className="text-red-600 border-gray-600" />
                                    <Label htmlFor="distributor" className="text-white">Distributor</Label>
                                </div>
                            </RadioGroup>
                        </div>

                        {/* Conditionally render Firm details for Dealer or Distributor */}
                        {(formData.role === 'dealer' || formData.role === 'distributor') && (
                            <>
                                <div className="space-y-2 pt-2 border-t border-gray-700">
                                    <Label htmlFor="firmName" className="text-white">Firm Name *</Label>
                                    <Input
                                        id="firmName"
                                        value={formData.firmName}
                                        onChange={(e) => handleInputChange("firmName", e.target.value)}
                                        className="bg-gray-700 border-gray-600 text-white"
                                        required
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="address" className="text-white">Firm Address</Label>
                                    <Input
                                        id="address"
                                        value={formData.address}
                                        onChange={(e) => handleInputChange("address", e.target.value)}
                                        className="bg-gray-700 border-gray-600 text-white"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="website" className="text-white">Firm Website</Label>
                                    <Input
                                        id="website"
                                        type="url"
                                        value={formData.website}
                                        onChange={(e) => handleInputChange("website", e.target.value)}
                                        className="bg-gray-700 border-gray-600 text-white"
                                        placeholder="https://example.com"
                                    />
                                </div>
                            </>
                        )}

                        <div className="space-y-2 pt-2 border-t border-gray-700">
                            <Label htmlFor="name" className="text-white">Full Name *</Label>
                            <Input
                                id="name"
                                value={formData.name}
                                onChange={(e) => handleInputChange("name", e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email" className="text-white">Email *</Label>
                            <Input
                                id="email"
                                type="email"
                                value={formData.email}
                                onChange={(e) => handleInputChange("email", e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="phone" className="text-white">Phone Number *</Label>
                            <Input
                                id="phone"
                                type="tel"
                                value={formData.phone}
                                onChange={(e) => handleInputChange("phone", e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="password" className="text-white">Password *</Label>
                            <Input
                                id="password"
                                type="password"
                                value={formData.password}
                                onChange={(e) => handleInputChange("password", e.target.value)}
                                className="bg-gray-700 border-gray-600 text-white"
                                required
                            />
                        </div>

                        <Button type="submit" disabled={loading} className="w-full bg-red-600 hover:bg-red-700 mt-2">
                            {loading ? "Registering..." : "Create Account"}
                        </Button>
                    </form>
                    <div className="mt-4 text-center text-sm text-gray-400">
                        Already have an account?{" "}
                        <Link href="/" className="font-medium text-red-500 hover:underline">
                            Log in
                        </Link>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
