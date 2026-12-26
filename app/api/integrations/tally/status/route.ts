// app/api/integrations/tally/status/route.ts
// The Tally Connector's check-in (docs/TALLY_CONNECTOR.md), about once a minute. Authenticated by the connector token only.
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/http";
import { checkIn, connectorStatus, connectorVersionOf } from "@/lib/services/tallyConnector.service";
import { connectorGate, readConnectorBody } from "@/lib/tally/connector-http";

const ROUTE = "/api/integrations/tally/status";

/** The status alone: the connector's own `test` command, and connectors before 1.3. */
export async function GET(request: Request) {
    try {
        const gate = await connectorGate(request, ROUTE, 60);
        if (gate.refusal) return gate.refusal;
        return NextResponse.json(await connectorStatus(gate.conn, connectorVersionOf(request)));
    } catch (error) {
        return errorResponse(error, "The check-in failed.");
    }
}

/** `{ companies, mode, machine }` or `{ tallyProblem }`: answers with the status and the key to file each company under. */
export async function POST(request: Request) {
    try {
        const gate = await connectorGate(request, ROUTE, 60);
        if (gate.refusal) return gate.refusal;
        const read = await readConnectorBody(request, 256 * 1024);
        if (read.refusal) return read.refusal;
        return NextResponse.json(await checkIn(gate.conn, read.body, connectorVersionOf(request)));
    } catch (error) {
        return errorResponse(error, "The check-in failed.");
    }
}
