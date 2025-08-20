import { Card, CardContent } from "@/components/ui/card"
import { Users, Clock, Award, MessageSquare, Store, CheckCircle } from "lucide-react"

export function AboutSection() {
    const stats = [
        { icon: Users, label: "Happy Customers", value: "500+" },
        { icon: Clock, label: "Years in Business", value: "2+" },
        { icon: Award, label: "Partner Brands", value: "5" },
    ]

    const features = [
        {
            icon: MessageSquare,
            title: "WhatsApp Integration",
            description: "Real-time status updates and notifications via WhatsApp for seamless communication.",
        },
        {
            icon: Store,
            title: "Physical Service Center",
            description: "A dedicated walk-in service center for convenient device drop-off and collection.",
        },
        {
            icon: Award,
            title: "Authorized Partners",
            description: "We work exclusively with authorized service centers to ensure quality and warranty preservation.",
        },
    ]

    return (
        <section id="about" className="py-24 bg-gray-50">
            <div className="container mx-auto px-4">
                <div className="text-center mb-16">
                    <h2 className="text-3xl lg:text-4xl font-bold text-gray-900 mb-4">Why Choose SmartCare</h2>
                    <p className="text-lg text-gray-600 max-w-3xl mx-auto">
                        We are a professional service management company dedicated to providing a transparent, efficient, and customer-centric repair experience.
                    </p>
                </div>

                <div className="grid lg:grid-cols-5 gap-12 items-center mb-20">
                    <div className="lg:col-span-3">
                        <h3 className="text-2xl font-bold text-gray-900 mb-6">Our Service Management Approach</h3>
                        <div className="space-y-4 text-gray-700 leading-relaxed">
                            <p>
                                <strong className="text-gray-900">SmartCare</strong> operates as your professional service coordinator. We don't repair devices ourselves; instead, we manage the entire service process to ensure a smooth, transparent, and timely experience for you.
                            </p>
                            <p>
                                Our core model revolves around <strong className="text-gray-900">service coordination</strong>. You bring your devices to us, and we handle the logistics with authorized service centers of leading brands, keeping you informed every step of the way.
                            </p>
                            <p>
                                What truly sets us apart is our <strong className="text-gray-900">WhatsApp notification system</strong>, providing real-time updates from device drop-off to collection, ensuring complete transparency and peace of mind.
                            </p>
                        </div>
                    </div>

                    <div className="lg:col-span-2 grid grid-cols-1 gap-6">
                        {stats.map((stat, index) => (
                            <Card key={index} className="text-center bg-white border-gray-200/80 rounded-xl shadow-sm">
                                <CardContent className="p-6 flex items-center space-x-4">
                                    <div className="w-12 h-12 bg-red-100 rounded-lg flex items-center justify-center flex-shrink-0">
                                        <stat.icon className="h-6 w-6 text-red-600" />
                                    </div>
                                    <div className="text-left">
                                        <div className="text-3xl font-bold text-gray-900">{stat.value}</div>
                                        <div className="text-gray-500">{stat.label}</div>
                                    </div>
                                </CardContent>
                            </Card>
                        ))}
                    </div>
                </div>

                <div className="grid md:grid-cols-3 gap-8 mb-20">
                    {features.map((feature, index) => (
                        <div key={index} className="text-center">
                            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
                                <feature.icon className="h-8 w-8 text-red-600" />
                            </div>
                            <h3 className="text-xl font-bold text-gray-900 mb-3">{feature.title}</h3>
                            <p className="text-gray-600">{feature.description}</p>
                        </div>
                    ))}
                </div>

                <div className="bg-white rounded-2xl p-8 lg:p-12 border border-gray-200/80">
                    <div className="grid lg:grid-cols-2 gap-12 items-start">
                        <div>
                            <h3 className="text-2xl font-bold text-gray-900 mb-6">Our Commitment to You</h3>
                            <ul className="space-y-4 text-gray-700">
                                {[
                                    "Transparent service with real-time tracking",
                                    "Coordination only with authorized service centers",
                                    "Proactive WhatsApp notifications at every stage",
                                    "Convenient walk-in service center",
                                    "Same-day replacement service when applicable",
                                ].map(item => (
                                    <li key={item} className="flex items-start">
                                        <CheckCircle className="w-5 h-5 text-green-500 mr-3 mt-0.5 flex-shrink-0" />
                                        <span>{item}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <div>
                            <h3 className="text-2xl font-bold text-gray-900 mb-6">Business Information</h3>
                            <div className="space-y-3 text-gray-700 border border-gray-200 rounded-lg p-6">
                                <div className="flex justify-between items-center">
                                    <span className="font-medium text-gray-500">Business Name:</span>
                                    <span className="font-semibold text-gray-800">SmartCare</span>
                                </div>
                                <hr />
                                <div className="flex justify-between items-center">
                                    <span className="font-medium text-gray-500">Business Type:</span>
                                    <span className="font-semibold text-gray-800">Service Provider</span>
                                </div>
                                <hr />
                                <div className="flex justify-between items-center">
                                    <span className="font-medium text-gray-500">Established:</span>
                                    <span className="font-semibold text-gray-800">2022</span>
                                </div>
                                <hr />
                                <div className="flex justify-between items-center">
                                    <span className="font-medium text-gray-500">Business License:</span>
                                    <span className="font-semibold text-gray-800">UDYAM-UP-32-0095355</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    )
}