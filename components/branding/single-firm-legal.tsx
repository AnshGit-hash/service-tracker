import { LegalPage, List, Section } from "@/components/legal-page";
import { FirmContactLines, FirmName } from "@/components/branding/legal-brand";

// components/branding/single-firm-legal.tsx
// Legal and support text for a single-firm install (docs/ARCHITECTURE.md P2.9.2, "Legal pages"): generic wording with the firm as
// the operator and the firm's own contact details. Nothing here names SmartCare as the operator or points to the Founder.
// The firm is responsible for its own policy (the install guide says so); this is a sensible starting text, not legal advice.

export function SingleFirmPrivacy() {
    return (
        <LegalPage title="Privacy Policy">
            <p>
                This service is run by <FirmName /> (&quot;we&quot;, &quot;us&quot;) to log, repair and track customers&apos; products. This page
                explains what personal information it handles and why.
            </p>
            <Section heading="Information we handle">
                <List
                    items={[
                        "Account details: name, email or username, phone number and a password (stored only as a one-way hash).",
                        "Service records: product names, model and serial numbers, fault descriptions, purchase dates, warranty status, charges, payments, status history and delivery documents.",
                        "Photos and files you or our staff attach to a service record.",
                        "Messages: one-time passwords and repair-status updates sent to your phone number, for example by WhatsApp, and in-app notifications.",
                        "Basic technical logs needed to keep the service secure and working.",
                    ]}
                />
            </Section>
            <Section heading="Why we use it">
                <List
                    items={[
                        "To create your account and let you sign in.",
                        "To log, track and complete repairs and tell you how they are progressing.",
                        "To manage our staff, stock, shipments and billing.",
                        "To prevent fraud and keep the service reliable.",
                    ]}
                />
                <p>We do not sell personal information.</p>
            </Section>
            <Section heading="Who it is shared with">
                <p>
                    Our own staff and authorised service centres who handle your repair, and the providers that host this service or deliver
                    messages, only as needed to run it. We share information with authorities where the law requires it.
                </p>
            </Section>
            <Section heading="Your choices">
                <p>You can ask us to correct or delete your information. See <a href="/delete-account" className="text-red-400 underline">how to delete your account</a> or contact us below.</p>
            </Section>
            <Section heading="Contact">
                <FirmContactLines />
            </Section>
        </LegalPage>
    );
}

export function SingleFirmTerms() {
    return (
        <LegalPage title="Terms of Use">
            <p>
                These terms cover your use of this service, which is run by <FirmName />. By creating an account or using the service you
                agree to them.
            </p>
            <Section heading="Using the service">
                <List
                    items={[
                        "Keep your sign-in details private and tell us if you think someone else has used them.",
                        "Give accurate information about yourself and your products.",
                        "Do not misuse the service, try to reach data that is not yours, or interfere with how it works.",
                    ]}
                />
            </Section>
            <Section heading="Repairs and charges">
                <p>Repair, warranty and charge decisions are made by <FirmName /> and its service centres, not by the software. Ask us if anything is unclear.</p>
            </Section>
            <Section heading="Availability and liability">
                <p>
                    The service is provided as is. To the extent the law allows, <FirmName /> is not liable for indirect or consequential loss
                    arising from its use.
                </p>
            </Section>
            <Section heading="Contact">
                <FirmContactLines />
            </Section>
        </LegalPage>
    );
}

export function SingleFirmSupport() {
    return (
        <LegalPage title="Support">
            <p>Need help? Contact <FirmName />.</p>
            <Section heading="Contact us">
                <FirmContactLines />
            </Section>
            <Section heading="Common questions">
                <p>
                    <strong className="text-white">Where is my repair?</strong> Sign in, or use the <a href="/track" className="text-red-400 underline">track page</a> with your RMA code.
                </p>
                <p>
                    <strong className="text-white">I forgot my password.</strong> Use &quot;Forgot password&quot; on the sign-in screen, or ask your administrator to reset it.
                </p>
                <p>
                    <strong className="text-white">I want to delete my account.</strong> See <a href="/delete-account" className="text-red-400 underline">how to delete your account</a>.
                </p>
            </Section>
        </LegalPage>
    );
}
