import { Button } from "@/components/ui/button"
import { Phone, Mail, Clock } from "lucide-react"

export function Header() {
    return (
        <header className="bg-white/80 sticky top-0 z-50 backdrop-blur-sm border-b border-gray-200">
            <div className="container mx-auto px-4">
                {/* Top Bar - Enhanced for clarity and modern feel */}
                <div className="flex flex-col md:flex-row justify-between items-center py-2 text-sm border-b border-gray-100">
                    <div className="flex items-center space-x-6 text-gray-600">
                        <a href="tel:+919598412412" className="flex items-center space-x-2 hover:text-red-600 transition-colors">
                            <Phone className="h-4 w-4" />
                            <span>+91-9598412412</span>
                        </a>
                        <a href="mailto:smartcare471@gmail.com" className="flex items-center space-x-2 hover:text-red-600 transition-colors">
                            <Mail className="h-4 w-4" />
                            <span>smartcare471@gmail.com</span>
                        </a>
                        <div className="hidden md:flex items-center space-x-2">
                            <Clock className="h-4 w-4" />
                            <span>Mon-Sat: 10AM-7PM</span>
                        </div>
                    </div>
                    <div className="text-red-600 font-semibold mt-2 md:mt-0">WhatsApp Support: +91-9598412412</div>
                </div>

                {/* Main Header - Refined branding and navigation */}
                <div className="flex justify-between items-center py-4">
                    <a href="/" className="flex items-center space-x-3">
                        <div className="bg-red-600 text-white p-2 rounded-lg">
                            <div className="w-8 h-8 flex items-center justify-center font-bold text-lg">SC</div>
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold text-gray-900">SmartCare</h1>
                            <p className="text-sm text-gray-500 hidden sm:block">Service Management & WhatsApp Tracking</p>
                        </div>
                    </a>

                    <nav className="hidden md:flex items-center space-x-6">
                        <a href="#home" className="text-gray-600 font-medium hover:text-red-600 transition-colors">
                            Home
                        </a>
                        <a href="#services" className="text-gray-600 font-medium hover:text-red-600 transition-colors">
                            Services
                        </a>
                        <a href="#about" className="text-gray-600 font-medium hover:text-red-600 transition-colors">
                            About
                        </a>
                        <a href="#contact" className="text-gray-600 font-medium hover:text-red-600 transition-colors">
                            Contact
                        </a>
                        <a href="/track">
                            <Button variant="outline" className="hover:border-red-600 hover:bg-red-600 hover:text-white">
                                Track Service
                            </Button>
                        </a>
                    </nav>
                    <div className="md:hidden">
                        <Button variant="outline" className="border-red-600 text-red-600">Menu</Button>
                    </div>
                </div>
            </div>
        </header>
    )
}