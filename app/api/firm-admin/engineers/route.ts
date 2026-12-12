import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { withLimitSlot } from "@/lib/entitlements/limits";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { engineerScope, resolveActorBranch } from "@/lib/services/onSiteBranch.service";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";

export const GET = withAuth(async (request, token) => {
    try {
        const { db } = await connectToDatabase();
        const firmId = new ObjectId(token.firmId as string);

        // Firm staff see every engineer (the firm's own and each center's); a center's manager sees only theirs.
        // ?branchId=<id> narrows it to one center, ?branchId=none to the firm's own engineers.
        const filter: Record<string, any> = engineerScope(token);
        const branchParam = new URL(request.url).searchParams.get("branchId");
        if (token.role !== "branchManager" && branchParam) {
            if (branchParam === "none") filter.branchId = null;
            else if (ObjectId.isValid(branchParam)) filter.branchId = new ObjectId(branchParam);
        }

        const engineers = await db.collection('users')
            .find(filter)
            .project({ password: 0 }) // Do not send passwords to the frontend
            .sort({ createdAt: -1 })
            .toArray();

        // Active job count per engineer, so dispatchers can see workload before
        // assigning — without this, assignment is a guess based on name alone.
        const workloadCounts = await db.collection('onSiteRequests').aggregate([
            {
                $match: {
                    firmId,
                    status: { $nin: ['closed', 'cancelled'] },
                    assignedEngineerId: { $in: engineers.map((e) => e._id) },
                },
            },
            { $group: { _id: '$assignedEngineerId', count: { $sum: 1 } } },
        ]).toArray();
        const workloadByEngineerId = new Map(workloadCounts.map((w) => [w._id.toString(), w.count]));

        const branchIds = [...new Set(engineers.map((e) => e.branchId?.toString()).filter(Boolean))].map((id) => new ObjectId(id as string));
        const branches = branchIds.length
            ? await db.collection('onSiteBranches').find({ _id: { $in: branchIds } }, { projection: { name: 1 } }).toArray()
            : [];
        const branchNames = new Map(branches.map((b) => [b._id.toString(), b.name as string]));

        const engineersWithWorkload = engineers.map((engineer) => ({
            ...engineer,
            branchId: engineer.branchId ? engineer.branchId.toString() : null,
            branchName: engineer.branchId ? branchNames.get(engineer.branchId.toString()) ?? null : null,
            activeJobCount: workloadByEngineerId.get(engineer._id.toString()) || 0,
        }));

        return NextResponse.json(engineersWithWorkload);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'branchManager'], 'on-site');

export const POST = withAuth(async (request, token) => {
    try {
        const body = await request.json();
        const { db } = await connectToDatabase();

        // 1. Check if phone/email is already registered across the system
        const existingUser = await db.collection('users').findOne({
            $or: [
                { phone: body.phone },
                { email: body.email ? body.email : "NON_EXISTENT_EMAIL_DUMMY" }
            ]
        });

        if (existingUser) {
            return NextResponse.json({ error: "A user with this phone or email already exists." }, { status: 400 });
        }

        // A center's manager can only add engineers to their own center; the firm admin may pick one (or none).
        let branchId: ObjectId | null = null;
        if (token.role === 'branchManager' || body.branchId) {
            const branch = await resolveActorBranch(db, token, body.branchId, { requireActive: true });
            branchId = branch._id;
        }

        // 2. Hash Password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(body.password, salt);

        // 3. Create Engineer Account
        const newEngineer = {
            name: body.name,
            phone: body.phone,
            email: body.email || null,
            password: hashedPassword,
            role: 'engineer',
            firmId: new ObjectId(token.firmId as string),
            branchId,
            status: 'active',
            address: body.address || "",
            area: body.area || "",
            pincode: body.pincode || "",
            // Whitelisted to just this one elevation flag — this endpoint is engineer
            // account management, not general permission management.
            permissions: Array.isArray(body.permissions) && body.permissions.includes('on-site-create') ? ['on-site-create'] : [],
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result = await withLimitSlot(token.firmId as string, 'engineers', 1, () => db.collection('users').insertOne(newEngineer));

        return NextResponse.json({ success: true, id: result.insertedId });
    } catch (error: any) {
        if (error instanceof HttpError) return errorResponse(error);
        if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
        if (error instanceof OnSiteFlowError) return NextResponse.json({ error: error.message }, { status: 400 });
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'branchManager']);
