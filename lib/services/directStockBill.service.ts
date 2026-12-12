import { canSendFirmWhatsApp } from "@/lib/entitlements/firm-checks";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { DirectStockBill, DirectStockBillDisplay, DirectStockBillDetail, DirectStockBillPaymentMode, UpdateDirectStockBillInput } from "@/lib/models/directStockBill.model";
import { ReplacementStockItem } from "@/lib/models/replacementStock.model";
import { Firm } from "@/lib/models/firm.model";
import { generateDirectStockBillInvoice } from "@/lib/pdf-utils";
import { notifyDirectStockBill } from "@/lib/whatsapp-utils";
import { notifyDirectStockBillCreated } from "@/lib/services/notification-events";
import { deleteFile } from "@/lib/services/upload.service";
import { markNewSale, unlink, updateNewSaleDate } from "@/lib/services/serialAnchor.service";
import { localPhoneDigits } from "@/lib/utils/phone";

const saleRef = (billId: ObjectId) => `bill:${billId}`;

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

function calculateBillingAmounts(unitPrice: number, discount: number, taxPercent: number, roundOff: number) {
    const subtotal = unitPrice;
    const taxableAmount = Math.max(subtotal - discount, 0);
    const taxAmount = Number(((taxableAmount * taxPercent) / 100).toFixed(2));
    const totalAmount = Number((taxableAmount + taxAmount + roundOff).toFixed(2));
    return { taxAmount, totalAmount };
}

async function generateBillNumber(db: any, firmId: string) {
    const year = new Date().getFullYear();
    const prefix = `DSB-${year}-`;
    const count = await db.collection("directStockBills").countDocuments({
        firmId: new ObjectId(firmId),
        billNumber: { $regex: `^${prefix}` }
    });
    return `${prefix}${String(count + 1).padStart(4, "0")}`;
}

function mapBillToDetail(bill: DirectStockBill): DirectStockBillDetail {
    return {
        id: bill._id.toString(),
        stockItemId: bill.stockItemId.toString(),
        billNumber: bill.billNumber,
        customerName: bill.customer.name,
        customerPhone: bill.customer.phone,
        alternatePhone: bill.customer.alternatePhone || null,
        customerAddress: bill.customer.address || null,
        customerGstNumber: bill.customer.gstNumber || null,
        productName: bill.productName,
        modelNo: bill.modelNo,
        companyName: bill.companyName,
        serialNumber: bill.serialNumber,
        billDate: bill.billing.billDate.toISOString().split("T")[0],
        unitPrice: bill.billing.unitPrice,
        discount: bill.billing.discount,
        taxPercent: bill.billing.taxPercent,
        roundOff: bill.billing.roundOff,
        totalAmount: bill.billing.totalAmount,
        paymentMode: bill.billing.paymentMode,
        paymentReference: bill.billing.paymentReference || null,
        notes: bill.billing.notes || null,
        invoiceUrl: bill.invoiceUrl || null,
        createdAt: bill.createdAt.toISOString(),
        createdByName: bill.createdByName,
    };
}

async function regenerateDirectStockBillPdf(firm: Firm, bill: DirectStockBill): Promise<string> {
    const invoiceUrl = await generateDirectStockBillInvoice(firm, bill);
    const { db } = await connectToDatabase();
    await db.collection("directStockBills").updateOne(
        { _id: bill._id },
        { $set: { invoiceUrl, updatedAt: new Date() } }
    );
    return invoiceUrl;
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
        status: "available",
        currentChallanId: null, // never sell a unit that's currently out at a service center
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
            status: "available",
            currentChallanId: null, // re-check: a challan could have picked this item up between the read above and this write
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

    // Selling a stock unit starts a new episode for its serial: the purchase date is this bill's date, not an older customer's.
    try {
        await markNewSale({
            firmId,
            serial: stockItem.serialNumber,
            billDate,
            ref: { kind: "manual", ref: saleRef(insertResult.insertedId), id: insertResult.insertedId.toString(), code: billNumber },
            eventAt: createdBill.createdAt,
            ctx: { userId, owner: { phoneDigits: localPhoneDigits(customerPhone), name: customerName }, productName: stockItem.productName, companyName: stockItem.companyName },
        });
    } catch (error) {
        console.error(`Could not record the sale of ${stockItem.serialNumber} in the serial anchors:`, error);
    }

    const invoiceUrl = await generateDirectStockBillInvoice(firm, createdBill);
    await billsCollection.updateOne(
        { _id: insertResult.insertedId },
        { $set: { invoiceUrl } }
    );
    createdBill.invoiceUrl = invoiceUrl;

    await notifyDirectStockBillCreated(
        { _id: insertResult.insertedId, firmId: new ObjectId(firmId), billNumber },
        userId,
        customerPhone
    );

    if (await canSendFirmWhatsApp(firmId, 'stock', firm.enableWhatsApp)) {
        const sent = await notifyDirectStockBill(customerPhone, customerName, billNumber, invoiceUrl, firm.name);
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

export async function getDirectStockBillById(id: string, firmId: string): Promise<DirectStockBillDetail | null> {
    if (!ObjectId.isValid(id)) {
        throw new Error("Invalid bill id.");
    }

    const { db } = await connectToDatabase();
    const bill = await db.collection<DirectStockBill>("directStockBills").findOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId),
    });

    return bill ? mapBillToDetail(bill) : null;
}

