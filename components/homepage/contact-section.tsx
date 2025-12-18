"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Phone, Mail, MapPin, Clock, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

export function ContactSection() {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        firstName: "",
        lastName: "",
        email: "",
        phone: "",
        message: ""
    });

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { id, value } = e.target;
        setFormData(prev => ({ ...prev, [id]: value }));
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            const payload = {
                name: `${formData.firstName} ${formData.lastName}`.trim(),
                email: formData.email,
                phone: formData.phone,
                message: formData.message,
                type: 'general_inquiry'
            };

            const response = await fetch('/api/public/inquiries', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (response.ok) {
                toast({
                    title: "Message Sent",
                    description: "We have received your message and will contact you shortly.",
                    variant: "default",
                    className: "bg-green-600 text-white"
                });
                setFormData({ firstName: "", lastName: "", email: "", phone: "", message: "" }); // Reset form
            } else {
                throw new Error("Failed to send message");
            }
        } catch (error) {
            toast({
                title: "Error",
                description: "Something went wrong. Please try again later.",
                variant: "destructive"
            });
        } finally {
            setLoading(false);
        }
    };

    const contactDetails = [
        {
            icon: MapPin,
            title: "Service Center Address",
            lines: ["SmartCare, Phase 2, Shahi Building,", "Cinema Road, Golghar, Gorakhpur - 273001", "UP, India"],
            note: "Walk-ins welcome during business hours"
        },
        {
            icon: Phone,
            title: "Phone Numbers",
            lines: ["Support: +91-9598413413", "WhatsApp: +91-9598412412"],
        },
        {
            icon: Mail,
            title: "Email Addresses",
            lines: ["smartcare471@gmail.com"],
        },
        {
            icon: Clock,
            title: "Business Hours",
            lines: ["Monday - Saturday: 10:00 AM - 7:00 PM", "Sunday: Closed"],
            note: "24/7 WhatsApp Support"
        },
    ]

    return (
        <section id="contact" className="py-24 bg-white">
            <div className="container mx-auto px-4">
                <div className="text-center mb-16">
                    <h2 className="text-3xl lg:text-4xl font-bold text-gray-900 mb-4">Get In Touch</h2>
                    <p className="text-lg text-gray-600 max-w-3xl mx-auto">
                        Have questions or need to start a service request? Visit us or send a message, and our team will be happy to assist you.
                    </p>
                </div>

                <div className="grid lg:grid-cols-2 gap-12 items-start">
                    <div>
                        <h3 className="text-2xl font-bold text-gray-900 mb-8">Contact Information</h3>
                        <div className="space-y-8">
                            {contactDetails.map((detail, index) => (
                                <div key={index} className="flex items-start space-x-5">
                                    <div className="bg-red-100 p-3 rounded-lg mt-1">
                                        <detail.icon className="h-6 w-6 text-red-600" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-gray-800 mb-1">{detail.title}</h4>
                                        <div className="text-gray-600 space-y-1">
                                            {detail.lines.map(line => <p key={line}>{line}</p>)}
                                        </div>
                                        {detail.note && <p className="text-sm text-red-600 mt-2 font-medium">{detail.note}</p>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <Card className="bg-gray-50/80 shadow-lg rounded-2xl border-gray-200/80">
                        <CardHeader>
                            <CardTitle className="text-2xl text-gray-900">Send us a Message</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <form onSubmit={handleSubmit} className="space-y-5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label htmlFor="firstName" className="block text-sm font-medium text-gray-700 mb-1.5">First Name *</label>
                                        <Input id="firstName" value={formData.firstName} onChange={handleInputChange} placeholder="John" required className="bg-white text-gray-900" />
                                    </div>
                                    <div>
                                        <label htmlFor="lastName" className="block text-sm font-medium text-gray-700 mb-1.5">Last Name *</label>
                                        <Input id="lastName" value={formData.lastName} onChange={handleInputChange} placeholder="Doe" required className="bg-white text-gray-900" />
                                    </div>
                                </div>
                                <div>
                                    <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1.5">Email *</label>
                                    <Input id="email" type="email" value={formData.email} onChange={handleInputChange} placeholder="john.doe@example.com" required className="bg-white text-gray-900" />
                                </div>
                                <div>
                                    <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-1.5">Phone Number</label>
                                    <Input id="phone" value={formData.phone} onChange={handleInputChange} placeholder="+91-1234567890" className="bg-white text-gray-900" required />
                                </div>
                                <div>
                                    <label htmlFor="message" className="block text-sm font-medium text-gray-700 mb-1.5">Message *</label>
                                    <Textarea id="message" rows={5} value={formData.message} onChange={handleInputChange} placeholder="How can we help you today?" required className="bg-white text-gray-900" />
                                </div>
                                <Button type="submit" disabled={loading} className="w-full bg-red-600 hover:bg-red-700 text-white font-semibold py-3">
                                    {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Sending...</> : "Send Message"}
                                </Button>
                            </form>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </section>
    )
}