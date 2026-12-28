# Brand Warranty

Module M22, `brand-warranty`. A brand registers its products and the serial numbers it produced; anyone can then check a unit's warranty on the public page `/warranty`, or with **Check warranty** in any SmartCare dashboard.

## In short

- **Off until switched on.** The module is `optIn` in `lib/modules/registry.ts`: no plan template and no existing firm has it. The master admin turns it on under Firms > *Plan & access* > Modules > Brands. A brand that uses nothing else gets a firm account with only this module, and opens straight on it.
- **Always enforced.** `ENTITLEMENTS_ENFORCEMENT=shadow` lets firms keep what they had before; nobody had this. So `brandActor` and the public lookup check the module themselves, whatever the mode.
- **Its own data.** Nothing is shared with `companies` or `products` (the service catalogue). One firm can hold several brands.

## The warranty rule

`lib/brand-warranty/rule.ts`, one pure function used by both the brand's screens and the public page.

| Brand setting | Sale date known | Sale date not known |
|---|---|---|
| Starts on the **sale date** (default) | sale date + warranty months | manufacturing date + warranty months + extra months (default 3) |
| Starts on the **manufacturing date** | manufacturing date + warranty months | the same |

- The last day is covered. "Today" is the India day.
- **What was promised stays.** Warranty months, start rule and extra months are copied onto each serial when it is registered. Changing the product or brand affects only later entries.
- A **blocked** serial (stolen, scrapped, returned) gets no warranty; the customer is told to contact the brand.

## Entering serial numbers

Typed or scanned, as a range (`ZI-001` to `ZI-500`), from Excel or CSV, or numbered by the system. At most 5,000 at a time. *Check* shows what would be saved (new, entered twice, already registered, not usable) and writes nothing; *Save* writes all of it or none.

- A serial is unique within its brand, by its upper-case text (`serialKeyOf`). One registered before is never changed by a later entry.
- Excel: a column headed "Serial number", optionally "Sale date" (day/month/year). A long number that Excel stored as a number has lost digits and is refused.
- System numbering continues after the highest number in use, and never hands out a number twice, also when two people save at once.
- An entry made by mistake can be removed by the firm admin until one of its units has a sale date.

## Who can do what

| | Firm admin (and owner) | Employee with the Brand Warranty permission | Anyone |
|---|---|---|---|
| Brands, logo, removing entries and products | yes | no | no |
| Products, serial numbers, sale date, blocking | yes | yes | no |
| `/warranty` | yes | yes | yes |
| *Check warranty* in the dashboard | yes | yes | everyone signed in, of every firm |

## The public page

`/warranty`, or `/warranty?brand=<slug>&serial=<serial>` to open an answer directly (for a QR code). It shows brand, product, model, category, serial, status and dates. It never shows the firm, the batch, who entered it, or why a serial is blocked. The home page links to it only while at least one brand can be checked.

- 60 checks per address in 15 minutes.
- If the exact serial is not found, the same letters and digits with other dashes or spaces are accepted when that points at exactly one unit.
- A serial nobody registered is noted (serial, times, last time; no visitor data) and listed under *Unknown serials* for 180 days.

## In the dashboards

**Check warranty** is in the header of every dashboard: master admin, firm admin (also the owner's), employee, branch manager, engineer, service center and customer. It opens the same form over whatever is on screen.

- It covers every brand on the public page, whichever firm registered it. The person's own firm does not need the module, and an employee needs no permission for it.
- It shows exactly what the public page shows, nothing more.
- For checking many units: the brand stays chosen, the cursor starts in the serial box, and the next scan replaces the last number.
- It asks `/api/warranty/lookup` (sign-in required), limited to 300 checks per person in 15 minutes, so an office does not share the public page's limit.

Code: `components/brand-warranty/warranty-lookup.tsx` (form and answer, used by both), `warranty-check-button.tsx`, `lib/brand-warranty/lookup-http.ts`.

## Collections

All carry `firmId`; indexes are made on first use.

| Collection | Holds |
|---|---|
| `warrantyBrands` | name (unique in the install), slug, logo, support contact, start rule, extra months, shown or hidden |
| `warrantyProducts` | name, model (unique in the brand), category, warranty months |
| `warrantyBatches` | one entry: product, manufacturing date, terms, how it was entered, by whom |
| `warrantySerials` | one unit: serial (unique in the brand), dates, terms, status, last 50 changes with who made them |
| `warrantyCounters` | next number of each generated series |
| `warrantyMisses` | unknown serials checked on the public page |

## Not built yet

The warranty shown on a service job, replacement units that keep the original warranty, and mobile app screens.

Not planned (decided 28 December 2026): sale dates entered by dealers or customers, and label printing.

Tests: `tests/lic/unit/brand-warranty.test.ts`.
