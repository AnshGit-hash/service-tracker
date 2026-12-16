import type React from "react"
import Link from "next/link"
import { BrandLink } from "@/components/branding/legal-brand"
import { PoweredBy } from "@/components/branding/brand-provider"

export const SUPPORT_EMAIL = "support@smarttcare.com"

const NAV = [
    { href: "/privacy", label: "Privacy Policy" },
    { href: "/terms", label: "Terms of Use" },
    { href: "/support", label: "Support" },
    { href: "/delete-account", label: "Delete your account" },
]

export function LegalPage({ title, updated, children }: { title: string; updated?: string; children: React.ReactNode }) {
    return (
        <div className="min-h-screen bg-gray-900 text-gray-300">
            <header className="border-b border-gray-800 bg-gray-800">
                <div className="mx-auto max-w-3xl px-4 py-4 flex items-center justify-between">
                    <BrandLink />
                    <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        {NAV.map((n) => (
                            <Link key={n.href} href={n.href} className="text-gray-400 hover:text-white">{n.label}</Link>
                        ))}
                    </nav>
                </div>
            </header>
            <main className="mx-auto max-w-3xl px-4 py-10">
                <h1 className="text-3xl font-bold text-white">{title}</h1>
                {updated && <p className="mt-1 text-sm text-gray-500">Last updated: {updated}</p>}
                <div className="mt-8 space-y-6 text-[15px] leading-relaxed">{children}</div>
            </main>
            <footer className="mx-auto max-w-3xl px-4 pb-10"><PoweredBy className="text-xs text-gray-500" /></footer>
        </div>
    )
}

export function Section({ heading, children }: { heading: string; children: React.ReactNode }) {
    return (
        <section className="space-y-2">
            <h2 className="text-lg font-semibold text-white">{heading}</h2>
            {children}
        </section>
    )
}

export function List({ items }: { items: React.ReactNode[] }) {
    return (
        <ul className="list-disc space-y-1 pl-5">
            {items.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
    )
}
