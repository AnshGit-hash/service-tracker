import { NextResponse } from "next/server";

let firms = [
  { id: "1", name: "TechCorp Solutions", address: "123 Tech Road", phone: "1234567890", adminId: "2" },
  { id: "2", name: "Digital Services Ltd", address: "456 Digital Ave", phone: "0987654321", adminId: "3" }
];

export async function GET() {
  return NextResponse.json(firms);
}
