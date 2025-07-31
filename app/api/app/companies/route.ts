import { NextRequest, NextResponse } from "next/server";

let companies = [
  { id: "1", name: "SuperTech Ltd", firmId: "1" },
  { id: "2", name: "NetGear Systems", firmId: "2" },
];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const firmId = url.searchParams.get("firmId");
  let filtered = companies;
  if (firmId) filtered = companies.filter(c => c.firmId === firmId);
  return NextResponse.json(filtered);
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const newCompany = { ...body, id: (companies.length + 1).toString() };
  companies.push(newCompany);
  return NextResponse.json(newCompany, { status: 201 });
}
