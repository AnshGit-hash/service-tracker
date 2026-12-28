import { Button } from "@/components/ui/button"
import { Phone, Mail, Clock, PlayCircle } from "lucide-react"
import { isSingleFirm } from "@/lib/edition"
import Link from "next/link"
import { WarrantyLink } from "@/components/homepage/warranty-link"
import Image from "next/image"

export function Header() {
    // The tutorial is a SaaS page (app/tutorial/route.ts); a single-firm install answers 404 there, so it gets no button.
    const showTutorial = !isSingleFirm()
    return (
        <header className="bg-gray-900/95 sticky top-0 z-50 backdrop-blur-sm border-b border-gray-800">
            <div className="container mx-auto px-4">
                {/* Top Bar */}
                <div className="flex flex-col md:flex-row justify-between items-center py-2 text-sm border-b border-gray-800">
                    <div className="flex items-center space-x-6 text-gray-400">
                        <a href="tel:+919598640640" className="flex items-center space-x-2 hover:text-red-500 transition-colors">
                            <Phone className="h-4 w-4" />
                            <span>+91-9598640640</span>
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
                    <div className="text-red-500 font-semibold mt-2 md:mt-0">WhatsApp Support: +91-9598640640</div>
                </div>

                {/* Main Header */}
                <div className="flex justify-between items-center py-4">
                    <Link href="/" className="flex items-center space-x-3">
                        {/* Logo box, left aligned. Narrower on phones and between lg and xl, where four buttons sit beside the menu; the logo itself (110 px wide at this height) fits either way. */}
                        <div className="relative h-12 w-32 md:w-48 lg:w-32 xl:w-48">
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

                    <nav className="hidden lg:flex items-center space-x-4 xl:space-x-6">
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
                        <WarrantyLink className="hidden xl:inline text-gray-300 font-medium hover:text-red-500 transition-colors">Warranty</WarrantyLink>
                    </nav>

                    <div className="hidden md:flex items-center space-x-3 lg:space-x-2 xl:space-x-3">
                        {/* A plain link: /tutorial is served as a whole page of its own (app/tutorial/route.ts), not a Next page.
                            Four buttons beside the full menu do not fit between 1024 and 1279 px wide, so the lg classes on the
                            logo box, the menu and this group tighten that range only. */}
                        {showTutorial && (
                            <Button asChild variant="outline" className="border-red-600 bg-transparent text-red-400 hover:bg-red-600 hover:text-white">
                                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /tutorial is a whole page served by a route handler, not a Next page: it needs a full page load */}
                                <a href="/tutorial">
                                    <PlayCircle className="h-4 w-4 mr-2" />
                                    Tutorial
                                </a>
                            </Button>
                        )}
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

                    <div className="md:hidden flex items-center space-x-2">
                        {showTutorial && (
                            <Button asChild variant="outline" className="border-red-600 bg-transparent text-red-400 hover:bg-red-600 hover:text-white px-3 min-[380px]:px-4">
                                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /tutorial is a whole page served by a route handler, not a Next page: it needs a full page load */}
                                <a href="/tutorial" aria-label="Tutorial">
                                    <PlayCircle className="h-4 w-4 min-[380px]:mr-2" />
                                    <span className="hidden min-[380px]:inline">Tutorial</span>
                                </a>
                            </Button>
                        )}
                        <Button variant="outline" className="border-gray-700 bg-gray-800 text-red-500">Menu</Button>
                    </div>
                </div>
            </div>
        </header>
    )
}