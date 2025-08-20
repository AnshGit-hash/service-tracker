import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { MessageSquare, Store, FileText, Clock, Shield, Headphones, CheckCircle } from "lucide-react"

export function ServicesSection() {
    const services = [
        {
            icon: FileText,
            title: "Service Request Management",
            description: "We handle all coordination with authorized service centers for your CCTV cameras, NVR, DVR, and other security equipment.",
            features: ["Walk-in service requests", "Digital documentation", "Warranty verification"],
        },
        {
            icon: Store,
            title: "Walk-in Service Center",
            description: "Our physical center is ready for you to drop off equipment. Our team will perform an initial assessment and manage the process.",
            features: ["Convenient location", "On-the-spot assessment", "Professional handling"],
        },
        {
            icon: MessageSquare,
            title: "WhatsApp Status Updates",
            description: "Stay informed with real-time WhatsApp notifications at every stage, from drop-off to collection-ready alerts.",
            features: ["Real-time notifications", "Status change alerts", "Cost estimates"],
        },
        {
            icon: Clock,
            title: "RMA Code Tracking",
            description: "Use your unique RMA code to track your device's service progress 24/7 through our online portal.",
            features: ["Unique tracking codes", "Live status updates", "Complete service timeline"],
        },
        {
            icon: Shield,
            title: "Authorized Service Centers",
            description: "We work exclusively with authorized centers for top brands to ensure genuine parts, quality service, and warranty preservation.",
            features: ["Official brand partners", "Genuine spare parts", "Quality assurance"],
        },
        {
            icon: Headphones,
            title: "Dedicated Customer Support",
            description: "Our support team is here to assist you with tracking, updates, and any service-related queries you may have.",
            features: ["Friendly support team", "Quick query resolution", "Service guidance"],
        },
    ]

    return (
        <section id="services" className="py-24 bg-gray-50">
            <div className="container mx-auto px-4">
                <div className="text-center mb-16">
                    <h2 className="text-3xl lg:text-4xl font-bold text-gray-900 mb-4">Our Service Management Solutions</h2>
                    <p className="text-lg text-gray-600 max-w-3xl mx-auto">
                        We streamline the entire service process, keeping you informed with real-time WhatsApp updates from start to finish.
                    </p>
                </div>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
                    {services.map((service, index) => (
                        <Card key={index} className="bg-white hover:shadow-xl hover:-translate-y-1 transition-all duration-300 border-gray-200/80 rounded-xl">
                            <CardHeader>
                                <div className="w-14 h-14 bg-red-100 rounded-xl flex items-center justify-center mb-4">
                                    <service.icon className="h-7 w-7 text-red-600" />
                                </div>
                                <CardTitle className="text-xl text-gray-900 font-bold">{service.title}</CardTitle>
                            </CardHeader>
                            <CardContent>
                                <p className="text-gray-600 mb-5 text-[15px]">{service.description}</p>
                                <ul className="space-y-2">
                                    {service.features.map((feature, featureIndex) => (
                                        <li key={featureIndex} className="flex items-center text-sm text-gray-700">
                                            <CheckCircle className="w-4 h-4 text-green-500 mr-2.5 flex-shrink-0" />
                                            {feature}
                                        </li>
                                    ))}
                                </ul>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            </div>
        </section>
    )
}