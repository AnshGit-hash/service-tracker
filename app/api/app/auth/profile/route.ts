import { NextResponse } from "next/server";

export async function GET() {
  const user = {
    id: "1",
    username: "master",
    role: "master_admin",
    permissions: ["view_all_firms", "create_firms", "create_firm_admins"],
  };
  return NextResponse.json({ user });
}
