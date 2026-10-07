import { Header } from "@/components/homepage/header"
import { Footer } from "@/components/homepage/footer"
import type { Metadata } from "next"

export const metadata: Metadata = {
    title: "Data Deletion Instructions | SmartCare",
    description: "How to request deletion of your personal data from SmartCare.",
}

const lastUpdated = "September 9, 2026"

export default function DataDeletionPage() {
    return (
        <main className="min-h-screen bg-white">
            <Header />

            <div className="container mx-auto px-4 py-16 max-w-4xl">
                <h1 className="text-4xl font-bold text-gray-900 mb-2">Data Deletion Instructions</h1>
                <p className="text-sm text-gray-500 mb-10">Last updated: {lastUpdated}</p>

                <div className="prose prose-gray max-w-none space-y-8 text-gray-700 leading-relaxed">
                    <section>
                        <p>
                            SmartCare respects your right to control your personal data. If you would like us to
                            delete the personal information we hold about you — including account details, contact
                            information, and WhatsApp messaging data collected in connection with your use of the
                            SmartCare Service — you can request deletion at any time using the steps below.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">How to Request Deletion of Your Data</h2>
                        <p>You can request deletion of your data through any of the following methods:</p>
                        <ol className="list-decimal pl-6 space-y-3">
                            <li>
                                <strong>Email:</strong> Send a request to{" "}
                                <a href="mailto:smartcare471@gmail.com?subject=Data%20Deletion%20Request" className="text-red-600 hover:underline">
                                    smartcare471@gmail.com
                                </a>{" "}
                                with the subject line "Data Deletion Request", using the email address or phone
                                number associated with your account.
                            </li>
                            <li>
                                <strong>WhatsApp / Phone:</strong> Message or call us at{" "}
                                <a href="tel:+919598640640" className="text-red-600 hover:underline">+91-9598640640</a>{" "}
                                and state that you would like your data deleted.
                            </li>
                            <li>
                                <strong>In writing:</strong> Send a written request to our office address below.
                            </li>
                        </ol>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">What Happens Next</h2>
                        <ul className="list-disc pl-6 space-y-2">
                            <li>We will verify your identity to confirm the request is coming from the account owner.</li>
                            <li>We will delete or anonymize your personal information — including contact details, account credentials, and WhatsApp messaging records — from our active systems within 30 days of a verified request.</li>
                            <li>Information we are required to retain for legal, accounting, warranty, or dispute-resolution purposes (such as invoices or service records tied to an active or recent service request) may be retained for the period required by law, after which it will be deleted.</li>
                            <li>We will confirm once your deletion request has been completed.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">WhatsApp Data</h2>
                        <p>
                            If you have communicated with SmartCare over WhatsApp, your request will also cover
                            deletion of the messaging data (such as your phone number and message content) held by
                            us and shared with our WhatsApp Business Solution Provider for the purpose of sending you
                            OTPs and service notifications, to the extent permitted by that provider's own retention
                            policies.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-bold text-gray-900 mb-3">Contact Us</h2>
                        <ul className="list-none pl-0 space-y-1">
                            <li><strong>SmartCare</strong></li>
                            <li>Phase 2, Shahi Building, Cinema Road, Golghar, Gorakhpur - 273001, UP, India</li>
                            <li>Email: <a href="mailto:smartcare471@gmail.com" className="text-red-600 hover:underline">smartcare471@gmail.com</a></li>
                            <li>Phone / WhatsApp: <a href="tel:+919598640640" className="text-red-600 hover:underline">+91-9598640640</a></li>
                        </ul>
                    </section>

                    <section>
                        <p className="text-sm text-gray-500">
                            See also our <a href="/privacy-policy" className="text-red-600 hover:underline">Privacy Policy</a> and <a href="/terms-of-service" className="text-red-600 hover:underline">Terms of Service</a>.
                        </p>
                    </section>
                </div>
            </div>

            <Footer />
        </main>
    )
}
