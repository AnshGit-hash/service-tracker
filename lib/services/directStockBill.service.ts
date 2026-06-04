import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { DirectStockBill, DirectStockBillDisplay, DirectStockBillPaymentMode } from "@/lib/models/directStockBill.model";
import { ReplacementStockItem } from "@/lib/models/replacementStock.model";
import { Firm } from "@/lib/models/firm.model";
import { generateDirectStockBillInvoice } from "@/lib/pdf-utils";
import { notifyDirectStockBill } from "@/lib/whatsapp-utils";

export interface CreateDirectStockBillInput {
    stockItemId: string;
    customerName: string;
    customerPhone: string;
    alternatePhone?: string;
    customerAddress?: string;
    customerGstNumber?: string;
    billDate?: string;
    unitPrice: number;
    discount?: number;
    taxPercent?: number;
    roundOff?: number;
    paymentMode: DirectStockBillPaymentMode;
    paymentReference?: string;
    notes?: string;
}

const cleanText = (value?: string | null) => String(value || "").trim();

const normalizePhone = (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) {
        throw new Error("Please enter a valid customer WhatsApp number.");
    }
    return digits;
};

async function generateBillNumber(db: any, firmId: string) {
    const year = new Date().getFullYear();
    const prefix = `DSB-${year}-`;
    const count = await db.collection("directStockBills").countDocuments({
        firmId: new ObjectId(firmId),
        billNumber: { $regex: `^${prefix}` }
    });
    return `${prefix}${String(count + 1).padStart(4, "0")}`;
}

export async function createDirectStockBill(
    firmId: string,
    userId: string,
    userName: string,
    input: CreateDirectStockBillInput
): Promise<DirectStockBill> {
    if (!ObjectId.isValid(input.stockItemId)) {
        throw new Error("Invalid stock item selected.");
    }

    const customerName = cleanText(input.customerName);
    const customerPhone = normalizePhone(input.customerPhone);
    if (!customerName) {
        throw new Error("Customer name is required.");
    }

    const unitPrice = Number(input.unitPrice);
    const discount = Number(input.discount || 0);
    const taxPercent = Number(input.taxPercent || 0);
    const roundOff = Number(input.roundOff || 0);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error("Unit price must be a valid amount.");
    }
    if (!Number.isFinite(discount) || discount < 0) {
        throw new Error("Discount cannot be negative.");
    }
    if (!Number.isFinite(taxPercent) || taxPercent < 0) {
        throw new Error("Tax percent cannot be negative.");
    }
    if (!Number.isFinite(roundOff)) {
        throw new Error("Round off must be a valid amount.");
    }

    const subtotal = unitPrice;
    const taxableAmount = Math.max(subtotal - discount, 0);
    const taxAmount = Number(((taxableAmount * taxPercent) / 100).toFixed(2));
    const totalAmount = Number((taxableAmount + taxAmount + roundOff).toFixed(2));

    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>("replacementStock");
    const billsCollection = db.collection<DirectStockBill>("directStockBills");

    const stockItem = await stockCollection.findOne({
        _id: new ObjectId(input.stockItemId),
        firmId: new ObjectId(firmId),
        status: "available"
    });

    if (!stockItem) {
        throw new Error("Selected stock item is not available or does not belong to this firm.");
    }

    const firm = await db.collection<Firm>("firms").findOne({ _id: new ObjectId(firmId) });
    if (!firm) {
        throw new Error("Firm details could not be found.");
    }

    const billNumber = await generateBillNumber(db, firmId);
    const billDate = input.billDate ? new Date(input.billDate) : new Date();
    if (Number.isNaN(billDate.getTime())) {
        throw new Error("Bill date is invalid.");
    }

    const bill: Omit<DirectStockBill, "_id"> = {
        firmId: new ObjectId(firmId),
        stockItemId: stockItem._id,
        productId: stockItem.productId,
        productName: stockItem.productName,
        modelNo: stockItem.modelNo,
        companyName: stockItem.companyName,
        serialNumber: stockItem.serialNumber,
        billNumber,
        customer: {
            name: customerName,
            phone: customerPhone,
            alternatePhone: cleanText(input.alternatePhone) || null,
            address: cleanText(input.customerAddress) || null,
            gstNumber: cleanText(input.customerGstNumber) || null,
        },
        billing: {
            billDate,
            quantity: 1,
            unitPrice,
            discount,
            taxPercent,
            taxAmount,
            roundOff,
            totalAmount,
            paymentMode: input.paymentMode,
            paymentReference: cleanText(input.paymentReference) || null,
            notes: cleanText(input.notes) || null,
        },
        invoiceUrl: null,
        whatsappSentAt: null,
        createdAt: new Date(),
        createdByUserId: new ObjectId(userId),
        createdByName: userName || "Unknown User",
    };

    const insertResult = await billsCollection.insertOne(bill as DirectStockBill);
    const createdBill: DirectStockBill = { ...bill, _id: insertResult.insertedId };

    const stockUpdate = await stockCollection.updateOne(
        {
            _id: stockItem._id,
            firmId: new ObjectId(firmId),
            status: "available"
        },
        {
            $set: {
                status: "used",
                usedAt: new Date(),
                directStockBillId: insertResult.insertedId,
                usedByCustomerName: customerName
            }
        }
    );

    if (stockUpdate.modifiedCount === 0) {
        await billsCollection.deleteOne({ _id: insertResult.insertedId });
        throw new Error("Stock item was already used before billing could be completed.");
    }

    const invoiceUrl = await generateDirectStockBillInvoice(firm, createdBill);
    await billsCollection.updateOne(
        { _id: insertResult.insertedId },
        { $set: { invoiceUrl } }
    );
    createdBill.invoiceUrl = invoiceUrl;

    if (firm.enableWhatsApp) {
        const sent = await notifyDirectStockBill(customerPhone, customerName, billNumber, invoiceUrl);
        if (sent) {
            const sentAt = new Date();
            await billsCollection.updateOne(
                { _id: insertResult.insertedId },
                { $set: { whatsappSentAt: sentAt } }
            );
            createdBill.whatsappSentAt = sentAt;
        }
    }

    return createdBill;
}

export async function getDirectStockBillsForFirm(firmId: string): Promise<DirectStockBillDisplay[]> {
    const { db } = await connectToDatabase();
    const bills = await db.collection<DirectStockBill>("directStockBills")
        .find({ firmId: new ObjectId(firmId) })
        .sort({ createdAt: -1 })
        .toArray();

    return bills.map((bill) => ({
        id: bill._id.toString(),
        billNumber: bill.billNumber,
        customerName: bill.customer.name,
        customerPhone: bill.customer.phone,
        productName: bill.productName,
        modelNo: bill.modelNo,
        serialNumber: bill.serialNumber,
        totalAmount: bill.billing.totalAmount,
        paymentMode: bill.billing.paymentMode,
        invoiceUrl: bill.invoiceUrl || null,
        createdAt: bill.createdAt.toISOString(),
        createdByName: bill.createdByName,
    }));
}
