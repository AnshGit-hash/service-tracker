"use client";

// components/owner/tally-panel.tsx
// Administration > Tally collections: which of the firm's own Tally collections show in Tally Billing (all by default).
// Needs GET /api/owner/settings/tally -> { available, collections } and PUT with { collections: string[] | "all" } (docs/API.md L4
// documents the PUT; the GET shape is an assumption). Until the server has it the panel says "Coming in this release".

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { TallyConnectionPanel } from "@/components/tally/tally-connection-panel";
import { useToast } from "@/hooks/use-toast";
import { ownerRequest, useOwnerResource } from "./api";
import { tallySelection } from "./logic";
import { PanelEmpty, PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import { OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import type { TallySettings } from "./types";

export function TallyPanel() {
    const { state, reload } = useOwnerResource<TallySettings>("/api/owner/settings/tally");
    return (
        <div className="space-y-8">
            <section aria-labelledby="tally-connection-title" className="space-y-4">
                <div>
                    <h2 id="tally-connection-title" className="text-xl font-semibold text-white">Tally connection</h2>
                    <p className="text-sm text-gray-400">Keep Tally Billing current from TallyPrime itself: the Tally Connector on your Tally PC sends your sales bills here as they are made.</p>
                </div>
                {/* A company chosen for import adds its collection to the visible ones: load them again. */}
                <TallyConnectionPanel endpoint="/api/owner/settings/tally/connection" onImported={reload} />
            </section>
            <section aria-labelledby="tally-title" className="space-y-4">
                <div>
                    <h2 id="tally-title" className="text-xl font-semibold text-white">Tally collections</h2>
                    <p className="text-sm text-gray-400">Choose which Tally collections your team can see in Tally Billing. All are visible until you choose.</p>
                </div>
                {state.kind === "loading" && <PanelLoading label="Loading Tally collections" />}
                {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
                {state.kind === "unavailable" && <PanelUnavailable title="Tally collections are not available yet" />}
                {state.kind === "ready" && (
                    (state.data.available ?? []).length === 0 ? (
                        <PanelEmpty>No Tally collections yet. They appear here once the connector has imported a company.</PanelEmpty>
                    ) : (
                        // Keyed by what the server holds, so the ticks follow a collection the connection above has just added.
                        <TallyForm key={JSON.stringify([state.data.available, state.data.collections])} settings={state.data} onSaved={reload} />
                    )
                )}
            </section>
        </div>
    );
}

function TallyForm({ settings, onSaved }: { settings: TallySettings; onSaved: () => void }) {
    const { toast } = useToast();
    const available = settings.available;
    const [selected, setSelected] = useState<string[]>(settings.collections === "all" ? available : settings.collections);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const toggle = (name: string, on: boolean) => setSelected((s) => (on ? [...s, name] : s.filter((c) => c !== name)));

    const save = async () => {
        if (selected.length === 0) return setError("Choose at least one collection.");
        setError(null);
        setBusy(true);
        const result = await ownerRequest("PUT", "/api/owner/settings/tally", { collections: tallySelection(selected, available) });
        setBusy(false);
        if (result.ok) {
            toast({ title: "Tally collections saved" });
            onSaved();
        } else setError(result.unavailable ? "Saving is not available yet. It is coming in this release." : result.message);
    };

    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="pt-6 space-y-4">
                <fieldset className="space-y-3">
                    <legend className="sr-only">Visible Tally collections</legend>
                    {available.map((name) => (
                        <div key={name} className="flex items-center gap-3">
                            <Checkbox id={`tally-${name}`} checked={selected.includes(name)} onCheckedChange={(v) => toggle(name, v === true)} />
                            <Label htmlFor={`tally-${name}`} className="text-white font-normal">{name}</Label>
                        </div>
                    ))}
                </fieldset>
                {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
                <div className="flex gap-2">
                    <Button onClick={save} disabled={busy} className={PRIMARY_BTN}>{busy ? "Saving..." : "Save"}</Button>
                    <Button variant="outline" onClick={() => setSelected(available)} className={OUTLINE_BTN}>Select all</Button>
                </div>
            </CardContent>
        </Card>
    );
}
