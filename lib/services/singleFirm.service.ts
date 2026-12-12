// lib/services/singleFirm.service.ts
// The implicit firm of a single-firm install (docs/ARCHITECTURE.md P2.9.2): public pages and sign-up have no firm picker,
// they use the one `firms` document the setup wizard created.

import type { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";

export interface InstallFirm {
    _id: ObjectId;
    name: string;
    address?: string;
}

/** The install's firm: the oldest non-service-center firm. `null` before the wizard has created it. */
export async function getInstallFirm(): Promise<InstallFirm | null> {
    const { db } = await connectToDatabase();
    const firm = await db.collection("firms").find({ type: { $ne: "service-center" } }).sort({ _id: 1 }).limit(1).next();
    return firm ? { _id: firm._id, name: firm.name, address: firm.address } : null;
}

/** 404 `EDITION_NOT_AVAILABLE`, the answer for something that does not exist in this edition. */
export function editionNotAvailable(): HttpError {
    return new HttpError("Not found.", 404, { code: "EDITION_NOT_AVAILABLE" });
}
