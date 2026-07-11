import { ObjectId } from "mongodb";

export type DirectStockBillPaymentMode = "cash" | "upi" | "card" | "bank_transfer" | "e_fund_transfer" | "cheque" | "credit" | "other";

export interface DirectStockBill {
    _id: ObjectId;
    firmId: ObjectId;
    stockItemId: ObjectId;
    productId: ObjectId;
    productName: string;
    modelNo: string;
    companyName: string;
    serialNumber: string;
    billNumber: string;
    customer: {
        name: string;
        phone: string;
        alternatePhone?: string | null;
        address?: string | null;
        gstNumber?: string | null;
    };
    billing: {
        billDate: Date;
        quantity: number;
        unitPrice: number;
        discount: number;
        taxPercent: number;
        taxAmount: number;
        roundOff: number;
        totalAmount: number;
        paymentMode: DirectStockBillPaymentMode;
        paymentReference?: string | null;
        notes?: string | null;
    };
    invoiceUrl?: string | null;
    whatsappSentAt?: Date | null;
    createdAt: Date;
    createdByUserId: ObjectId;
    createdByName: string;
}

export interface DirectStockBillDisplay {
    id: string;
    billNumber: string;
    customerName: string;
    customerPhone: string;
    productName: string;
    modelNo: string;
    serialNumber: string;
    totalAmount: number;
    paymentMode: DirectStockBillPaymentMode;
    invoiceUrl?: string | null;
    createdAt: string;
    createdByName: string;
}

export interface DirectStockBillDetail extends DirectStockBillDisplay {
    stockItemId: string;
    companyName: string;
    alternatePhone?: string | null;
    customerAddress?: string | null;
    customerGstNumber?: string | null;
    billDate: string;
    unitPrice: number;
    discount: number;
    taxPercent: number;
    roundOff: number;
    paymentReference?: string | null;
    notes?: string | null;
}

export interface UpdateDirectStockBillInput {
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
