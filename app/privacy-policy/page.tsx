import { Header } from "@/components/homepage/header"
import { Footer } from "@/components/homepage/footer"
import type { Metadata } from "next"
import { isSingleFirm } from "@/lib/edition"
import { SingleFirmPrivacy } from "@/components/branding/single-firm-legal"

export const metadata: Metadata = {
    title: "Privacy Policy | SmartCare",
    description: "Privacy Policy for SmartCare Service Management and WhatsApp Notification System.",
}

const lastUpdated = "September 9, 2026"

export default function PrivacyPolicyPage() {
    // Single-firm: the firm is the operator (components/branding/single-firm-legal.tsx).
    if (isSingleFirm()) return <SingleFirmPrivacy />
    return (
        <main className="min-h-screen bg-white">
            <Header />

            <div className="container mx-auto px-4 py-16 max-w-4xl">
                <h1 className="text-4xl font-bold text-gray-900 mb-2">Privacy Policy</h1>
                <p className="text-sm text-gray-500 mb-10">Last updated: {lastUpdated}</p>

                <div className="prose prose-gray max-w-none space-y-8 text-gray-700 leading-relaxed">
                    <section>
                        <p>
                            SmartCare ("SmartCare", "we", "us", or "our") provides a service management platform that
                            helps authorized service centers, engineers, and firms track and manage the repair and
                            servicing of security equipment (CCTV cameras, DVRs, NVRs, and related devices) on behalf
                            of customers. This Privacy Policy explains what information we collect, how we use it,
                            and the choices you have, including in connection with our use of WhatsApp Business
                            Messaging to send you service updates and one-time passwords (OTPs).
                        </p>
                        <p>
                            By using our website, dashboard, or WhatsApp messaging service, you agree to the
                            collection and use of information in accordance with this policy.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">1. Information We Collect</h2>
                        <p>We collect the following categories of information:</p>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>
                                <strong>Contact information:</strong> name, phone number, email address, and postal
                                address, provided when you register a firm, submit a service request, or contact us.
                            </li>
                            <li>
                                <strong>Service request details:</strong> product/brand, model, serial number of the
                                equipment, fault description, service center and engineer assigned, and status
                                history of the request.
                            </li>
                            <li>
                                <strong>Payment and billing information:</strong> invoice and payment records related
                                to service, replacement, and stock transactions (we do not store full card or bank
                                credentials).
                            </li>
                            <li>
                                <strong>Communications:</strong> messages you send us through our contact form,
                                WhatsApp, phone, or email, and copies of automated WhatsApp notifications and OTPs
                                sent to you.
                            </li>
                            <li>
                                <strong>Account information:</strong> login credentials and role (e.g. customer,
                                engineer, firm admin) for users of our dashboard.
                            </li>
                            <li>
                                <strong>Technical information:</strong> basic device and browser information and
                                usage data collected automatically when you use our website (e.g. via cookies or
                                similar technologies) for security and functionality purposes.
                            </li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">2. WhatsApp Messaging</h2>
                        <p>
                            We use WhatsApp Business Messaging, through an authorized WhatsApp Business Solution
                            Provider, to send you:
                        </p>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>One-time passwords (OTPs) for identity verification and secure sign-in.</li>
                            <li>Service request confirmations, status updates, and engineer assignment alerts.</li>
                            <li>Notifications related to on-site visits, escalations, and service completion.</li>
                        </ul>
                        <p>
                            To deliver these messages, we share your WhatsApp/mobile number and the relevant message
                            content (such as your name, ticket ID, and status) with our messaging service provider,
                            who transmits it via the WhatsApp Business Platform (operated by Meta). We only send
                            WhatsApp messages that are relevant to a service you requested or an account you hold
                            with us — we do not send unsolicited marketing messages over WhatsApp without your
                            consent. Message content and delivery are also subject to WhatsApp's own terms and
                            <a href="https://www.whatsapp.com/legal/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-red-600 hover:underline"> privacy policy</a>.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">3. How We Use Your Information</h2>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>To create and manage service requests, and to track equipment through repair, replacement, or transport.</li>
                            <li>To verify your identity via OTP and to authenticate account access.</li>
                            <li>To notify you about the status of your service request by WhatsApp, SMS, email, or phone call.</li>
                            <li>To generate invoices, challans, and other service-related documents.</li>
                            <li>To respond to inquiries submitted through our contact form.</li>
                            <li>To maintain the security, integrity, and proper functioning of our platform.</li>
                            <li>To comply with legal obligations and enforce our terms of service.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">4. How We Share Your Information</h2>
                        <p>We do not sell your personal information. We may share it only with:</p>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>Authorized service centers, engineers, and firm staff involved in fulfilling your service request.</li>
                            <li>Our WhatsApp Business Solution Provider, solely to deliver OTPs and service notifications.</li>
                            <li>Service providers who support our operations (e.g. hosting, file storage, and payment processing), under confidentiality obligations.</li>
                            <li>Law enforcement or regulatory authorities where required by law.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">5. Data Retention</h2>
                        <p>
                            We retain personal and service request information for as long as necessary to provide
                            our services, maintain service history, meet legal and accounting obligations, and
                            resolve disputes. You may request deletion of your account information as described in
                            Section 7 below, subject to any legal or record-keeping requirements.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">6. Data Security</h2>
                        <p>
                            We implement reasonable technical and organizational measures, including access controls
                            and encrypted transmission, to protect your information from unauthorized access,
                            alteration, disclosure, or destruction. However, no method of transmission or storage is
                            completely secure, and we cannot guarantee absolute security.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">7. Your Rights and Choices</h2>
                        <p>
                            You may request access to, correction of, or deletion of your personal information, or
                            opt out of non-essential WhatsApp notifications, by contacting us using the details
                            below. Note that OTPs and essential service-status messages tied to an active request
                            may still be sent for security and service-fulfillment purposes.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">8. Children's Privacy</h2>
                        <p>
                            Our services are intended for use by businesses and individuals aged 18 and older. We do
                            not knowingly collect personal information from children.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">9. Changes to This Policy</h2>
                        <p>
                            We may update this Privacy Policy from time to time. Any changes will be posted on this
                            page with a revised "Last updated" date. We encourage you to review this page
                            periodically.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">10. Contact Us</h2>
                        <p>If you have any questions about this Privacy Policy or your personal information, please contact us:</p>
                        <ul className="list-none pl-0 space-y-1">
                            <li><strong>SmartCare</strong></li>
                            <li>Phase 2, Shahi Building, Cinema Road, Golghar, Gorakhpur - 273001, UP, India</li>
                            <li>Email: <a href="mailto:smartcare471@gmail.com" className="text-red-600 hover:underline">smartcare471@gmail.com</a></li>
                            <li>Phone / WhatsApp: <a href="tel:+919598640640" className="text-red-600 hover:underline">+91-9598640640</a></li>
                        </ul>
                    </section>
                </div>
            </div>

            <Footer />
        </main>
    )
}
