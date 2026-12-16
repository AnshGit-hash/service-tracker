import type { Metadata } from "next"
import { isSingleFirm } from "@/lib/edition"
import { SingleFirmTerms } from "@/components/branding/single-firm-legal"
import { LegalPage, Section, List, SUPPORT_EMAIL } from "@/components/legal-page"

export const metadata: Metadata = { title: "Terms of Use | SmartCare" }

export default function TermsPage() {
    // Single-firm: the firm is the operator (components/branding/single-firm-legal.tsx).
    if (isSingleFirm()) return <SingleFirmTerms />
    return (
        <LegalPage title="Terms of Use" updated="30 September 2026">
            <p>
                These terms cover your use of the SmartCare website and mobile app. By creating an account or using the service you
                agree to them.
            </p>

            <Section heading="The service">
                <p>
                    SmartCare helps authorised service businesses log, repair and track products, and lets their customers follow
                    progress. Repairs, prices, warranty decisions and delivery are the responsibility of the service business you
                    deal with, not of SmartCare.
                </p>
            </Section>

            <Section heading="Your account">
                <List
                    items={[
                        "Give accurate details and keep your password private; you are responsible for activity under your account.",
                        "Business accounts (distributor, firm, service centre) are created after SmartCare approves a registration request.",
                        "Tell us at once if you think your account has been misused.",
                    ]}
                />
            </Section>

            <Section heading="Acceptable use">
                <List
                    items={[
                        "Don't attempt to access other people's or businesses' data, or disrupt or reverse-engineer the service.",
                        "Don't upload unlawful content or content you have no right to share.",
                        "We may suspend accounts that break these terms or whose subscription has lapsed.",
                    ]}
                />
            </Section>

            <Section heading="Subscriptions">
                <p>
                    Business plans are agreed with and paid to SmartCare directly (they are not purchased through the App Store or
                    Google Play). Customers can use the app free of charge.
                </p>
            </Section>

            <Section heading="Liability">
                <p>
                    The service is provided &quot;as is&quot;. To the extent the law allows, SmartCare is not liable for indirect or
                    consequential loss, or for the acts of the service businesses that use the platform.
                </p>
            </Section>

            <Section heading="Ending your use">
                <p>
                    You can delete your account at any time from the app (see our{" "}
                    <a href="/delete-account" className="text-red-400 underline">account deletion page</a>). Our{" "}
                    <a href="/privacy" className="text-red-400 underline">Privacy Policy</a> explains how data is handled.
                </p>
            </Section>

            <Section heading="Contact">
                <p>
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-red-400 underline">{SUPPORT_EMAIL}</a>
                </p>
            </Section>
        </LegalPage>
    )
}
