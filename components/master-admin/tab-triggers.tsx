"use client";
// The LIC tabs of the master-admin dashboard (Plans, Limit alerts, Audit log) as one component so the dashboard's
// own TabsTrigger list (guarded by tests/lic/unit/web-visible-tabs.test.ts) stays exactly as it was.

import { Badge } from "@/components/ui/badge";
import { TabsTrigger } from "@/components/ui/tabs";

const CLS = "data-[state=active]:bg-red-600";

export function LicTabTriggers({ alertCount }: { alertCount: number }) {
  return (
    <>
      <TabsTrigger value="plans" className={CLS}>Plans</TabsTrigger>
      <TabsTrigger value="limit-alerts" className={CLS}>Limit alerts{alertCount > 0 && <Badge className="ml-2 bg-red-700 text-white">{alertCount}</Badge>}</TabsTrigger>
      <TabsTrigger value="audit" className={CLS}>Audit log</TabsTrigger>
    </>
  );
}
