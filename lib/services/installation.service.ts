import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { DecodedToken } from "@/lib/models/user.model";
import {
    Installation,
    InstallationStatus,
    InstallationEngineerAssignment,
    InstalledItem,
    INSTALLATION_WARRANTY_MONTHS,
} from "@/lib/models/installation.model";
import { computeInWarranty } from "@/lib/utils";

type InstallationActor = Pick<DecodedToken, "id" | "role" | "firmId" | "name">;

type PaymentMode = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque' | 'other';
const ALLOWED_PAYMENT_MODES: PaymentMode[] = ["cash", "upi", "card", "bank_transfer", "cheque", "other"];

async function getNextInstallationCode(firmId: string): Promise<string> {
    const { db } = await connectToDatabase();
    const year = new Date().getFullYear();
    const counterId = `installation:${firmId}:${year}`;
    const counters = db.collection<{ _id: string; sequenceValue: number }>("counters");
    const counter = await counters.findOneAndUpdate(
        { _id: counterId },
        {
            $inc: { sequenceValue: 1 },
            $setOnInsert: { createdAt: new Date() },
            $set: { updatedAt: new Date() },
        },
        { upsert: true, returnDocument: "after" }
    );
    const sequenceValue = counter?.sequenceValue ?? 1;
    return `INS-${year}-${String(sequenceValue).padStart(4, "0")}`;
}

function assertAllowedStatusTransition(currentStatus: InstallationStatus, newStatus: InstallationStatus) {
    const allowedTransitions: Partial<Record<InstallationStatus, InstallationStatus[]>> = {
        scheduled: ["assigned", "cancelled"],
        assigned: ["in_progress", "cancelled"],
        in_progress: ["completed", "cancelled"],
    };
    const nextStatuses = allowedTransitions[currentStatus] || [];
    if (!nextStatuses.includes(newStatus)) {
        throw new Error(`Invalid status transition from ${currentStatus} to ${newStatus}.`);
    }
}

async function getAuthorizedInstallation(installationId: string, actor: InstallationActor): Promise<Installation> {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }
    const { db } = await connectToDatabase();
    const installation = await db.collection<Installation>("installations").findOne({
        _id: new ObjectId(installationId),
        firmId: new ObjectId(actor.firmId),
    });
    if (!installation) {
        throw new Error("Installation not found or access denied.");
    }
    if (actor.role === "engineer") {
        const isAssigned = installation.assignedEngineers.some((e) => e.engineerId.toString() === actor.id);
        if (!isAssigned) {
            throw new Error("This installation is not assigned to you.");
        }
    }
    return installation;
}

export async function getInstallationsForActor(actor: InstallationActor) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }
    const { db } = await connectToDatabase();
    const match: any = { firmId: new ObjectId(actor.firmId) };
    if (actor.role === "engineer") {
        match["assignedEngineers.engineerId"] = new ObjectId(actor.id);
    }
    return db.collection<Installation>("installations")
        .find(match)
        .sort({ createdAt: -1 })
        .toArray();
}

export async function createInstallation(actor: InstallationActor, body: any) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }
    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new Error("Customer name, phone, and address are required.");
    }

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);
    const installationCode = await getNextInstallationCode(actor.firmId);

    const newInstallation: Omit<Installation, "_id"> = {
        firmId: firmObjectId,
        installationCode,
        customerDetails: {
            name: body.customerDetails.name,
            phone: body.customerDetails.phone,
            alternatePhone: body.customerDetails.alternatePhone || "",
            address: body.customerDetails.address,
            pincode: body.customerDetails.pincode || "",
        },
        assignedEngineers: [],
        billUrl: null,
        items: [],
        installationDate: null,
        warrantyMonths: INSTALLATION_WARRANTY_MONTHS,
        totalCharge: body.totalCharge ? Number(body.totalCharge) : undefined,
        payments: [],
        status: "scheduled",
        logs: [{
            status: "scheduled",
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(actor.id),
            notes: "Installation request created.",
        }],
        completionReportUrl: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(actor.id),
    };

    const result = await db.collection("installations").insertOne(newInstallation);
    return { id: result.insertedId, installationCode };
}

