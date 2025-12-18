"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Check, X } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import Link from "next/link"

export function PricingSection() {
    const [isAnnual, setIsAnnual] = useState(false)

    const plans = [
        {
            name: "Basic",
            description: "Essential tools for managing your service center.",
            monthlyPrice: 500,
            yearlyPrice: 5000,
            features: [
                { name: "Service Request Management", included: true },
                { name: "Digital RMA Slips", included: true },
                { name: "Basic Reporting", included: true },
                { name: "Customer Database", included: true },
                { name: "WhatsApp Notifications", included: false },
                { name: "Priority Support", included: false },
            ],
            // Dark mode styling for borders and background
            borderColor: "border-gray-700",
            bgColor: "bg-gray-800",
            btnStyle: "bg-gray-700 hover:bg-gray-600 text-white border-gray-600"
        },
        {
            name: "Advanced",
            description: "Full automation with WhatsApp integration.",
            monthlyPrice: 1000,
            yearlyPrice: 10000,
            features: [
                { name: "Service Request Management", included: true },
                { name: "Digital RMA Slips", included: true },
                { name: "Advanced Reporting", included: true },
                { name: "Customer Database", included: true },
                { name: "WhatsApp Notifications", included: true },
                { name: "Priority Support", included: true },
            ],
            // Highlighting the advanced plan
            borderColor: "border-red-500/50",
            bgColor: "bg-gray-800/50", // Slightly different to stand out or keep same
            btnStyle: "bg-red-600 hover:bg-red-700 text-white"
        }
    ]

    return (
        <section id="pricing" className="py-24 bg-gray-900">
            <div className="container mx-auto px-4">
                <div className="text-center mb-16">
                    <h2 className="text-3xl lg:text-4xl font-bold text-white mb-4">Transparent Pricing</h2>
                    <p className="text-lg text-gray-400 max-w-2xl mx-auto mb-8">
                        Choose the plan that fits your business needs. No hidden fees.
                    </p>

                    <div className="flex items-center justify-center space-x-4">
                        <Label htmlFor="billing-mode" className={`text-sm font-medium ${!isAnnual ? 'text-white' : 'text-gray-400'}`}>Monthly</Label>
                        <Switch
                            id="billing-mode"
                            checked={isAnnual}
                            onCheckedChange={setIsAnnual}
                            className="data-[state=checked]:bg-red-600"
                        />
                        <Label htmlFor="billing-mode" className={`text-sm font-medium ${isAnnual ? 'text-white' : 'text-gray-400'}`}>
                            Yearly <span className="text-red-500 text-xs ml-1">(Save ~17%)</span>
                        </Label>
                    </div>
                </div>

                <div className="grid md:grid-cols-2 gap-8 max-w-4xl mx-auto">
                    {plans.map((plan) => (
                        <Card key={plan.name} className={`relative flex flex-col ${plan.borderColor} ${plan.bgColor} shadow-lg transition-all duration-300 border`}>
                            <CardHeader>
                                <CardTitle className="text-2xl font-bold text-white">{plan.name}</CardTitle>
                                <CardDescription className="mt-2 text-gray-400">{plan.description}</CardDescription>
                            </CardHeader>
                            <CardContent className="flex-grow">
                                <div className="mb-6">
                                    <span className="text-4xl font-extrabold text-white">
                                        ₹{isAnnual ? plan.yearlyPrice : plan.monthlyPrice}
                                    </span>
                                    <span className="text-gray-400 font-medium">
                                        /{isAnnual ? 'year' : 'month'}
                                    </span>
                                </div>
                                <ul className="space-y-3">
                                    {plan.features.map((feature, idx) => (
                                        <li key={idx} className="flex items-center">
                                            {feature.included ? (
                                                <Check className="h-5 w-5 text-green-500 mr-3 flex-shrink-0" />
                                            ) : (
                                                <X className="h-5 w-5 text-gray-600 mr-3 flex-shrink-0" />
                                            )}
                                            <span className={feature.included ? 'text-gray-300' : 'text-gray-500'}>
                                                {feature.name}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </CardContent>
                            <CardFooter>
                                <Link href="/register" className="w-full">
                                    <Button 
                                        className={`w-full ${plan.btnStyle}`} 
                                    >
                                        Get Started
                                    </Button>
                                </Link>
                            </CardFooter>
                        </Card>
                    ))}
                </div>
            </div>
        </section>
    )
}