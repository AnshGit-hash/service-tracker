import type React from "react"
import type { Metadata } from "next"
import { Inter } from "next/font/google"
import "./globals.css"
import { AuthProvider } from "@/components/auth-provider"
import { BrandFooter, BrandHeader, BrandTitle } from "@/components/branding/brand-provider"
import { Toaster } from "@/components/ui/toaster"

const inter = Inter({ subsets: ["latin"] })

export const metadata: Metadata = {
  title: "SmartCare Service Tracker",
  description: "Professional service status tracking and management system",
  generator: "smarttcare.com",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <AuthProvider>
          {/* Single-firm only: the firm's name and logo in a header strip, "Powered by" in the footer, and the firm's name in the tab title. Each renders nothing in SaaS. */}
          <BrandTitle />
          <BrandHeader />
          {children}
          <BrandFooter />
          <Toaster />
        </AuthProvider>
      </body>
    </html>
  )
}
