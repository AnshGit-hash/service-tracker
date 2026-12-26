# Tally connector

How Tally Billing (module M15, `tally-billing`) is kept current from TallyPrime, without anyone exporting and importing files.

## In short

- The **Tally Connector** is the Windows program built in the Quote Manager repository (`tally-connector/`, and `tally-file-server/` for Tally Connector Service). It runs on the PC where TallyPrime runs, only reads Tally, and sends what it reads to a CRM over HTTPS. It is used here **unchanged** (version 1.26.0 or later).
- SmartCare answers the same two addresses Quote Manager does, `/api/integrations/tally/status` and `/api/integrations/tally/push`, so the connector cannot tell the difference. One connector serves one CRM, so the Tally PC runs **one connector instance for SmartCare** beside the one for Quote Manager.
- Of everything the connector sends, SmartCare keeps only **sales bills** (party, number, date, reference, items and the serial numbers typed under each item). Ledgers, balances, stock and pending bills are acknowledged and dropped.
- Bills are written to the Tally database in the shape the old importer used, so the search (`/api/tally/billing-data`), the web Tally Billing tab and the mobile Tally tab work as before.

```mermaid
flowchart LR
  T[TallyPrime] -->|XML, read only| C[Tally Connector<br/>on the Tally PC]
  C -->|HTTPS, Bearer tly_ token| S["/api/integrations/tally/status<br/>/api/integrations/tally/push"]
  S --> M[(Main DB<br/>tallyConnections, tallySyncRuns)]
  S --> B[(Tally DB<br/>one collection per Tally firm)]
  B --> Q["/api/tally/billing-data<br/>Tally Billing search"]
```

## Setting it up

1. **In SmartCare**, open the Tally connection:
   - SaaS: master admin > Firms > *Plan & access* > **Tally** tab of the firm.
   - Single-firm install: owner > Administration > **Tally**.
