import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Transaction, type PaymentMode } from "@/lib/models/transaction.model";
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

const MAX_PAYMENT_MODE_LENGTH = 40;
const MAX_DURATION_MONTHS = 120;

const refuse = (error: string) => NextResponse.json({ error }, { status: 400 });

/** The month count to add, or null when it is not a whole number from 1 to 120. */
const parseMonths = (value: unknown): number | null => {
    const months = Number(value);
    return Number.isInteger(months) && months >= 1 && months <= MAX_DURATION_MONTHS ? months : null;
};

/** The payment mode as plain text, trimmed (1 to 40 characters, no control characters), or null. Any such word is kept, as at 5b961a6. */
const parsePaymentMode = (value: unknown): PaymentMode | null => {
    const mode = typeof value === 'string' ? value.trim() : '';
    return mode.length >= 1 && mode.length <= MAX_PAYMENT_MODE_LENGTH && !/[\u0000-\u001f\u007f]/.test(mode) ? mode : null;
};

/** Start from today when the firm has no usable end date or it has passed; otherwise add to the current end date. */
function extendedExpiry(stored: unknown, months: number): Date {
    const now = new Date();
    const current = stored ? new Date(stored as string) : now;
    const start = Number.isNaN(current.getTime()) || current < now ? now : current;
    const result = new Date(start);
    result.setMonth(result.getMonth() + months);
    return result;
}

// --- POST Handler: Record New Transaction ---
// Everything that can be checked is checked first. The payment record, the new end date and the audit entry are then written
// in one database transaction (a failure leaves no payment behind; only the receipt file may remain). Any firm type may pay;
// a service center's date never locks it out and no user is changed (setFirmExpiry).
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { firmId, amount, paymentMode, bankTransactionId, durationMonths } = await request.json();

        if (!firmId || !amount || !paymentMode || !durationMonths) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }
        const paid = Number(amount);
        const months = parseMonths(durationMonths);
        if (!Number.isFinite(paid) || paid <= 0) return refuse("Amount must be a number above 0.");
        if (months === null) return refuse(`Duration must be a whole number of months from 1 to ${MAX_DURATION_MONTHS}.`);
        const mode = parsePaymentMode(paymentMode);
        if (mode === null) return refuse(`Payment mode must be plain text of 1 to ${MAX_PAYMENT_MODE_LENGTH} characters.`);
        if (typeof firmId !== 'string' || !ObjectId.isValid(firmId) || !ObjectId.isValid(token.id)) return refuse("Invalid firm.");

        const { db } = await connectToDatabase();

        // 1. Get Firm Details
        const firm = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
        if (!firm) {
            return NextResponse.json({ error: "Firm not found" }, { status: 404 });
        }

        // 2. Calculate New Expiry
        const newExpiryDate = extendedExpiry(firm.subscriptionExpiryDate, months);

        // 3. Create Transaction Object
        const systemTransactionId = `TXN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

        const newTransaction: Transaction = {
            firmId: new ObjectId(firmId),
            amount: paid,
            currency: 'INR',
            paymentMode: mode,
            bankTransactionId: bankTransactionId || null,
            systemTransactionId,
            type: 'subscription_payment',
            status: 'success',
            createdAt: new Date(),
            createdByUserId: new ObjectId(token.id),
            durationMonths: months
        };

        // 4. Generate Receipt PDF (a file left behind by a failed write below is harmless)
        const receiptUrl = await generateSubscriptionReceipt(newTransaction, firm, token.name);
        newTransaction.receiptUrl = receiptUrl;

        // 5. Record the payment and extend the expiry through the same path as `PUT …/access`, in one transaction.
        await setFirmExpiryFromInstant(firmId, newExpiryDate, auditContextFrom(request, token), `Payment ${systemTransactionId}`, {
            allowServiceCenter: true,
            alsoInTransaction: async (session) => { await db.collection('transactions').insertOne(newTransaction, { session }); },
        });

        return NextResponse.json({ success: true, message: "Payment recorded successfully", receiptUrl }, { status: 200 });

    } catch (error: any) {
        console.error("Error recording transaction:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
export const POST = withAuth(postHandler, ['masterAdmin']);