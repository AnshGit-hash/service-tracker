import { vi } from "vitest";

// No PDFs, no storage, no WhatsApp in these tests: the services only need their return values.
vi.mock("@/lib/pdf-utils", () => ({
    generateRmaSlip: async () => "https://files.test/rma.pdf",
    generateDeliveryChallan: async () => "https://files.test/challan.pdf",
    generateTransportChallan: async () => "https://files.test/transport.pdf",
    generateSubscriptionReceipt: async () => "https://files.test/receipt.pdf",
    generateFieldServiceReport: async () => "https://files.test/fsr.pdf",
    generateDirectStockBillInvoice: async () => "https://files.test/bill.pdf",
    buildFieldServiceReport: () => ({}),
    regeneratePdfsForRequest: async () => undefined,
    deletePdfByUrl: async () => undefined,
}));

vi.mock("@/lib/whatsapp-utils", () => ({
    sendWhatsAppMessage: async () => true,
    sendWhatsAppMessageDetailed: async () => ({ ok: true }),
    notifyOnSiteCreation: async () => true,
    notifyEngineerAssigned: async () => true,
    notifyEngineerAssignmentDetails: async () => true,
    notifyOnSiteOtp: async () => true,
    notifyOnSiteClosure: async () => true,
    notifyDirectStockBill: async () => true,
}));

vi.mock("@/lib/services/upload.service", () => ({
    PUBLIC_URL_BASE: "https://storage.smarttcare.com/smart-care",
    uploadFile: async () => "https://files.test/up.jpg",
    deleteFile: async () => undefined,
}));
