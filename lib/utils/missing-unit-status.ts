// lib/utils/missing-unit-status.ts
// Some older units were stored with no status (an earlier Edit RMA dropped it). The status rules refuse a unit
// whose status they cannot read, so it is worked out from the unit's history. Pure: no database.

import { normalizeSerial } from "@/lib/utils";
import { isLiveUpdate } from "@/lib/utils/service-charges";
import { isServiceStatus } from "@/lib/utils/service-status-rules";
import type { ServiceStatus } from "@/lib/models/serviceRequest.model";

/** Nothing is stored. A value that is stored but is not a status is left alone: it is not ours to guess. */
export const isStatusMissing = (status: unknown) => status === undefined || status === null || status === "";

type Unit = { serialNumber?: unknown; status?: unknown };

/** What the unit's newest history entry that still counts says, else "in for service". */
function statusFromHistory(statusUpdates: unknown, serialNumber: unknown): ServiceStatus {
  const key = normalizeSerial(serialNumber);
  let found: { status: ServiceStatus; time: number } | null = null;
  for (const update of Array.isArray(statusUpdates) ? statusUpdates : []) {
    if (!key || !isServiceStatus(update?.status) || !isLiveUpdate(update) || normalizeSerial(update.details?.item) !== key) continue;
    const time = new Date(update.updatedAt).getTime() || 0;
    // Entries saved together share a time: the one written later is the newer one.
    if (!found || time >= found.time) found = { status: update.status, time };
  }
  return found?.status ?? "in_for_service";
}

/** The service request with a status on every unit. The same object when none is missing. */
export function withUnitStatuses<T>(request: T): T {
  const { servicedProducts, statusUpdates } = (request ?? {}) as { servicedProducts?: Array<{ items?: Unit[] }>; statusUpdates?: unknown };
  if (!Array.isArray(servicedProducts)) return request;
  if (!servicedProducts.some((product) => (product?.items ?? []).some((unit) => isStatusMissing(unit.status)))) return request;
  return {
    ...request,
    servicedProducts: servicedProducts.map((product) => ({
      ...product,
      items: (product.items ?? []).map((unit) => (isStatusMissing(unit.status) ? { ...unit, status: statusFromHistory(statusUpdates, unit.serialNumber) } : unit)),
    })),
  };
}
