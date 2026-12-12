import type { Metadata } from "next";
import { Suspense } from "react";
import { NotIncludedView } from "@/components/entitlements/not-included-view";

export const metadata: Metadata = {
  title: "Not included | SmartCare",
  description: "This feature is not part of your firm's plan.",
  robots: { index: false, follow: false },
};

export default function NotIncludedPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-900" />}>
      <NotIncludedView />
    </Suspense>
  );
}
