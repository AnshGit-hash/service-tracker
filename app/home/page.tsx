import { redirect } from "next/navigation"
import { isSingleFirm } from "@/lib/edition"
import { Header } from "@/components/homepage/header"
import { HeroSection } from "@/components/homepage/hero-section"
import { ServicesSection } from "@/components/homepage/service-section" // Fixed import name
import { PricingSection } from "@/components/homepage/pricing-section"
import { AboutSection } from "@/components/homepage/about-section"
import { BrandsSection } from "@/components/homepage/brands-section"
import { ContactSection } from "@/components/homepage/contact-section"
import { Footer } from "@/components/homepage/footer"

export default function LandingPage() {
  // A single-firm install has no marketing site or pricing: send visitors to the sign-in page (docs/ARCHITECTURE.md P2.9.2).
  if (isSingleFirm()) redirect("/")
  return (
    <main className="min-h-screen bg-white">
      <Header />
      <HeroSection />
      <BrandsSection />
      <ServicesSection />
      <PricingSection />
      <AboutSection />
      <ContactSection />
      <Footer />
    </main>
  )
}