import { NextResponse } from "next/server";
export async function POST() {
  return NextResponse.json({ url: "https://mock-storage.example.com/image123.jpg" });
}
