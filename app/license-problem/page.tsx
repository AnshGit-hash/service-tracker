import type { Metadata } from "next";
import { LicenseProblemView } from "@/components/license";

export const metadata: Metadata = {
  title: "License problem | SmartCare",
  description: "This copy of SmartCare has a license problem.",
  robots: { index: false, follow: false },
};

export default function LicenseProblemPage() {
  return <LicenseProblemView />;
}
