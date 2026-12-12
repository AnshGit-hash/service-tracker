import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Transaction } from "@/lib/models/transaction.model";
import { generateSubscriptionReceipt } from "@/lib/pdf-utils";
import { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { setFirmExpiryFromInstant } from "@/lib/services/firmAccess.service";

// --- GET Handler: Fetch Transactions for a Firm ---
const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { searchParams } = new URL(request.url);
        const firmId = searchParams.get('firmId');

        if (!firmId) {
            return NextResponse.json({ error: "firmId is required" }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        const transactions = await db.collection<Transaction>('transactions')
            .find({ firmId: new ObjectId(firmId) })
            .sort({ createdAt: -1 }) // Newest first
            .toArray();

        return NextResponse.json(transactions, { status: 200 });

    } catch (error: any) {
        console.error("Error fetching transactions:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
};

// --- POST Handler: Record New Transaction ---
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { firmId, amount, paymentMode, bankTransactionId, durationMonths } = await request.json();

        if (!firmId || !amount || !paymentMode || !durationMonths) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        // 1. Get Firm Details
        const firm = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
        if (!firm) {
            return NextResponse.json({ error: "Firm not found" }, { status: 404 });
        }

        // 2. Calculate New Expiry
        let newExpiryDate: Date;
        const currentExpiry = firm.subscriptionExpiryDate ? new Date(firm.subscriptionExpiryDate) : new Date();
        
        // If expired or null, start from today. If active, add to current expiry.
        if (currentExpiry < new Date()) {
            newExpiryDate = new Date();
        } else {
            newExpiryDate = new Date(currentExpiry);
        }
        newExpiryDate.setMonth(newExpiryDate.getMonth() + parseInt(durationMonths));

        // 3. Create Transaction Object
        const systemTransactionId = `TXN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        
        const newTransaction: Transaction = {
            firmId: new ObjectId(firmId),
            amount: parseFloat(amount),
            currency: 'INR',
            paymentMode,
            bankTransactionId: bankTransactionId || null,
            systemTransactionId,
            type: 'subscription_payment',
            status: 'success',
            createdAt: new Date(),
            createdByUserId: new ObjectId(token.id),
            durationMonths: parseInt(durationMonths)
        };

        // 4. Generate Receipt PDF
        const receiptUrl = await generateSubscriptionReceipt(newTransaction, firm, token.name);
        newTransaction.receiptUrl = receiptUrl;

        // 5. Insert Transaction
        await db.collection('transactions').insertOne(newTransaction);

        // 6. Extend the expiry through the same path as `PUT …/access`: audited, and no user is changed.
        await setFirmExpiryFromInstant(firmId, newExpiryDate, auditContextFrom(request, token), `Payment ${systemTransactionId}`);

        return NextResponse.json({ success: true, message: "Payment recorded successfully", receiptUrl }, { status: 200 });

    } catch (error: any) {
        console.error("Error recording transaction:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
export const POST = withAuth(postHandler, ['masterAdmin']);