// app/connect/page.tsx: public, static landing page behind the mobile-connect QR (PLAN T-225, PRD US-020).
// No login, no data fetch, no cookies, no tracking. Works in both editions. The query (?s=<server>&c=<code>) is
// read by the store app from the scanned text; this page ignores it and never echoes it.
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Connect the SmartCare app",
  description: "Open the SmartCare app and scan this code to connect to your company's server.",
  robots: { index: false, follow: false },
};

// Placeholders until the store listings exist (Founder to supply the real URLs).
const STORE_LINKS = [
  { label: "Get it on Google Play", href: "#google-play-placeholder" },
  { label: "Download on the App Store", href: "#app-store-placeholder" },
];

export default function ConnectPage() {
  return (
    <main className="min-h-screen bg-gray-900 text-gray-100 flex items-center justify-center p-6">
      <section className="w-full max-w-md rounded-lg border border-gray-700 bg-gray-800 p-6 text-center" aria-labelledby="connect-title">
        <h1 id="connect-title" className="text-2xl font-semibold text-white">Open the SmartCare app and scan this code</h1>
        <p className="mt-3 text-sm text-gray-300">
          This page is only a pointer. Open the SmartCare app on your phone, choose to connect to your company, and scan the QR code
          again from inside the app. Your phone camera cannot connect the app by itself.
        </p>
        <p className="mt-4 text-sm text-gray-300">Do not have the app yet? Install it first, then scan the code again.</p>
        <ul className="mt-4 flex flex-col gap-3">
          {STORE_LINKS.map((l) => (
            <li key={l.label}>
              <a
                href={l.href}
                className="block rounded-md border border-gray-600 px-4 py-3 text-sm font-medium text-white hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
