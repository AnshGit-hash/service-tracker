import { NextRequest, NextResponse } from "next/server";

let employees = [
  { id: "4", name: "Emp One", username: "emp1", email: "emp1@firm.com", phone: "9091231231", role: "employee", firmId: "1" },
  { id: "5", name: "Emp Two", username: "emp2", email: "emp2@firm.com", phone: "9093213215", role: "employee", firmId: "2" },
  { id: "6", name: "Emp Three", username: "emp3", email: "emp3@firm.com", phone: "9094444444", role: "employee", firmId: "1" }
];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const firmId = url.searchParams.get("firmId");
  let filtered = employees;
  if (firmId) filtered = employees.filter(e => e.firmId === firmId);
  return NextResponse.json(filtered);
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const newEmployee = { ...body, id: (employees.length + 4).toString() };
  employees.push(newEmployee);
  return NextResponse.json(newEmployee, { status: 201 });
}
