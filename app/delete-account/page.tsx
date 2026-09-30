import type { Metadata } from "next"
import { LegalPage, Section, List, SUPPORT_EMAIL } from "@/components/legal-page"

export const metadata: Metadata = { title: "Delete your account | SmartCare" }

export default function DeleteAccountPage() {
    return (
        <LegalPage title="Delete your SmartCare account">
            <p>You can delete your SmartCare account yourself, or ask us to.</p>

            <Section heading="In the app (fastest)">
                <List
                    items={[
                        "Sign in to the SmartCare app.",
                        "Open the Profile tab and choose Delete account (or Request account deletion for a firm or service-centre owner).",
                        "Enter your password to confirm.",
                    ]}
                />
            </Section>

            <Section heading="Can't use the app?">
                <p>
                    Email{" "}
                    <a href={`mailto:${SUPPORT_EMAIL}?subject=Delete%20my%20SmartCare%20account`} className="text-red-400 underline">{SUPPORT_EMAIL}</a>{" "}
                    from the address or phone number on your account, with the subject &quot;Delete my SmartCare account&quot;, and we
                    will verify it&apos;s you and complete the deletion.
                </p>
            </Section>

            <Section heading="What gets deleted">
                <List
                    items={[
                        "Your name, email address, phone number and password are permanently removed, and you are signed out everywhere.",
                        "Your in-app notifications are deleted.",
                        "You can register again later with the same phone number.",
                    ]}
                />
            </Section>

            <Section heading="What we keep">
                <p>
                    Repair records (RMAs, delivery documents, payments) that a service business has already created about your past
                    requests are that business&apos;s own records and are kept by them for warranty, accounting and legal reasons. Ask the
                    business directly if you want those erased.
                </p>
                <p>
                    Firm and service-centre accounts hold a whole business&apos;s records, so a deletion request is confirmed with the
                    account owner before anything is removed.
                </p>
            </Section>
        </LegalPage>
    )
}
