import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Camera, Server, Router, HardDrive } from "lucide-react"

export function BrandsSection() {
    const brands = [
        {
            name: "CP Plus",
            description: "Leading Indian brand for CCTV cameras and surveillance systems.",
            specialties: ["CCTV Cameras", "NVR/DVR Systems", "Access Control"],
            logo: "https://placehold.co/150x60/fef2f2/ef4444?text=CP+Plus&font=sans",
        },
        {
            name: "Hikvision",
            description: "World's leading provider of innovative video surveillance products.",
            specialties: ["IP Cameras", "NVR Systems", "Video Analytics"],
            logo: "https://placehold.co/150x60/fef2f2/ef4444?text=Hikvision&font=sans",
        },
        {
            name: "Dahua Technology",
            description: "Global leader in video-centric smart IoT solutions and services.",
            specialties: ["IP Cameras", "Video Recorders", "Video Intercom"],
            logo: "https://placehold.co/150x60/fef2f2/ef4444?text=Dahua&font=sans",
        },
        {
            name: "Prama",
            description: "A trusted brand for comprehensive security and surveillance solutions.",
            specialties: ["CCTV Systems", "Security Solutions", "Access Control"],
            logo: "https://placehold.co/150x60/fef2f2/ef4444?text=Prama&font=sans",
        },
        {
            name: "Zoel India",
            description: "An innovative provider of modern security and automation solutions.",
            specialties: ["Security Cameras", "Recording Systems", "Smart Security"],
            logo: "https://placehold.co/150x60/fef2f2/ef4444?text=Zoel+India&font=sans",
        },
    ]

    const equipmentTypes = [
        { icon: Camera, name: "CCTV Cameras", items: ["Dome", "Bullet", "PTZ", "IP & Analog"] },
        { icon: Server, name: "Recording Systems", items: ["NVR", "DVR", "Hybrid", "Cloud"] },
        { icon: Router, name: "Network Equipment", items: ["POE Switches", "Routers", "Cables"] },
        { icon: HardDrive, name: "Accessories", items: ["Power Supplies", "Hard Drives", "Monitors"] },
    ]

    return (
        <section id="brands" className="py-24 bg-white">
            <div className="container mx-auto px-4">
                <div className="text-center mb-16">
                    <h2 className="text-3xl lg:text-4xl font-bold text-gray-900 mb-4">Authorized Service Partner Brands</h2>
                    <p className="text-lg text-gray-600 max-w-3xl mx-auto">
                        We coordinate with authorized service centers of leading security brands to ensure quality repairs and warranty preservation.
                    </p>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-8 mb-20">
                    {brands.map((brand) => (
                        <div key={brand.name} className="flex justify-center items-center p-4 bg-gray-50 rounded-xl border border-gray-200/80">
                            <img
                                src={brand.logo}
                                alt={`${brand.name} logo`}
                                className="max-h-10 object-contain"
                            />
                        </div>
                    ))}
                </div>

                <div className="bg-gray-50 rounded-2xl p-8 lg:p-12">
                    <div className="text-center mb-12">
                        <h3 className="text-2xl font-bold text-gray-900 mb-4">Equipment Types We Handle</h3>
                        <p className="text-gray-600 max-w-2xl mx-auto">
                            Our partners are equipped to service a wide range of security and surveillance equipment.
                        </p>
                    </div>

                    <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
                        {equipmentTypes.map((equip) => (
                            <div key={equip.name} className="bg-white p-6 rounded-xl border border-gray-200/80">
                                <div className="flex items-center space-x-4 mb-4">
                                    <div className="w-12 h-12 bg-red-100 rounded-lg flex items-center justify-center">
                                        <equip.icon className="h-6 w-6 text-red-600" />
                                    </div>
                                    <h4 className="font-bold text-gray-800 text-lg">{equip.name}</h4>
                                </div>
                                <ul className="space-y-1.5">
                                    {equip.items.map(item => (
                                        <li key={item} className="text-sm text-gray-600 pl-2">{`• ${item}`}</li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    )
}