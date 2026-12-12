import type { Metadata } from "next";
import { LicenseViewPage } from "@/components/license";

export const metadata: Metadata = {
  title: "License | SmartCare",
  description: "What your license includes, your limits and usage.",
  robots: { index: false, follow: false },
};

export default function LicensePage() {
  return <LicenseViewPage />;
}
