"use client";

// components/entitlements/not-included-view.tsx
// Body of /not-included?module=<key> (DESIGN "Not in your plan" page). No price, no purchase flow.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Lock } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { useEntitlements } from "./entitlements-provider";
import { isModuleKey, moduleName } from "./module-keys";
import { firstVisibleTab } from "./surfaces";

/** "See your plan" opens the My plan panel of the firm-admin dashboard (T-133). */
const PLAN_PAGE_AVAILABLE = true;

export function NotIncludedView() {
  const params = useSearchParams();
  const { user, loading } = useAuth();
  const { entitlements, provider } = useEntitlements();

  const raw = params.get("module");
  const name = isModuleKey(raw) ? moduleName(raw) : "This feature";
  const license = entitlements.edition === "single-firm";
  const target = user ? firstVisibleTab(user.role, user.permissions, entitlements) : null;
  const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500";

  return (
    <main className="min-h-screen bg-gray-900 flex items-center justify-center px-4">
      <div className="max-w-md text-center text-white">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gray-800" aria-hidden>
          <Lock className="h-8 w-8 text-red-500" />
        </div>
        <h1 className="text-2xl font-semibold">
          {name} is not in your {license ? "license" : "plan"}
        </h1>
        <p className="mt-3 text-gray-300">
          Your firm does not have this feature. Your records are safe and nothing has been lost. Please contact your provider if you need it.
        </p>
        {!loading && (
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {user ? (
              <>
                <Button asChild className={`bg-red-600 hover:bg-red-700 text-white ${focus}`}>
                  <Link href={target ? `/dashboard?tab=${encodeURIComponent(target.value)}` : "/dashboard"}>
                    {target ? `Go to ${target.label}` : "Go to dashboard"}
                  </Link>
                </Button>
                {PLAN_PAGE_AVAILABLE && (user.role as string === "firmAdmin" || user.role as string === "owner") && (
                  <Button asChild variant="outline" className={`border-gray-600 text-white bg-transparent hover:bg-gray-700 ${focus}`}>
                    <Link href="/dashboard?tab=plan">See your plan</Link>
                  </Button>
                )}
              </>
            ) : (
              <Button asChild className={`bg-red-600 hover:bg-red-700 text-white ${focus}`}>
                <Link href="/dashboard">Sign in</Link>
              </Button>
            )}
          </div>
        )}
        {(provider.email || provider.phone) && (
          <p className="mt-6 text-sm text-gray-400">
            {provider.name ? `${provider.name}: ` : "Contact: "}
            {provider.email && <a className={`text-red-400 underline ${focus}`} href={`mailto:${provider.email}`}>{provider.email}</a>}
            {provider.email && provider.phone ? ", " : null}
            {provider.phone && <a className={`text-red-400 underline ${focus}`} href={`tel:${provider.phone.replace(/\s+/g, "")}`}>{provider.phone}</a>}
          </p>
        )}
      </div>
    </main>
  );
}
