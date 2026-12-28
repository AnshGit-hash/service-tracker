import { Button } from "@/components/ui/button"
import { WarrantyLink } from "@/components/homepage/warranty-link"
import { Phone, Mail, MapPin } from "lucide-react"
import Image from "next/image"

export function Footer() {
    return (
        <footer className="bg-gray-900 text-gray-400">
            <div className="container mx-auto px-4 py-16">
                <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-10">
                    {/* Company Info */}
                    <div className="md:col-span-2 lg:col-span-1">
                        <a href="/" className="flex flex-col items-start space-y-3 mb-4">
                            {/* UPDATED LOGO CONTAINER: Larger height and width for footer */}
                            <div className="relative h-16 w-56">
                                <Image 
                                    src="/logo.png" 
                                    alt="SmartCare Logo" 
                                    fill
                                    className="object-contain object-left"
                                />
                            </div>
                            <div>
                                <h3 className="text-xl font-bold text-white">SmartCare</h3>
                                <p className="text-gray-400 text-sm">Service Management</p>
                            </div>
                        </a>
                        <p className="text-sm mb-4">
                            Your trusted partner for managing security equipment repairs with authorized centers and transparent tracking.
                        </p>
                    </div>

                    {/* Quick Links */}
                    <div>
                        <h4 className="text-lg font-semibold mb-4 text-white">Quick Links</h4>
                        <ul className="space-y-2 text-sm">
                            <li><a href="#services" className="hover:text-white transition-colors">Our Services</a></li>
                            <li><a href="#brands" className="hover:text-white transition-colors">Partner Brands</a></li>
                            <li><a href="#about" className="hover:text-white transition-colors">About Us</a></li>
                            <li><a href="#contact" className="hover:text-white transition-colors">Contact</a></li>
                            <li><a href="/track" className="hover:text-white transition-colors">Track Your Service</a></li>
                            <li><WarrantyLink className="hover:text-white transition-colors">Check Your Warranty</WarrantyLink></li>
                        </ul>
                    </div>

                    {/* Partner Brands */}
                    <div>
                        <h4 className="text-lg font-semibold mb-4 text-white">Partner Brands</h4>
                        <ul className="space-y-2 text-sm">
                            <li>CP Plus</li>
                            <li>Hikvision</li>
                            <li>Dahua Technology</li>
                            <li>Prama</li>
                            <li>Zoel India</li>
                        </ul>
                    </div>

                    {/* Contact Info */}
                    <div>
                        <h4 className="text-lg font-semibold mb-4 text-white">Contact Us</h4>
                        <div className="space-y-3 text-sm">
                            <div className="flex items-start">
                                <MapPin className="h-4 w-4 mr-3 mt-1 flex-shrink-0" />
                                <span>Phase 2, Shahi Building, Golghar, Gorakhpur, UP</span>
                            </div>
                            <div className="flex items-center">
                                <Phone className="h-4 w-4 mr-3" />
                                <a href="tel:+919598640640" className="hover:text-white transition-colors">+91-9598640640</a>
                            </div>
                            <div className="flex items-center">
                                <Mail className="h-4 w-4 mr-3" />
                                <a href="mailto:smartcare471@gmail.com" className="hover:text-white transition-colors break-all">smartcare471@gmail.com</a>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="border-t border-gray-800 mt-12 pt-8">
                    <div className="flex flex-col md:flex-row justify-between items-center text-center md:text-left">
                        <div className="text-sm mb-4 md:mb-0">
                            <p>&copy; {new Date().getFullYear()} SmartCare. All rights reserved.</p>
                            <p className="text-gray-500">Service Management for Security Equipment</p>
                        </div>
                        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
                            <a href="/privacy" className="hover:text-white transition-colors">Privacy Policy</a>
                            <a href="/terms" className="hover:text-white transition-colors">Terms of Use</a>
                            <a href="/support" className="hover:text-white transition-colors">Support</a>
                            <a href="/delete-account" className="hover:text-white transition-colors">Delete account</a>
                        </div>
                    </div>
                </div>
            </div>
        </footer>
    )
}