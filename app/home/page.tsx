import { Header } from "@/components/homepage/header"
import { HeroSection } from "@/components/homepage/hero-section"
import { ServicesSection } from "@/components/homepage/service-section"
import { BrandsSection } from "@/components/homepage/brands-section"
import { AboutSection } from "@/components/homepage/about-section"
import { ContactSection } from "@/components/homepage/contact-section"
import { Footer } from "@/components/homepage/footer"

export default function Homepage() {
    return (
        <div className="min-h-screen bg-white">
            <Header />
            <HeroSection />
            <ServicesSection />
            <BrandsSection />
            <AboutSection />
            <ContactSection />
            <Footer />
        </div>
    )
}

