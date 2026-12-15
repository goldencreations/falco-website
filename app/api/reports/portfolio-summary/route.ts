import { NextResponse } from "next/server";
import { requireApiUser, resolvedBranchIdForListQuery } from "@/lib/authorization";
import { fetchBranchesForSessionUser } from "@/lib/branch-summary-fallback";
import {
 buildOfficerPortfolioSummaryPayload,
 loadOfficerLoansForReports,
} from "@/lib/officer-reports-server";
import { falcoServerFetch } from "@/lib/server-falco";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE_HEADERS = {
 "Cache-Control": "private, no-store, no-cache, must-revalidate, proxy-revalidate",
 Pragma: "no-cache",
};

/** Proxies `GET /reports/portfolio-summary` (see `backend-documentation/reports-controller.md`). */
export async function GET(request: Request) {
 const auth = await requireApiUser(request);
 if ("response" in auth) return auth.response;

 const url = new URL(request.url);
 const branchId = resolvedBranchIdForListQuery(auth.user, url.searchParams.get("branch_id"));
 const asOf = url.searchParams.get("as_of")?.trim() || new Date().toISOString().slice(0, 10);

 if (auth.user.role === "loan_officer") {
 if (!branchId) {
 return NextResponse.json(
 { message: "Your account is not linked to a branch.", metrics: {}, by_product: [], by_branch: [] },
 { status: 400 }
 );
 }
 const loans = await loadOfficerLoansForReports(request, branchId, auth.user.id);
 const branches = await fetchBranchesForSessionUser(auth.user);
 const branchName = branches.find((b) => b.id === branchId)?.name;
 const allPayload = buildOfficerPortfolioSummaryPayload(loans, asOf, branchId, branchName);
 const allProducts = Array.isArray(allPayload.by_product) ? allPayload.by_product as Array<Record<string, unknown>> : [];
 const productId = url.searchParams.get("product_id")?.trim();
 const filteredLoans = productId ? loans.filter((loan) => loan.product_id?.trim() === productId) : loans;
 const payload = buildOfficerPortfolioSummaryPayload(filteredLoans, asOf, branchId, branchName);
 payload.filter_options = {
 loan_officers: [],
 products: allProducts.map((product) => ({
 id: String(product.product_id ?? ""),
 name: String(product.name ?? product.product_name ?? "Loan product"),
 code: String(product.code ?? product.product_code ?? ""),
 })),
 };
 return NextResponse.json(payload, {
 headers: NO_STORE_HEADERS,
 });
 }

 const res = await falcoServerFetch<unknown>("/reports/portfolio-summary", {
 request,
 query: {
 branch_id: branchId,
 as_of: asOf,
  loan_officer_id: url.searchParams.get("loan_officer_id")?.trim() || undefined,
  product_id: url.searchParams.get("product_id")?.trim() || undefined,
 },
 });

 if (!res.ok) {
 return NextResponse.json(
 { message: res.error.message, details: res.error.details },
 { status: res.error.status }
 );
 }
 return NextResponse.json(res.data, { headers: NO_STORE_HEADERS });
}
