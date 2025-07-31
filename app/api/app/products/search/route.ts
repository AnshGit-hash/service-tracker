import { NextRequest, NextResponse } from "next/server";

// Reuse products array from products route above
let products = [
  { id: "1", name: "Printer Pro", modelNo: "X100", companyId: "1", companyName: "SuperTech Ltd", firmId: "1" },
  { id: "2", name: "Router Max", modelNo: "RT50", companyId: "2", companyName: "NetGear Systems", firmId: "2" }
];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const firmId = url.searchParams.get("firmId");
  const query = (url.searchParams.get("query") || "").toLowerCase();
  let filtered = products;
  if (firmId) filtered = products.filter(p => p.firmId === firmId);
  if (query) filtered = filtered.filter(p => p.name.toLowerCase().includes(query) || p.modelNo.toLowerCase().includes(query));
  return NextResponse.json(filtered);
}