export async function updateInstallationDetails(installationId: string, actor: InstallationActor, body: any) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }
    const { db } = await connectToDatabase();
    const installation = await db.collection<Installation>("installations").findOne({
        _id: new ObjectId(installationId),
        firmId: new ObjectId(actor.firmId),
    });
    if (!installation) throw new Error("Installation not found.");
    if (installation.status === "completed" || installation.status === "cancelled") {
        throw new Error("Completed installations cannot be edited.");
    }
    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new Error("Customer name, phone, and address are required.");
    }

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: {
                customerDetails: {
                    name: body.customerDetails.name,
                    phone: body.customerDetails.phone,
                    alternatePhone: body.customerDetails.alternatePhone || "",
                    address: body.customerDetails.address,
                    pincode: body.customerDetails.pincode || "",
                },
                updatedAt: new Date(),
            },
            $push: {
                logs: {
                    status: installation.status,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: "Installation details edited.",
                },
            },
        }
    );

    return true;
}

export async function assignEngineersToInstallation(
    installationId: string,
    actor: InstallationActor,
    engineerIds: string[]
) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }
    if (!Array.isArray(engineerIds) || engineerIds.length === 0) {
        throw new Error("Select at least one engineer.");
    }
    if (engineerIds.length > 2) {
        throw new Error("At most 2 engineers can be assigned to an installation.");
    }

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);

    const installation = await db.collection<Installation>("installations").findOne({
        _id: new ObjectId(installationId),
        firmId: firmObjectId,
    });
    if (!installation) throw new Error("Installation not found.");
    if (installation.status === "completed" || installation.status === "cancelled") {
        throw new Error("This installation is already finished.");
    }

    const engineers = await db.collection("users").find({
        _id: { $in: engineerIds.map((id) => new ObjectId(id)) },
        role: "engineer",
        firmId: firmObjectId,
        status: "active",
    }).toArray();

    if (engineers.length !== engineerIds.length) {
        throw new Error("One or more selected engineers are invalid.");
    }

    const assignedEngineers: InstallationEngineerAssignment[] = engineers.map((eng) => ({
        engineerId: eng._id,
        engineerName: eng.name,
        engineerPhone: eng.phone,
    }));

    const nextStatus: InstallationStatus = "assigned";

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: {
                assignedEngineers,
                status: nextStatus,
                updatedAt: new Date(),
            },
            $push: {
                logs: {
                    status: nextStatus,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Assigned to ${assignedEngineers.map((e) => e.engineerName).join(" & ")}.`,
                },
            },
        }
    );

    return { assignedEngineers };
}

export async function updateInstallationStatus(
    installationId: string,
    actor: InstallationActor,
    newStatus: InstallationStatus,
    notes?: string
) {
    const { db } = await connectToDatabase();
    const installation = await getAuthorizedInstallation(installationId, actor);

    if (installation.status === "completed" || installation.status === "cancelled") {
        throw new Error("This installation is already finished.");
    }
    if (newStatus === "completed") {
        throw new Error("Use the complete-installation flow to mark this finished.");
    }

    assertAllowedStatusTransition(installation.status, newStatus);

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: { status: newStatus, updatedAt: new Date() },
            $push: {
                logs: {
                    status: newStatus,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: notes || "",
                },
            },
        }
    );

    return true;
}

export async function uploadInstallationBill(installationId: string, actor: InstallationActor, billUrl: string) {
    const { db } = await connectToDatabase();
    const installation = await getAuthorizedInstallation(installationId, actor);

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: { billUrl, updatedAt: new Date() },
            $push: {
                logs: {
                    status: installation.status,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: "Bill uploaded.",
                },
            },
        }
    );

    return { billUrl };
}

export async function recordInstallationItems(installationId: string, actor: InstallationActor, items: InstalledItem[]) {
    if (!Array.isArray(items)) {
        throw new Error("Items must be a list.");
    }
    const cleanedItems = items
        .map((item) => ({
            productName: String(item.productName || "").trim(),
            model: item.model ? String(item.model).trim() : undefined,
            serialNumber: String(item.serialNumber || "").trim(),
            notes: item.notes ? String(item.notes).trim() : undefined,
        }))
        .filter((item) => item.productName && item.serialNumber);

    if (cleanedItems.length === 0) {
        throw new Error("Add at least one item with a product name and serial number.");
    }

    const { db } = await connectToDatabase();
    const installation = await getAuthorizedInstallation(installationId, actor);

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: { items: cleanedItems, updatedAt: new Date() },
            $push: {
                logs: {
                    status: installation.status,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Recorded ${cleanedItems.length} installed item(s).`,
                },
            },
        }
    );

    return { items: cleanedItems };
}

