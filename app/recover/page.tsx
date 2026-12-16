import type { Metadata } from "next";
import { RecoverView } from "@/components/license";

export const metadata: Metadata = {
  title: "Recover owner login | SmartCare",
  description: "Use a recovery code to reset the owner password.",
  robots: { index: false, follow: false },
};

export default function RecoverPage() {
  return <RecoverView />;
}
