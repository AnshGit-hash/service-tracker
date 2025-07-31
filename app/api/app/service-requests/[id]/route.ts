import { NextRequest, NextResponse } from "next/server";

let serviceRequests = [
  {
    id: "1",
    customerName: "John Doe",
    customerPhone: "9999999999",
    customerEmail: "john@email.com",
    customerAddress: "12 Main St",
    firmId: "1",
    productId: "1",
    serialNo: "SN-10001",
    billImageUrl: null,
    purchaseDate: "2024-05-04T00:00:00.000Z",
    problemDescription: "Printer not working",
    inWarranty: false,
    rmaCode: "RMA202405040001",
    status: "inForService",
    createdAt: "2024-05-04T10:00:00.000Z",
    statusUpdates: [
      { status: "inForService", updatedAt: "2024-05-04T10:00:00.000Z", updatedByUserId: "4" }
    ]
  }
];

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const req = serviceRequests.find(r => r.id === params.id);
  if (!req) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(req);
}
