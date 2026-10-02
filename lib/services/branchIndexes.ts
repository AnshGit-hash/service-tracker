import type { Db } from "mongodb";

let ready: Promise<void> | null = null;

/** Indexes the on-site service center collections rely on. Cheap and idempotent; created once per process. */
export async function ensureBranchIndexes(db: Db) {
    if (!ready) {
        ready = (async () => {
            await db.collection("onSiteBranches").createIndex({ firmId: 1, status: 1 });
            await db.collection("branchParts").createIndex({ branchId: 1, nameKey: 1 }, { unique: true });
            await db.collection("branchUnits").createIndex({ firmId: 1, serialNumber: 1 });
            await db.collection("branchUnits").createIndex({ branchId: 1, status: 1 });
            await db.collection("branchStockMovements").createIndex({ branchId: 1, createdAt: -1 });
            await db.collection("branchTransfers").createIndex({ firmId: 1, branchId: 1, createdAt: -1 });
            await db.collection("branchTransfers").createIndex({ firmId: 1, transferNo: 1 }, { unique: true });
            await db.collection("onSiteRequests").createIndex({ firmId: 1, branchId: 1, status: 1 });
            await db.collection("users").createIndex({ firmId: 1, branchId: 1, role: 1 });
        })().catch((err) => {
            ready = null;
            console.error("Could not ensure on-site service center indexes:", err);
        });
    }
    await ready;
}
