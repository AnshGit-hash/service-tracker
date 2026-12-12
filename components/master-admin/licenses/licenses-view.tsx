"use client";
// components/master-admin/licenses/licenses-view.tsx: "Lifetime licenses" (DESIGN 5.3). SaaS build only.

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isSaas } from "@/lib/edition";
import { Addon } from "./addon";
import { NewLicense } from "./new-license";
import { Recovery } from "./recovery";
import { Register } from "./register";
import { useLoad } from "../use-load";
import { licenseAdminApi } from "./api";

const CLS = "data-[state=active]:bg-red-600";

/** The trigger lives here so the dashboard only mounts it (and shows nothing in a single-firm build). */
export function LicensesTabTrigger() {
  if (!isSaas()) return null;
  return <TabsTrigger value="licenses" className={CLS}>Licenses</TabsTrigger>;
}

export function LicensesTabContent() {
  if (!isSaas()) return null;
  return <TabsContent value="licenses"><LicensesView /></TabsContent>;
}

export function LicensesView() {
  const [tab, setTab] = useState("new");
  const [signingMissing, setSigningMissing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pickLid, setPickLid] = useState<string | null>(null);
  const count = useLoad(() => licenseAdminApi.list().then((l) => l.length), `count-${refresh}`);
  const bump = () => setRefresh((n) => n + 1);

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-xl font-semibold text-white">Lifetime licenses</h2>
        <p className="text-sm text-gray-400">A license is a signed key that unlocks features for one firm on its own domain. Only this screen can make keys.</p>
      </header>
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="h-auto flex-wrap border-gray-700 bg-gray-800">
          <TabsTrigger value="new" className={CLS}>New license</TabsTrigger>
          <TabsTrigger value="issued" className={CLS}>Issued licenses{typeof count.data === "number" && <Badge className="ml-2 bg-gray-600 text-white">{count.data}</Badge>}</TabsTrigger>
          <TabsTrigger value="addon" className={CLS}>Add-on or upgrade key</TabsTrigger>
          <TabsTrigger value="recovery" className={CLS}>Recovery token</TabsTrigger>
        </TabsList>
        <TabsContent value="new">
          <NewLicense signingMissing={signingMissing} onSigningMissing={() => setSigningMissing(true)} onIssued={bump} onGoRegister={() => setTab("issued")} />
        </TabsContent>
        <TabsContent value="issued">
          <Register refreshKey={refresh} onChanged={bump} onReissue={(l) => { setPickLid(l); setTab("addon"); }} onRecovery={(l) => { setPickLid(l); setTab("recovery"); }} />
        </TabsContent>
        <TabsContent value="addon"><Addon initialLid={pickLid} signingMissing={signingMissing} onSigningMissing={() => setSigningMissing(true)} onIssued={bump} /></TabsContent>
        <TabsContent value="recovery"><Recovery initialLid={pickLid} signingMissing={signingMissing} onSigningMissing={() => setSigningMissing(true)} /></TabsContent>
      </Tabs>
    </div>
  );
}
