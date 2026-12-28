import { Button } from "@/components/ui/button"
import { WarrantyLink } from "@/components/homepage/warranty-link"
import { Card, CardContent } from "@/components/ui/card"
import { Shield, MessageSquare, Clock, Store } from "lucide-react"

export function HeroSection() {
    return (
        <section id="home" className="bg-gradient-to-br from-red-50/50 via-white to-white py-24 sm:py-32">
            <div className="container mx-auto px-4">
                <div className="grid lg:grid-cols-2 gap-16 items-center">
                    <div className="text-center lg:text-left">
                        <h1 className="text-4xl lg:text-5xl font-extrabold text-gray-900 mb-6 tracking-tight">
                            Professional <span className="text-red-600">Service Management</span> for Your Security Equipment
                        </h1>
                        <p className="text-lg text-gray-600 mb-10 leading-relaxed">
                            We bridge the gap between you and authorized service centers, ensuring a transparent and seamless repair process with real-time WhatsApp updates.
                        </p>

                        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-4 justify-center lg:justify-start mb-12">
                            <a href="#contact">
                                <Button size="lg" className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white px-8 py-3 text-base font-semibold shadow-md hover:shadow-lg transition-all">
                                    Request a Service
                                </Button>
                            </a>
                            <a href="/track">
                                <Button
                                    size="lg"
                                    variant="outline"
                                    className="w-full sm:w-auto border-gray-300 text-gray-700 hover:bg-gray-100 hover:border-gray-400 px-8 py-3 text-base font-semibold bg-white transition-all"
                                >
                                    Track with RMA Code
                                </Button>
                            </a>
                            <WarrantyLink className="self-center whitespace-nowrap text-base font-semibold text-red-600 hover:text-red-700 underline-offset-4 hover:underline">Check your warranty</WarrantyLink>
                        </div>

                        <div className="grid grid-cols-2 gap-6 text-left">
                            <div className="flex items-center space-x-3">
                                <Shield className="h-6 w-6 text-red-500 flex-shrink-0" />
                                <div>
                                    <h3 className="font-semibold text-gray-800">Authorized Centers</h3>
                                    <p className="text-sm text-gray-500">Quality repairs guaranteed</p>
                                </div>
                            </div>
                            <div className="flex items-center space-x-3">
                                <MessageSquare className="h-6 w-6 text-red-500 flex-shrink-0" />
                                <div>
                                    <h3 className="font-semibold text-gray-800">WhatsApp Updates</h3>
                                    <p className="text-sm text-gray-500">Real-time notifications</p>
                                </div>
                            </div>
                            <div className="flex items-center space-x-3">
                                <Clock className="h-6 w-6 text-red-500 flex-shrink-0" />
                                <div>
                                    <h3 className="font-semibold text-gray-800">Live Status Tracking</h3>
                                    <p className="text-sm text-gray-500">Monitor your service 24/7</p>
                                </div>
                            </div>
                            <div className="flex items-center space-x-3">
                                <Store className="h-6 w-6 text-red-500 flex-shrink-0" />
                                <div>
                                    <h3 className="font-semibold text-gray-800">Walk-in Service</h3>
                                    <p className="text-sm text-gray-500">Convenient drop-off center</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="lg:pl-8">
                        <Card className="bg-white shadow-2xl rounded-2xl border-gray-200/80">
                            <CardContent className="p-8">
                                <h3 className="text-2xl font-bold text-gray-900 mb-6 text-center">Our 5-Step Service Process</h3>
                                <div className="space-y-5">
                                    {[
                                        { title: "Visit Our Center", desc: "Bring your device to our service center" },
                                        { title: "Get RMA Code", desc: "Receive a unique tracking code for your service" },
                                        { title: "Expert Processing", desc: "We send your device to an authorized service center" },
                                        { title: "WhatsApp Notifications", desc: "Get real-time updates on repair progress" },
                                        { title: "Collection Ready", desc: "Collect your repaired device from our center" }
                                    ].map((step, index) => (
                                        <div key={index} className="flex items-center space-x-4">
                                            <div className="w-10 h-10 bg-red-100 border-2 border-red-200 rounded-full flex items-center justify-center text-red-600 font-bold">
                                                {index + 1}
                                            </div>
                                            <div>
                                                <h4 className="font-semibold text-gray-800">{step.title}</h4>
                                                <p className="text-sm text-gray-500">{step.desc}</p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </CardContent>
                        </Card>
                    </div>
                </div>
            </div>
        </section>
    )
}