import type { Metadata } from "next"
import { isSingleFirm } from "@/lib/edition"
import { SingleFirmSupport } from "@/components/branding/single-firm-legal"
import { LegalPage, Section, SUPPORT_EMAIL } from "@/components/legal-page"

export const metadata: Metadata = { title: "Support | SmartCare" }

export default function SupportPage() {
    // Single-firm: the firm is the operator (components/branding/single-firm-legal.tsx).
    if (isSingleFirm()) return <SingleFirmSupport />
    return (
        <LegalPage title="SmartCare Support">
            <p>Need help with the SmartCare app or website? We&apos;re here.</p>

            <Section heading="Contact us">
                <p>
                    Email{" "}
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-red-400 underline">{SUPPORT_EMAIL}</a> or call{" "}
                    <a href="tel:+919598412412" className="text-red-400 underline">+91-9598412412</a>.
                </p>
                <p>SmartCare, Phase 2, Shahi Building, Golghar, Gorakhpur, Uttar Pradesh, India.</p>
            </Section>

            <Section heading="Common questions">
                <p>
                    <strong className="text-white">Where is my repair?</strong> Sign in, or use the{" "}
                    <a href="/track" className="text-red-400 underline">track page</a> with your RMA code.
                </p>
                <p>
                    <strong className="text-white">I forgot my password.</strong> Use &quot;Forgot password&quot; on the sign-in screen, or sign in
                    with a one-time password sent to your WhatsApp number.
                </p>
                <p>
                    <strong className="text-white">I want to delete my account.</strong> See{" "}
                    <a href="/delete-account" className="text-red-400 underline">how to delete your account</a>.
                </p>
            </Section>
        </LegalPage>
    )
}