export async function recordInstallationPayment(
    installationId: string,
    actor: InstallationActor,
    data: { amount: number; paymentMode: PaymentMode; paymentReference?: string; notes?: string }
) {
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Payment amount must be greater than zero.");
    }
    if (!ALLOWED_PAYMENT_MODES.includes(data.paymentMode)) {
        throw new Error("Invalid payment mode.");
    }

    const { db } = await connectToDatabase();
    const installation = await getAuthorizedInstallation(installationId, actor);

    const payment = {
        _id: new ObjectId(),
        amount,
        paymentMode: data.paymentMode,
        paymentReference: data.paymentReference?.trim() || undefined,
        notes: data.notes?.trim() || undefined,
        collectedAt: new Date(),
        collectedByUserId: new ObjectId(actor.id),
        collectedByName: actor.name,
    };

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $push: { payments: payment },
            $set: { updatedAt: new Date() },
        }
    );

    const updated = await db.collection<Installation>("installations").findOne({ _id: installation._id });
    const totalCollected = (updated?.payments || []).reduce((sum, p) => sum + p.amount, 0);
    return { payment, totalCollected };
}

export async function completeInstallation(installationId: string, actor: InstallationActor, installationDate?: string) {
    const { db } = await connectToDatabase();
    const installation = await getAuthorizedInstallation(installationId, actor);

    if (installation.status === "completed" || installation.status === "cancelled") {
        throw new Error("This installation is already finished.");
    }
    if (installation.items.length === 0) {
        throw new Error("Record at least one installed item before completing.");
    }

    // Never overwrite an already-recorded date — the warranty clock, once started,
    // must stay put even if this endpoint is called again (e.g. a retry).
    const finalDate = installation.installationDate || (installationDate ? new Date(installationDate) : new Date());

    await db.collection<Installation>("installations").updateOne(
        { _id: installation._id },
        {
            $set: {
                status: "completed",
                installationDate: finalDate,
                updatedAt: new Date(),
            },
            $push: {
                logs: {
                    status: "completed",
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: "Installation completed.",
                },
            },
        }
    );

    return { installationDate: finalDate };
}

export interface InstallationLineageResult {
    installed: boolean;
    installationCode?: string;
    installationDate?: Date | null;
    warrantyMonths?: number;
    inWarranty?: boolean;
}

/** Mirrors findReplacementLineage's read shape, but for the separate 3-year
 * installation warranty — never confused with a product's own purchase-date
 * warranty. Only completed installations (with a stamped installationDate)
 * count, since that's the only point the warranty clock has actually started. */
export async function findInstallationLineage(firmId: string, serialNumber: string): Promise<InstallationLineageResult> {
    const serial = String(serialNumber || "").trim();
    if (!serial) return { installed: false };

    const { db } = await connectToDatabase();
    const installation = await db.collection<Installation>("installations").findOne({
        firmId: new ObjectId(firmId),
        "items.serialNumber": serial,
        installationDate: { $ne: null },
    });

    if (!installation) return { installed: false };

    return {
        installed: true,
        installationCode: installation.installationCode,
        installationDate: installation.installationDate,
        warrantyMonths: installation.warrantyMonths,
        inWarranty: computeInWarranty(installation.installationDate, installation.warrantyMonths),
    };
}