export async function updateDirectStockBill(
    id: string,
    firmId: string,
    input: UpdateDirectStockBillInput
): Promise<DirectStockBillDetail> {
    if (!ObjectId.isValid(id)) {
        throw new Error("Invalid bill id.");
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

    const billDate = input.billDate ? new Date(input.billDate) : new Date();
    if (Number.isNaN(billDate.getTime())) {
        throw new Error("Bill date is invalid.");
    }

    const { taxAmount, totalAmount } = calculateBillingAmounts(unitPrice, discount, taxPercent, roundOff);

    const { db } = await connectToDatabase();
    const billsCollection = db.collection<DirectStockBill>("directStockBills");
    const stockCollection = db.collection<ReplacementStockItem>("replacementStock");

    const existingBill = await billsCollection.findOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId),
    });
    if (!existingBill) {
        throw new Error("Bill not found.");
    }

    const firm = await db.collection<Firm>("firms").findOne({ _id: new ObjectId(firmId) });
    if (!firm) {
        throw new Error("Firm details could not be found.");
    }

    const updateDoc = {
        customer: {
            name: customerName,
            phone: customerPhone,
            alternatePhone: cleanText(input.alternatePhone) || null,
            address: cleanText(input.customerAddress) || null,
            gstNumber: cleanText(input.customerGstNumber) || null,
        },
        billing: {
            billDate,
            quantity: existingBill.billing.quantity,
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
        updatedAt: new Date(),
    };

    await billsCollection.updateOne(
        { _id: existingBill._id },
        { $set: updateDoc }
    );

    await stockCollection.updateOne(
        {
            _id: existingBill.stockItemId,
            firmId: new ObjectId(firmId),
            directStockBillId: existingBill._id,
        },
        {
            $set: {
                usedByCustomerName: customerName,
            },
        }
    );

    try {
        await updateNewSaleDate({ firmId, serial: existingBill.serialNumber, ref: saleRef(existingBill._id), billDate });
    } catch (error) {
        console.error(`Could not update the serial anchor after editing bill ${existingBill.billNumber}:`, error);
    }

    const updatedBill: DirectStockBill = {
        ...existingBill,
        ...updateDoc,
    };

    const invoiceUrl = await regenerateDirectStockBillPdf(firm, updatedBill);
    updatedBill.invoiceUrl = invoiceUrl;

    return mapBillToDetail(updatedBill);
}

export async function deleteDirectStockBill(id: string, firmId: string): Promise<boolean> {
    if (!ObjectId.isValid(id)) {
        throw new Error("Invalid bill id.");
    }

    const { db } = await connectToDatabase();
    const billsCollection = db.collection<DirectStockBill>("directStockBills");
    const stockCollection = db.collection<ReplacementStockItem>("replacementStock");

    const bill = await billsCollection.findOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId),
    });
    if (!bill) {
        throw new Error("Bill not found.");
    }

    if (bill.invoiceUrl) {
        await deleteFile(bill.invoiceUrl);
    }

    await stockCollection.updateOne(
        {
            _id: bill.stockItemId,
            firmId: new ObjectId(firmId),
            directStockBillId: bill._id,
        },
        {
            $set: {
                status: "available",
            },
            $unset: {
                directStockBillId: "",
                usedAt: "",
                usedByCustomerName: "",
            },
        }
    );

    const result = await billsCollection.deleteOne({
        _id: bill._id,
        firmId: new ObjectId(firmId),
    });

    if (result.deletedCount === 0) {
        throw new Error("Failed to delete bill.");
    }

    try {
        await unlink({ firmId, serial: bill.serialNumber, ref: saleRef(bill._id), reason: "direct stock bill deleted" });
    } catch (error) {
        console.error(`Could not restore the serial anchor after deleting bill ${bill.billNumber}:`, error);
    }

    return true;
}
