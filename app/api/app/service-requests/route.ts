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

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const firmId = url.searchParams.get("firmId");
  let filtered = serviceRequests;
  if (firmId) filtered = serviceRequests.filter(r => r.firmId === firmId);
  return NextResponse.json(filtered);
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const now = new Date();
  const rmaCode = "RMA" + now.getFullYear() + (now.getMonth()+1) + now.getDate() + (serviceRequests.length + 1);
  const newReq = {
    ...body,
    id: (serviceRequests.length + 1).toString(),
    rmaCode,
    createdAt: now.toISOString(),
    status: "inForService",
    statusUpdates: [
      {
        status: "inForService",
        updatedAt: now.toISOString(),
        updatedByUserId: body.createdBy || "4"
      }
    ]
  };
  serviceRequests.push(newReq);
  return NextResponse.json(newReq, { status: 201 });
}
