import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/authorization";
import { falcoServerFetch } from "@/lib/server-falco";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
 const auth = await requireApiUser(request);
 if ("response" in auth) return auth.response;
 if (!["admin", "super_admin"].includes(auth.user.role)) {
  return NextResponse.json({ message: "Only administrators can restructure loans." }, { status: 403 });
 }
 const { id } = await context.params;
 let body: unknown;
 try { body = await request.json(); }
 catch { return NextResponse.json({ message: "Invalid JSON" }, { status: 400 }); }
 const res = await falcoServerFetch<unknown>(`/loans/${encodeURIComponent(id)}/restructure/preview`, {
  request, method: "POST", body,
 });
 if (!res.ok) return NextResponse.json({ message: res.error.message, details: res.error.details }, { status: res.error.status });
 return NextResponse.json(res.data);
}
