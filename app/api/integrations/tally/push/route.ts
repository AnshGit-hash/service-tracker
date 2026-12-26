// app/api/integrations/tally/push/route.ts
// The Tally Connector's only write endpoint (docs/TALLY_CONNECTOR.md). Authenticated by the connector token only.
//
// A sync is a run of one Tally company: `{kind:'start', company:{name, guid}}` -> batches of `{kind, runId, records}` (at most
// 500 records each) -> `{kind:'complete', runId, altMstId, altVchId}` (or `error`). Only `vouchers` and `voucherGuids` are
// kept; the ledgers, stock and pending bills a sync also sends are taken and dropped.
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/http";
import { MAX_PUSH_BYTES, MAX_RECORDS_PER_PUSH, completeRun, findRun, ingest, startRun } from "@/lib/services/tallyConnector.service";
import { connectorGate, readConnectorBody } from "@/lib/tally/connector-http";

export async function POST(request: Request) {
    try {
        const gate = await connectorGate(request, "/api/integrations/tally/push", 600);
        if (gate.refusal) return gate.refusal;
        const read = await readConnectorBody(request, MAX_PUSH_BYTES);
        if (read.refusal) return read.refusal;
        const { conn } = gate;
        const { body } = read;
        const kind = typeof body.kind === "string" ? body.kind : "";

        if (kind === "start") {
            const run = await startRun(conn, body);
            return NextResponse.json({ runId: run.runId, firmGuid: run.companyKey, groups: [], maxRecords: MAX_RECORDS_PER_PUSH });
        }
        // Counting a company for an import page is not asked for here; a connector that reports one anyway is thanked.
        if (kind === "scan") return NextResponse.json({ kind, scannedAt: new Date().toISOString() });

        const run = await findRun(conn, body.runId);
        if (kind === "complete") {
            const done = await completeRun(conn, run, body);
            return NextResponse.json({ runId: run.runId, firmGuid: run.companyKey, status: done.run.status, deleted: done.deleted });
        }

        if (!Array.isArray(body.records)) return NextResponse.json({ error: "records must be an array" }, { status: 400 });
        if (body.records.length > MAX_RECORDS_PER_PUSH) {
            return NextResponse.json({ error: `At most ${MAX_RECORDS_PER_PUSH} records per batch` }, { status: 413 });
        }
        const counts = await ingest(run, kind, body.records);
        return NextResponse.json({ runId: run.runId, kind, received: body.records.length, ...counts });
    } catch (error) {
        return errorResponse(error, "The push failed.");
    }
}
