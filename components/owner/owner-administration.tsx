"use client";

// components/owner/owner-administration.tsx
// The owner's Administration area (DESIGN 5.6, adapted for the Founder decision "the owner manages users only; features are
// locked"): Firm admins, Users and permissions, Branding, Integrations, Tally collections, Inquiries. There is no tab or control
// for modules, plans or limits. The read-only license page (another screen, /license) is linked from here.

import { useState } from "react";
import { ArrowLeft, FileKey, LogOut } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { AccessBanner } from "@/components/entitlements";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataExportPanel } from "@/components/data-export/data-export-panel";
import { BrandingPanel } from "./branding-panel";
import { FirmAdminsPanel } from "./firm-admins-panel";
import { InquiriesPanel } from "./inquiries-panel";
import { ConnectMobile } from "./connect-mobile";
import { IntegrationsPanel } from "./integrations-panel";
import { isOwnerAdminTab, OWNER_ADMIN_TABS, type OwnerAdminTab } from "./logic";
import { TallyPanel } from "./tally-panel";
import { UsersPanel } from "./users-panel";
import { OUTLINE_BTN } from "./styles";

function initialSection(): OwnerAdminTab {
    if (typeof window === "undefined") return OWNER_ADMIN_TABS[0].value;
    const requested = new URLSearchParams(window.location.search).get("section");
    return isOwnerAdminTab(requested) ? requested : OWNER_ADMIN_TABS[0].value;
}

export function OwnerAdministration({ onBack }: { onBack: () => void }) {
    const { user, logout } = useAuth();
    const [section, setSection] = useState<OwnerAdminTab>(initialSection);

    const change = (value: string) => {
        if (!isOwnerAdminTab(value)) return;
        setSection(value);
        const url = new URL(window.location.href);
        url.searchParams.set("section", value);
        window.history.replaceState(null, "", url);
    };

    return (
        <div className="min-h-screen bg-gray-900">
            <div className="space-y-2 px-4 sm:px-6 lg:px-8 pt-4 empty:hidden"><AccessBanner role={user?.role} /></div>
            <header className="bg-gray-800 shadow-sm border-b border-gray-700">
                <div className="px-4 sm:px-6 lg:px-8 flex flex-wrap justify-between items-center gap-3 py-4">
                    <div>
                        <h1 className="text-2xl font-bold text-white">Administration</h1>
                        <p className="text-sm text-gray-300">{user?.firmName ? `${user.firmName} - ` : ""}Signed in as {user?.name} (Master)</p>
                    </div>
                    <div className="flex flex-wrap gap-3 items-center">
                        <Button variant="outline" size="sm" onClick={onBack} className={OUTLINE_BTN}><ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />Back to operations</Button>
                        <Button asChild variant="outline" size="sm" className={OUTLINE_BTN}><a href="/license"><FileKey className="h-4 w-4 mr-2" aria-hidden="true" />License</a></Button>
                        <Button onClick={logout} variant="outline" size="sm" className={OUTLINE_BTN}><LogOut className="h-4 w-4 mr-2" aria-hidden="true" />Logout</Button>
                    </div>
                </div>
            </header>
            <main className="px-4 sm:px-6 lg:px-8 py-8">
                <Tabs value={section} onValueChange={change} className="space-y-6">
                    <TabsList className="bg-gray-800 border-gray-700 overflow-x-auto flex-wrap h-auto" aria-label="Administration sections">
                        {OWNER_ADMIN_TABS.map((t) => (
                            <TabsTrigger key={t.value} value={t.value} className="data-[state=active]:bg-red-600">{t.label}</TabsTrigger>
                        ))}
                    </TabsList>
                    <TabsContent value="firm-admins"><FirmAdminsPanel /></TabsContent>
                    <TabsContent value="users"><UsersPanel /></TabsContent>
                    <TabsContent value="branding"><BrandingPanel /></TabsContent>
                    <TabsContent value="integrations" className="space-y-6"><IntegrationsPanel /><ConnectMobile /></TabsContent>
                    <TabsContent value="tally"><TallyPanel /></TabsContent>
                    <TabsContent value="inquiries"><InquiriesPanel /></TabsContent>
                    <TabsContent value="export"><DataExportPanel /></TabsContent>
                </Tabs>
            </main>
        </div>
    );
}
