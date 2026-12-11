import { Header } from "@/components/homepage/header"
import { Footer } from "@/components/homepage/footer"
import type { Metadata } from "next"
import { isSingleFirm } from "@/lib/edition"
import { SingleFirmTerms } from "@/components/branding/single-firm-legal"

export const metadata: Metadata = {
    title: "Terms of Service | SmartCare",
    description: "Terms of Service for SmartCare Service Management and WhatsApp Notification System.",
}

const lastUpdated = "September 9, 2026"

export default function TermsOfServicePage() {
    // Single-firm: the firm is the operator (components/branding/single-firm-legal.tsx).
    if (isSingleFirm()) return <SingleFirmTerms />
    return (
        <main className="min-h-screen bg-white">
            <Header />

            <div className="container mx-auto px-4 py-16 max-w-4xl">
                <h1 className="text-4xl font-bold text-gray-900 mb-2">Terms of Service</h1>
                <p className="text-sm text-gray-500 mb-10">Last updated: {lastUpdated}</p>

                <div className="prose prose-gray max-w-none space-y-8 text-gray-700 leading-relaxed">
                    <section>
                        <p>
                            These Terms of Service ("Terms") govern your access to and use of the SmartCare website,
                            dashboard, and WhatsApp messaging service (collectively, the "Service"), operated by
                            SmartCare ("SmartCare", "we", "us", or "our"). By accessing or using the Service, you
                            agree to be bound by these Terms. If you do not agree, please do not use the Service.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">1. Description of Service</h2>
                        <p>
                            SmartCare is a service management platform that helps authorized service centers,
                            engineers, and firms register, track, and manage the repair and servicing of security
                            equipment (CCTV cameras, DVRs, NVRs, and related devices) on behalf of customers. This
                            includes service request tracking, status notifications, on-site visit management,
                            billing, and stock/transport management.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">2. Accounts</h2>
                        <p>
                            Certain features of the Service (such as the dashboard for firm admins, engineers, and
                            employees) require an account. You are responsible for maintaining the confidentiality
                            of your login credentials and for all activity that occurs under your account. You agree
                            to provide accurate and current information when registering.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">3. WhatsApp Messaging Consent</h2>
                        <p>
                            By submitting a service request or providing your mobile number to us, you consent to
                            receive messages from SmartCare over WhatsApp Business Messaging, including one-time
                            passwords (OTPs) for verification, service request confirmations, status updates,
                            engineer assignment alerts, and other communications relevant to your service request or
                            account. These messages are sent through an authorized WhatsApp Business Solution
                            Provider on our behalf. You may opt out of non-essential notifications at any time by
                            contacting us using the details in Section 9.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">4. Service Requests and Equipment</h2>
                        <p>
                            When you submit a service request, you authorize us and our affiliated service centers
                            and engineers to inspect, repair, or replace the relevant equipment as agreed. Estimated
                            timelines, pricing, and warranty terms communicated for a specific service request are
                            governed by the terms provided at the time of that request, in addition to these Terms.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">5. Payments</h2>
                        <p>
                            Charges for service, parts, or replacement equipment will be communicated to you prior
                            to or at the time of service, and reflected in invoices issued through the platform.
                            Payment terms may vary by service center or firm.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">6. Acceptable Use</h2>
                        <p>You agree not to:</p>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>Use the Service for any unlawful purpose or in violation of any applicable law.</li>
                            <li>Provide false or misleading information when submitting a service request or registering an account.</li>
                            <li>Attempt to gain unauthorized access to the Service, other accounts, or our systems.</li>
                            <li>Interfere with or disrupt the integrity or performance of the Service.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">7. Disclaimers and Limitation of Liability</h2>
                        <p>
                            The Service is provided on an "as is" and "as available" basis. While we strive for
                            accurate and timely service tracking and notifications, we do not guarantee that the
                            Service will be uninterrupted, error-free, or that WhatsApp/SMS notifications will always
                            be delivered without delay. To the maximum extent permitted by law, SmartCare shall not
                            be liable for any indirect, incidental, or consequential damages arising from your use
                            of the Service.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">8. Changes to These Terms</h2>
                        <p>
                            We may update these Terms from time to time. Any changes will be posted on this page
                            with a revised "Last updated" date. Continued use of the Service after changes are
                            posted constitutes acceptance of the updated Terms.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">9. Contact Us</h2>
                        <p>If you have any questions about these Terms, please contact us:</p>
                        <ul className="list-none pl-0 space-y-1">
                            <li><strong>SmartCare</strong></li>
                            <li>Phase 2, Shahi Building, Cinema Road, Golghar, Gorakhpur - 273001, UP, India</li>
                            <li>Email: <a href="mailto:smartcare471@gmail.com" className="text-red-600 hover:underline">smartcare471@gmail.com</a></li>
                            <li>Phone / WhatsApp: <a href="tel:+919598640640" className="text-red-600 hover:underline">+91-9598640640</a></li>
                        </ul>
                    </section>

                    <section>
                        <p className="text-sm text-gray-500">
                            See also our <a href="/privacy-policy" className="text-red-600 hover:underline">Privacy Policy</a> and <a href="/data-deletion" className="text-red-600 hover:underline">Data Deletion Instructions</a>.
                        </p>
                    </section>
                </div>
            </div>

            <Footer />
        </main>
    )
}