2. Choose **Generate connector token**. The token (`tly_…`) is shown once; only its hash is stored. *New token* replaces it (the old one stops working at once), *Disconnect* removes it.
3. **On the Tally PC**, run the connector's setup. If that PC already runs a connector for another CRM, add a named instance: `TallyConnectorService.exe --instance smartcare setup` (see `tally-file-server/README.md`, "Several on one PC"). Give it the SmartCare address (`https://…`) and the token, and at the question about companies press Enter: they are chosen in SmartCare.
4. Within a minute the companies open in Tally are listed in SmartCare. Choose **Import** for each one wanted. *Kept in* is the Tally database collection its bills go to. The suggestion is the collection that already holds bills of that firm (for "RKDK GROUP(2026-27)" the old importer's `rkdk`), so its history and its new bills are one; for a firm with no bills yet it is the firm's name without the year, so every year of one firm lands in one collection. Another name can be typed: 2 to 60 small letters, digits, underscores or hyphens.
5. The connector imports the company (month by month, so Tally stays usable), then keeps it in sync by itself.

A **new** collection made by an import is added to what the firm can see in Tally Billing (`firms.accessibleTallyCollections` in SaaS, `installSettings.tally.collections` on a single-firm install, when the owner has narrowed the list). A collection that already held bills keeps its readers as they are: who reads it was decided before, in the firm's Tally tab.

**Two SmartCare firms, one Tally PC (SaaS).** One connector belongs to one SmartCare firm, but it can import any company open in Tally. Where the books of two SmartCare firms are in one TallyPrime, connect the connector under one of them and import every company into its own collection; each firm goes on seeing only the collections ticked for it. The other firm's Tally tab then says "Not connected" although its bills are kept current.

## What the screen shows and does

| Item | Meaning |
|---|---|
| Connected / Connector offline / Tally cannot be read | The connector checks in every minute. Offline: nothing heard for 3 minutes. "Tally cannot be read" carries the connector's own words (TallyPrime closed, no company open). |
| In sync / Importing / Imported (older year) / Last sync failed | Per company. Of the imported years of one firm, the latest is kept in sync; earlier years are read once and again only on *Read again*. |
| Sync now | Asks the connector to sync the live companies at its next check-in instead of waiting for its own timing. |
| Read again | Every bill of that company is read again from Tally. For a suspected gap, or an older year that was corrected in Tally. |
| Stop | The company is no longer synced. Its bills stay. |
| Remove data | Deletes the bills the connector brought for that company. Bills from the old importer are not touched. |
| Remove them (old bills) | See "Bills imported before" below. |
| Recent syncs | The last runs: full or changes, bills written, bills marked deleted, and any error. Kept 45 days. |

## What is kept from Tally

- **Sales bills only.** A voucher is kept when its voucher type is made from Tally's built-in *Sales* type (the connector sends that as `baseType`; "GST TAX INVOICE" is a Sales voucher). When a Tally release gives no voucher types, the name decides, as the old importer did: it contains "sale" or "gst tax invoice" and is not an order, quotation, return or challan.
- **Optional vouchers** are not kept. **Cancelled** bills are kept with `cancelled: true` and never shown in search.
- **A bill deleted in Tally** is marked `deleted_in_tally: true` and no longer shown. The connector lists the GUIDs Tally still has: all of them on a full refresh (nightly for the live year), and those of the last 120 days at most every 30 minutes and on every *Sync now*. A full listing that comes back empty for a company that has bills marks nothing, and says so in Recent syncs.
- **A bill changed in Tally** replaces the stored one (matched by Tally's GUID). An older copy never overwrites a newer one (`alter_id`).
- **Serial numbers** are the lines typed under each item (Tally's additional description), exactly as typed. "DM-001 to DM-010" stays one line.

Stored bill (Tally database, collection chosen at import):

```
{ voucher_number, voucher_type, date: "YYYYMMDD", party_name, party_gstin, reference, financial_year, firm_name_from_file,
  source_file: "tally-connector", items: [{ name, quantity, rate, amount, serial_numbers: [..] }],
  company_key, guid, alter_id, cancelled, deleted_in_tally, seen_run, synced_at }
```

The first six fields and `items` are the old importer's shape. Indexes are made on first write: unique `(company_key, guid)` for connector bills, `(company_key, date)`, `voucher_number`, `items.serial_numbers`.

## Bills imported before (the XML importer)

Collections filled by `import_tally.py` keep working and stay searchable. When a company is imported into such a collection:

1. A connector bill that matches an old one (same number, type and date) **takes it over in place**, so no bill shows twice.
2. The old unique index on number, type and year is dropped, because Tally itself allows two bills with one number (and the connector identifies a bill by GUID). The importer's serial-number index is kept as it is.
3. Old bills **outside** the dates the connector has read (earlier years not open in Tally) stay as they are: they are the record for those years.
4. Old bills **inside** those dates that are not among Tally's sales bills are counted on the company's row. They are bills deleted or renumbered in Tally after the export, and vouchers the old importer took for bills by their name (it kept every type with "sale" in it, so also Sales Orders). *Remove them* deletes them; until then they still show in search.

Cut-over for a firm that has imported history:

1. Import the current year's company into the firm's existing collection. Compare the *Sales bills* count with Tally's own count of sales vouchers for the year.
2. Open each earlier year in Tally that is still available and import it into the same collection (it is read once).
3. For each, look at the count of old bills that are not among Tally's sales bills, spot-check a few of them in Tally, then *Remove them*.
4. Years that cannot be opened in Tally any more keep their old imported bills.
5. Stop running `import_tally.py` for that firm. (After step 1 it would add duplicates of bills, since the unique index it relied on is gone.)

## Contract with the connector

Pinned from `tally-connector/src/crm.js` and `sync.js` (1.26.0). Every request carries `Authorization: Bearer tly_…` and `User-Agent: tally-connector/<version>`.

| Request | Answer |
|---|---|
| `GET /api/integrations/tally/status` | The status below (the connector's `test` command). |
| `POST /api/integrations/tally/status` `{ companies: [{ name, guid, booksFrom, startingFrom, lastVoucherDate }], mode, machine }` or `{ tallyProblem }` | `{ groups: [], firms: [...], keys: [{ name, key }], instant: false, recentDeletions: { days: 120, everyMinutes: 30 }, lastSyncAt }`. Each firm: `guid` (our key), `name`, `altMstId`, `altVchId`, `lastSyncAt`, `lastFullSyncAt`, `imported`, `importRequested`, `syncRequested`, `fullSyncRequested`, `refreshRequested`, `archived`, `firm`, `year`, `importFrom`, and the bills-check and scan flags, always false. |
| `POST …/push` `{ kind: "start", company: { name, guid }, full: [kinds], voucherRange, recentRange, light, connectorVersion }` | `{ runId, firmGuid, groups: [], maxRecords: 500 }`. `409` when the company is not chosen for import. |
| `POST …/push` `{ kind, runId, records }` | `{ runId, kind, received, created, updated, skipped }`. `vouchers` and `voucherGuids` are used; `ledgers`, `balances`, `bills`, `stockItems`, `stockBalances`, `godowns`, `godownStock`, `company`, `partyBills` are counted and dropped. Any other kind: `400`. More than 500 records: `413`. |
| `POST …/push` `{ kind: "complete", runId, altMstId, altVchId, error? }` | `{ runId, firmGuid, status, deleted }`. With `error` the run is recorded as failed and no counter moves. |
| `POST …/push` `{ kind: "scan", … }` | Acknowledged; SmartCare never asks for a scan. |

Refusals the connector acts on: `401` (token unknown or revoked: it stops and says so), `429` and `5xx` (it tries again), anything else is logged with our `error` text.

Company keys are `name:<normalised name>`. Tally companies made by splitting a year share one Tally GUID, so the GUID cannot be the key; it is used only to notice a company renamed in Tally (same GUID, same year, old name gone), which keeps its key and its bills.

"Read again" is sent to the connector as an import request, not as its `refreshRequested`: the connector's refresh reads only vouchers altered since the last sync, an import reads them all.

## Where things live

| Part | File |
|---|---|
| Mapping, sales rule, company keys (pure functions) | `lib/tally/connector-map.ts` |
| Connections, tokens, runs, ingest, admin actions | `lib/services/tallyConnector.service.ts` |
| Token check, rate limit, module gate, body size | `lib/tally/connector-http.ts` |
| Connector endpoints | `app/api/integrations/tally/status/route.ts`, `…/push/route.ts` |
| Admin endpoints (`GET` state, `POST { action, key?, collection? }`) | `app/api/master-admin/firms/[id]/tally-connection/route.ts` (SaaS), `app/api/owner/settings/tally/connection/route.ts` (single-firm) |
| Screen | `components/tally/tally-connection-panel.tsx`, wording in `components/tally/connection-logic.ts` |
| Search | `app/api/tally/billing-data/route.ts` |
| Tests | `tests/lic/unit/tally-connector.test.ts` |

Main database: `tallyConnections` (one per firm: token hash, connector state, companies and their counters) and `tallySyncRuns` (one per run, removed after 45 days). They are in the main database so that every collection of the Tally database is a Tally firm.

Actions: `generate-token`, `revoke-token`, `import`, `stop`, `sync`, `refresh`, `remove-old-bills`, `remove-data`. Each writes an audit entry (`settings.update`, item `tally.connection`); the token is never written anywhere but shown once in the answer to `generate-token`.

## Safety

- The connector's endpoints accept only a connector token; a signed-in user's session is refused. They are behind the `tally-billing` module (route rule `/api/integrations/tally/**`), rate-limited per token (status 60 a minute, push 600 a minute) and limited to 5 MB a request.
- SaaS: a collection that another firm's connector writes to cannot be chosen, and a collection that holds anything but bills is refused. A connector can only start a run for a company of its own firm, and only push to its own runs.
- A company must be chosen in SmartCare before anything of it is stored, whatever the connector's own settings say.
- The web server in front of the app must let a 2 MB request through to `/api/integrations/tally/push` (the connector's batches are at most 2 MB), and the app's MongoDB user must be able to write to the Tally database.

## Checked how

- `tests/lic/unit/tally-connector.test.ts`: the mapping, both connector endpoints, the admin actions in both editions, the take-over of old bills, firm isolation and the search, against the test MongoDB.
- The connector's own `planSync`, `runSync` and CRM client (Quote Manager 1.26.0) were run against a local SmartCare with a stand-in for TallyPrime: first check-in, import of two years, an idle pass, changes (a serial corrected, a bill cancelled, one deleted, one new) picked up on Sync now, and Read again.
- Not yet checked: a real TallyPrime with the installed service. That is the first step of going live.

## Not done

- The connector still reads ledgers and stock from Tally for SmartCare, which SmartCare drops. A "vouchers only" switch in the connector (Quote Manager repository) would save that work on the Tally PC.
- Instant sync (the connector's 15-second mode) is off: bills arrive at the connector's normal pace, a few minutes after they are saved in Tally, or at once on *Sync now*.
