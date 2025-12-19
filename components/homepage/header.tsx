import { Button } from "@/components/ui/button"
import { Phone, Mail, Clock } from "lucide-react"
import Link from "next/link"
import Image from "next/image"

export function Header() {
    return (
        <header className="bg-gray-900/95 sticky top-0 z-50 backdrop-blur-sm border-b border-gray-800">
            <div className="container mx-auto px-4">
                {/* Top Bar */}
                <div className="flex flex-col md:flex-row justify-between items-center py-2 text-sm border-b border-gray-800">
                    <div className="flex items-center space-x-6 text-gray-400">
                        <a href="tel:+919598412412" className="flex items-center space-x-2 hover:text-red-500 transition-colors">
                            <Phone className="h-4 w-4" />
                            <span>+91-9598412412</span>
                        </a>
                        <a href="mailto:smartcare471@gmail.com" className="flex items-center space-x-2 hover:text-red-500 transition-colors">
                            <Mail className="h-4 w-4" />
                            <span>smartcare471@gmail.com</span>
                        </a>
                        <div className="hidden md:flex items-center space-x-2">
                            <Clock className="h-4 w-4" />
                            <span>Mon-Sat: 10AM-7PM</span>
                        </div>
                    </div>
                    <div className="text-red-500 font-semibold mt-2 md:mt-0">WhatsApp Support: +91-9598412412</div>
                </div>

                {/* Main Header */}
                <div className="flex justify-between items-center py-4">
                    <Link href="/" className="flex items-center space-x-3">
                        {/* UPDATED LOGO CONTAINER: Wider width (w-48) and Left Alignment */}
                        <div className="relative h-12 w-48"> 
                            <Image 
                                src="/logo.png" 
                                alt="SmartCare Logo" 
                                fill
                                className="object-contain object-left"
                                priority
                            />
                        </div>
                        {/* Optional: You can remove this text if your logo already contains the name "SmartCare" */}
                        <div>
                            {/* <h1 className="text-2xl font-bold text-white">SmartCare</h1>
                            <p className="text-sm text-gray-400 hidden sm:block">Service Management & WhatsApp Tracking</p> */}
                        </div>
                    </Link>

                    <nav className="hidden lg:flex items-center space-x-6">
                        <Link href="/#home" className="text-gray-300 font-medium hover:text-red-500 transition-colors">
                            Home
                        </Link>
                        <Link href="/#services" className="text-gray-300 font-medium hover:text-red-500 transition-colors">
                            Services
                        </Link>
                        <Link href="/#pricing" className="text-gray-300 font-medium hover:text-red-500 transition-colors">
                            Pricing
                        </Link>
                        <Link href="/#about" className="text-gray-300 font-medium hover:text-red-500 transition-colors">
                            About
                        </Link>
                        <Link href="/#contact" className="text-gray-300 font-medium hover:text-red-500 transition-colors">
                            Contact
                        </Link>
                    </nav>

                    <div className="hidden md:flex items-center space-x-3">
                         <Link href="/">
                            <Button variant="ghost" className="text-gray-300 hover:text-white hover:bg-gray-800">
                                Login
                            </Button>
                        </Link>
                        <Link href="/register">
                            <Button className="bg-gray-800 hover:bg-gray-700 text-white border border-gray-700">
                                Register Firm
                            </Button>
                        </Link>
                        <Link href="/track">
                            <Button className="bg-red-600 hover:bg-red-700 text-white">
                                Track Service
                            </Button>
                        </Link>
                    </div>

                    <div className="md:hidden">
                        <Button variant="outline" className="border-gray-700 bg-gray-800 text-red-500">Menu</Button>
                    </div>
                </div>
            </div>
        </header>
    )
}