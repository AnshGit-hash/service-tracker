import { NextRequest, NextResponse } from "next/server";

let products = [
  { id: "1", name: "Printer Pro", modelNo: "X100", companyId: "1", companyName: "SuperTech Ltd", firmId: "1" },
  { id: "2", name: "Router Max", modelNo: "RT50", companyId: "2", companyName: "NetGear Systems", firmId: "2" },
];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const firmId = url.searchParams.get("firmId");
  let filtered = products;
  if (firmId) filtered = products.filter(p => p.firmId === firmId);
  return NextResponse.json(filtered);
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const newProduct = { ...body, id: (products.length + 1).toString() };
  products.push(newProduct);
  return NextResponse.json(newProduct, { status: 201 });
}
