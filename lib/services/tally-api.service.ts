// lib/services/tally-api.service.ts
//
// Low-level client for TallyPrime's native HTTP/JSON API (the same gateway used by the
// TallyPrime API Explorer at https://tallysolutions.com/tallyprime-api-explorer/).
//
// TallyPrime must be running with its HTTP server enabled (F1 > Settings > Connectivity >
// Client/Server Configuration, default port 9000) and reachable at TALLY_API_URL from this
// server. This talks directly to that gateway — it is unrelated to the read-only
// `tally_database` MongoDB mirror used in lib/tally-mongodb.ts.

const TALLY_API_URL = process.env.TALLY_API_URL || "http://localhost:9000";
const TALLY_COMPANY_NAME = process.env.TALLY_COMPANY_NAME;

type TallyRequestMode = "import" | "export";
type TallyRequestType = "data" | "collection";

interface TallyHeaders {
  tallyrequest: TallyRequestMode;
  type: TallyRequestType;
  id: string;
}

interface StaticVariable {
  name: string;
  value: string;
}

export class TallyApiError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "TallyApiError";
  }
}

function getCompanyName(): string {
  if (!TALLY_COMPANY_NAME) {
    throw new TallyApiError(
      "Please define the TALLY_COMPANY_NAME environment variable (the exact company name open in TallyPrime)."
    );
  }
  return TALLY_COMPANY_NAME;
}

function buildStaticVariables(extra: StaticVariable[] = []): StaticVariable[] {
  return [{ name: "svCurrentCompany", value: getCompanyName() }, ...extra];
}

async function sendTallyRequest(headers: TallyHeaders, body: Record<string, any>): Promise<any> {
  let response: Response;
  try {
    response = await fetch(TALLY_API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        version: "1",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new TallyApiError(
      `Could not reach TallyPrime at ${TALLY_API_URL}. Ensure TallyPrime is running, a company is loaded, and its HTTP server is enabled on this port.`,
      err
    );
  }

  const text = await response.text();

  if (!response.ok) {
    throw new TallyApiError(`TallyPrime API request failed with status ${response.status}: ${text.slice(0, 500)}`);
  }

  try {
    return text ? JSON.parse(text) : {};
  } catch (err) {
    throw new TallyApiError(`TallyPrime returned a non-JSON response: ${text.slice(0, 500)}`, err);
  }
}

/**
 * Checks whether TallyPrime is reachable at TALLY_API_URL. Does not require
 * TALLY_COMPANY_NAME to be set, since it sends no body.
 */
export async function isTallyReachable(): Promise<boolean> {
  try {
    await fetch(TALLY_API_URL, { method: "GET" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Exports a full master collection (e.g. "Ledger", "Group", "StockItem", "StockGroup", "Unit").
 */
export async function pullMasterCollection(collectionId: string): Promise<any> {
  const staticVariables = buildStaticVariables([{ name: "svExportFormat", value: "jsonex" }]);
  return sendTallyRequest(
    { tallyrequest: "export", type: "collection", id: collectionId },
    { static_variables: staticVariables }
  );
}

/**
 * Fetches a built-in or TDL report by its TallyPrime report name (e.g. "Trial Balance",
 * "Profit and Loss", "Balance Sheet", "Sales Register"), optionally scoped to a date range.
 * Dates must be in Tally's YYYYMMDD format.
 */
export async function pullReport(
  reportName: string,
  dateRange?: { fromDate: string; toDate: string }
): Promise<any> {
  const staticVariables = buildStaticVariables(
    dateRange
      ? [
          { name: "svFromDate", value: dateRange.fromDate },
          { name: "svToDate", value: dateRange.toDate },
        ]
      : []
  );
  return sendTallyRequest({ tallyrequest: "export", type: "data", id: reportName }, { static_variables: staticVariables });
}

/**
 * Creates, alters, or deletes one or more master records (Ledger, Group, StockItem, etc).
 * Each entry's `metadata.type` / `metadata.action` decides the entity and operation, e.g.:
 *   { metadata: { type: "Ledger", action: "create", name: "Bank Of Baroda" },
 *     name: "Bank Of Baroda", parent: "Bank Accounts" }
 */
export async function importMasters(tallymessage: Record<string, any>[]): Promise<any> {
  const staticVariables = buildStaticVariables([{ name: "svMstImportFormat", value: "jsonex" }]);
  return sendTallyRequest(
    { tallyrequest: "import", type: "data", id: "All Masters" },
    { static_variables: staticVariables, tallymessage }
  );
}

/**
 * Creates, alters, or deletes one or more vouchers (Sales, Purchase, Payment, Receipt, etc).
 * Each entry's `metadata.type` / `metadata.action` decides the voucher and operation, e.g.:
 *   { metadata: { type: "Voucher", action: "Create", objectview: "Invoice Voucher View" },
 *     DATE: "20260320", VOUCHERTYPENAME: "Sales", PARTYLEDGERNAME: "...", ... }
 */
export async function importVouchers(tallymessage: Record<string, any>[]): Promise<any> {
  const staticVariables = buildStaticVariables([{ name: "svVchImportFormat", value: "jsonex" }]);
  return sendTallyRequest(
    { tallyrequest: "import", type: "data", id: "Vouchers" },
    { static_variables: staticVariables, tallymessage }
  );
}
