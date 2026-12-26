// components/tally/connection-logic.ts
// The words of the Tally connection panel, kept apart from the markup so they can be tested (tests/lic/unit/tally-connector.test.ts).

import type { TallyCompanyView, TallyConnectionView } from "@/lib/services/tallyConnector.service";

export type Tone = "ok" | "warn" | "off" | "bad";

export function connectorState(view: Pick<TallyConnectionView, "configured" | "online" | "lastSeenAt" | "tallyProblem">): { label: string; tone: Tone } {
    if (!view.configured) return { label: "Not connected", tone: "off" };
    if (!view.lastSeenAt) return { label: "Waiting for the connector", tone: "warn" };
    if (!view.online) return { label: "Connector offline", tone: "bad" };
    if (view.tallyProblem) return { label: "Tally cannot be read", tone: "warn" };
    return { label: "Connected", tone: "ok" };
}

const MODES: Record<string, string> = { service: "Tally Connector Service", files: "Tally Connector, reading Tally's data files", tally: "Tally Connector" };

/** "Tally Connector Service on TALLY-PC · v1.26.0" */
export function connectorLabel(view: Pick<TallyConnectionView, "connectorMode" | "connectorMachine" | "connectorVersion">): string {
    const program = MODES[view.connectorMode] ?? "Tally Connector";
    const where = view.connectorMachine ? `${program} on ${view.connectorMachine}` : program;
    return view.connectorVersion ? `${where} · v${view.connectorVersion}` : where;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago"; "never" for none. */
export function agoLabel(iso: string | null, now: number = Date.now()): string {
    if (!iso) return "never";
    const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
    if (!Number.isFinite(minutes)) return "never";
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function companyState(company: Pick<TallyCompanyView, "state" | "open" | "olderYear">): { label: string; tone: Tone } {
    if (company.state === "error") return { label: "Last sync failed", tone: "bad" };
    if (company.state === "waiting") return company.open ? { label: "Importing", tone: "warn" } : { label: "Open it in Tally to import", tone: "warn" };
    if (company.state === "synced") return company.olderYear ? { label: "Imported (older year)", tone: "ok" } : { label: "In sync", tone: "ok" };
    return { label: "Not imported", tone: "off" };
}

/** The lines the admin follows on the Tally PC, with the address of this install. */
export function setupSteps(origin: string): string[] {
    return [
        "On the Tally PC, run the connector's setup: TallyConnectorService.exe setup (or TallyConnector.exe setup). If that PC already runs a connector for another app, add a second one: TallyConnectorService.exe --instance smartcare setup.",
        `When it asks for the CRM address, enter ${origin}`,
        "Paste the token below when it asks for the connector token.",
        "At the question about companies, press Enter: they are chosen here.",
        "Within a minute the companies open in Tally are listed below. Choose Import for the ones you want.",
    ];
}
