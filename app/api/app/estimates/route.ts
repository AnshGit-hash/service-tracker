import { NextRequest, NextResponse } from "next/server";

let estimates = [
  { id: "1", productId: "1", serviceCharge: 150, description: "Out-of-warranty repair" }
];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const productId = url.searchParams.get("productId");
  let filtered = estimates;
  if (productId) filtered = estimates.filter(e => e.productId === productId);
  return NextResponse.json(filtered);
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const newEstimate = { ...body, id: (estimates.length + 1).toString() };
  estimates.push(newEstimate);
  return NextResponse.json(newEstimate, { status: 201 });
}
