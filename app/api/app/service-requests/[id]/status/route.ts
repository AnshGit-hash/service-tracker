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
      { status: "inForService", updatedAt: "2024-05-04T10:00:00.000Z", updatedByUserId: "4",details: {}, }
    ]
  }
];

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  const body = await request.json();
  const reqIdx = serviceRequests.findIndex(r => r.id === params.id);
  if (reqIdx === -1) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let sr = serviceRequests[reqIdx];
  sr.status = body.status;
  sr.statusUpdates.push({
    status: body.status,
    updatedAt: new Date().toISOString(),
    updatedByUserId: body.updatedByUserId || "4",
    details: body.details || {}
  });
  return NextResponse.json(sr);
}
