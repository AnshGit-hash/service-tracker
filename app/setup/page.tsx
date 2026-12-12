import type { Metadata } from "next";
import { SetupWizard } from "@/components/license";

export const metadata: Metadata = {
  title: "Set up | SmartCare",
  description: "First-run setup for this SmartCare copy.",
  robots: { index: false, follow: false },
};

export default function SetupPage() {
  return <SetupWizard />;
}
