"use client";

// components/dashboards/master-admin-lazy.tsx
// The master-admin dashboard, loaded only in the SaaS edition. In a single-firm build `process.env.SMARTCARE_EDITION` is inlined
// as a literal, so the dead branch (and with it the dynamic import and the whole dashboard chunk) is dropped by the bundler.
// Keep the comparison written out here: moving it behind a function would hide it from the bundler.

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

export const MasterAdminDashboard: ComponentType | null =
    process.env.SMARTCARE_EDITION === "single-firm"
        ? null
        : dynamic(() => import("@/components/dashboards/master-admin-dashboard").then((m) => m.MasterAdminDashboard), {
              loading: () => (
                  <div className="min-h-screen bg-gray-900 flex items-center justify-center" role="status">
                      <div className="text-white">Loading...</div>
                  </div>
              ),
          });
