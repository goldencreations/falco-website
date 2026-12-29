"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
 AlertTriangle,
 ArrowDownRight,
 ArrowUpRight,
 BarChart3,
 Calendar,
 Download,
 Loader2,
 PieChart,
 TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { DashboardHeader } from "@/components/dashboard-header";
import { useOptionalBranchAssignment } from "@/components/branch-assignment-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
 Select,
 SelectContent,
 SelectItem,
 SelectTrigger,
 SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
 Table,
 TableBody,
 TableCell,
 TableHead,
 TableHeader,
 TableRow,
} from "@/components/ui/table";
import { exportBranchReportPdf } from "@/lib/branch-report-pdf";
import { buildBranchReportCsv } from "@/lib/branch-report-csv";
import { resolveReportBranchFields } from "@/lib/branch-display-name";
import { branchIdsMatch } from "@/lib/branch-scope";
import { loadReportExportDetailRows } from "@/lib/report-export-data";
import { formatCurrency, formatDateTime } from "@/lib/formatters";
import { normalizePortfolioSummary, type PortfolioSummaryView } from "@/lib/portfolio-summary";
import { agingColor, normalizeAgingReport, type AgingReportView } from "@/lib/reports-aging";
import {
  buildMonthlyActivityView,
  getPeriodRange,
  mergeMonthlyActivity,
  normalizeTimeseries,
  type MonthlyActivityRow,
} from "@/lib/reports-timeseries";
import { isBranchScopedStaffRole } from "@/lib/role-portal";
import { useSessionUser } from "@/lib/use-session-user";
import Link from "next/link";
import { ReportDetailView } from "@/components/reports/report-detail-view";

const DETAIL_REPORT_VIEWS = new Set([
 "leads-performance",
 "customer-demographics",
 "applications",
 "expected-collections",
 "portfolio-aging",
 "loan-product-performance",
 "disbursements",
 "groups-performance",
 "financial-ledger",
]);

function formatYAxis(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(0)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(0)}K`;
  return value.toString();
}

const REPORT_CHART_DISBURSEMENTS = "#0d9488";
const REPORT_CHART_COLLECTIONS = "#16a34a";
const REPORT_CHART_PORTFOLIO = "#0891b2";

function monthKeyToLongLabel(monthKey: string): string {
  const d = new Date(`${monthKey}-01T00:00:00`);
  if (Number.isNaN(d.getTime())) return monthKey;
  return d.toLocaleString("en-US", { month: "long", year: "numeric" });
}

const REPORT_SERIES_COLORS: Record<string, string> = {
  disbursements: REPORT_CHART_DISBURSEMENTS,
  collections: REPORT_CHART_COLLECTIONS,
  portfolio: REPORT_CHART_PORTFOLIO,
};

function ReportChartTooltip({
  active,
  payload,
  label,
}: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;

  const row = payload[0]?.payload as MonthlyActivityRow | undefined;
  const title = row?.monthKey ? monthKeyToLongLabel(row.monthKey) : String(label ?? "");

  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-md">
      <p className="mb-1.5 text-sm font-semibold text-gray-900">{title}</p>
      <div className="space-y-1">
        {payload.map((entry) => {
          const key = String(entry.dataKey ?? entry.name ?? "");
          const color = REPORT_SERIES_COLORS[key] ?? String(entry.color ?? "#374151");
          return (
            <p key={key} className="text-sm font-medium" style={{ color }}>
              {entry.name}: {formatCurrency(Number(entry.value ?? 0))}
            </p>
          );
        })}
      </div>
    </div>
  );
}

function todayInputDate(): string {
 const today = new Date();
 const year = today.getFullYear();
 const month = String(today.getMonth() + 1).padStart(2, "0");
 const day = String(today.getDate()).padStart(2, "0");
 return `${year}-${month}-${day}`;
}

function safeRate(value: unknown): number {
 const n = Number(value);
 return Number.isFinite(n) ? n : 0;
}

async function fetchJson<T>(url: string): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
 const res = await fetch(url, {
 credentials: "include",
 cache: "no-store",
 headers: { "Cache-Control": "no-cache" },
 });
 const json = (await res.json()) as unknown;
 if (!res.ok) {
 const message =
 typeof json === "object" &&
 json !== null &&
 "message" in json &&
 typeof (json as { message: unknown }).message === "string"
 ? (json as { message: string }).message
 : "Request failed";
 return { ok: false, message };
 }
 return { ok: true, data: json as T };
}

function ReportNavigation({ pathname, current, role }: { pathname: string; current?: string | null; role?: string }) {
 const links = [
  ["portfolio-aging", "Portfolio & Aging"],
  ["expected-collections", "Expected Collections"],
  ...(["super_admin", "branch_manager", "accountant", "credit_analyst"].includes(role ?? "")
    ? [["loan-product-performance", "Loan Product Performance"]] : []),
 ];
 return (
  <nav aria-label="Report views" className="flex flex-wrap gap-2">
   {links.map(([view, title]) => (
    <Button key={view} asChild variant={current === view ? "default" : "outline"} size="sm">
     <Link href={`${pathname}?view=${view}`}>{title}</Link>
    </Button>
   ))}
  </nav>
 );
}

export default function ReportsPageClient() {
 const router = useRouter();
 const pathname = usePathname();
 const searchParams = useSearchParams();
 const { user, loaded: sessionLoaded } = useSessionUser();
 const branchCtx = useOptionalBranchAssignment();
 const branches = branchCtx?.branches ?? [];
 const isSuperAdmin = user?.role === "super_admin";
 const isOfficerView = user?.role === "loan_officer";
 const isManagerView = user?.role === "branch_manager";
 const isScopedRole = isBranchScopedStaffRole(user?.role);
 const scopedBranchId = isScopedRole && user?.branch_id?.trim() ? user.branch_id.trim() : null;

 const [period, setPeriod] = useState("6m");
 const [startDateFilter, setStartDateFilter] = useState(() => searchParams.get("from") ?? "");
 const [endDateFilter, setEndDateFilter] = useState(() => searchParams.get("to") ?? "");
 const [branchFilter, setBranchFilter] = useState(() => searchParams.get("branch_id") ?? "all");
 const [loanOfficerFilter, setLoanOfficerFilter] = useState(() => searchParams.get("loan_officer_id") ?? "all");
 const [productFilter, setProductFilter] = useState(() => searchParams.get("product_id") ?? "all");
 const [exportOption, setExportOption] = useState<"pdf" | "csv" | "excel">("pdf");

 const [portfolio, setPortfolio] = useState<PortfolioSummaryView | null>(null);
 const [aging, setAging] = useState<AgingReportView | null>(null);
 const [monthlyData, setMonthlyData] = useState<MonthlyActivityRow[]>([]);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState<string | null>(null);
 const [exporting, setExporting] = useState(false);
 const urlSearchParamsRef = useRef(searchParams.toString());

 useEffect(() => {
 urlSearchParamsRef.current = searchParams.toString();
 }, [searchParams]);

 const effectiveBranchId = scopedBranchId ?? (branchFilter !== "all" ? branchFilter : undefined);
 const range = useMemo(
 () => getPeriodRange(period, startDateFilter || undefined, endDateFilter || undefined),
 [period, startDateFilter, endDateFilter]
 );
 const selectedPeriod = startDateFilter || endDateFilter ? "custom" : period;
 const invalidDateRange = Boolean(
 startDateFilter && endDateFilter && startDateFilter > endDateFilter
 );
 const requestedView = searchParams.get("view") ?? "";
 const detailView = DETAIL_REPORT_VIEWS.has(requestedView)
 ? (requestedView as Parameters<typeof ReportDetailView>[0]["view"])
 : null;

 const updateUrlFilter = useCallback((key: string, value: string) => {
 const next = new URLSearchParams(urlSearchParamsRef.current);
 if (value && value !== "all") next.set(key, value);
 else next.delete(key);
 urlSearchParamsRef.current = next.toString();
 router.replace(`${pathname}?${next.toString()}`, { scroll: false });
 }, [router, pathname]);
 const updateUrlFilters = useCallback((values: Record<string, string>) => {
 const next = new URLSearchParams(urlSearchParamsRef.current);
 Object.entries(values).forEach(([key, value]) => {
 if (value && value !== "all") next.set(key, value); else next.delete(key);
 });
 urlSearchParamsRef.current = next.toString();
 router.replace(`${pathname}?${next.toString()}`, { scroll: false });
 }, [router, pathname]);
 const selectPeriod = useCallback((value: string) => {
 if (value === "custom") return;
 setPeriod(value);
 setStartDateFilter("");
 setEndDateFilter("");
 updateUrlFilters({ from: "", to: "" });
 }, [updateUrlFilters]);

 const scopeLabel = useMemo(() => {
 if (isOfficerView) {
 const name = branches.find((b) => b.id === scopedBranchId)?.name;
 return name ? `${name} · your portfolio` : "Your assigned portfolio";
 }
 if (scopedBranchId) {
 return branches.find((b) => b.id === scopedBranchId)?.name ?? "Your branch";
 }
 if (effectiveBranchId) {
 return branches.find((b) => b.id === effectiveBranchId)?.name ?? effectiveBranchId;
 }
 return "All branches";
 }, [scopedBranchId, effectiveBranchId, branches, isOfficerView]);

 const loadReports = useCallback(async () => {
 setLoading(true);
 setError(null);

 if (invalidDateRange && detailView !== "portfolio-aging") {
 setError("Start date must be on or before end date.");
 setLoading(false);
 return;
 }

 const asOf = endDateFilter || todayInputDate();
 const branchQ = effectiveBranchId ? `&branch_id=${encodeURIComponent(effectiveBranchId)}` : "";
 const officerQ = loanOfficerFilter !== "all" ? `&loan_officer_id=${encodeURIComponent(loanOfficerFilter)}` : "";
 const productQ = productFilter !== "all" ? `&product_id=${encodeURIComponent(productFilter)}` : "";
 const rangeQ = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

 try {
 if (detailView === "portfolio-aging") {
 const result = await fetchJson<unknown>(`/api/reports/portfolio-summary?${branchQ.slice(1)}`);
 if (result.ok) setPortfolio(normalizePortfolioSummary(result.data));
 else { setError(result.message); setPortfolio(null); }
 return;
 }
 if (detailView === "expected-collections" || detailView === "loan-product-performance") {
 const endpoint = detailView === "loan-product-performance" ? "loan-product-performance" : "expected-collections";
 const result = await fetchJson<unknown>(`/api/reports/${endpoint}?filters_only=1${branchQ}`);
 if (result.ok) {
 setPortfolio(normalizePortfolioSummary(result.data));
 } else {
 setError(result.message);
 setPortfolio(null);
 }
 return;
 }
 const [portfolioRes, agingRes, disbRes, collRes, outRes] = await Promise.all([
 fetchJson<unknown>(`/api/reports/portfolio-summary?as_of=${asOf}${branchQ}${officerQ}${productQ}`),
 fetchJson<unknown>(`/api/reports/aging?as_of=${asOf}${branchQ}${officerQ}${productQ}`),
 fetchJson<unknown>(
 `/api/falco/dashboard/timeseries?metric=disbursements&${rangeQ}${branchQ ? `&${branchQ.slice(1)}` : ""}`
 ),
 fetchJson<unknown>(
 `/api/falco/dashboard/timeseries?metric=collections&${rangeQ}${branchQ ? `&${branchQ.slice(1)}` : ""}`
 ),
 fetchJson<unknown>(
 `/api/falco/dashboard/timeseries?metric=outstanding&${rangeQ}${branchQ ? `&${branchQ.slice(1)}` : ""}`
 ),
 ]);

 if (!portfolioRes.ok) {
 setError(portfolioRes.message);
 setPortfolio(null);
 setAging(null);
 setMonthlyData([]);
 return;
 }

 setPortfolio(normalizePortfolioSummary(portfolioRes.data));
 setAging(agingRes.ok ? normalizeAgingReport(agingRes.data) : { rows: [], totalOutstanding: 0, totalProvision: 0 });

 const disbursements = disbRes.ok ? normalizeTimeseries(disbRes.data) : [];
 const collections = collRes.ok ? normalizeTimeseries(collRes.data) : [];
 const outstanding = outRes.ok ? normalizeTimeseries(outRes.data) : [];
 setMonthlyData(mergeMonthlyActivity({ disbursements, collections, outstanding }));

 if (!agingRes.ok) {
 setError((prev) => prev ?? agingRes.message);
 }
 } catch {
 setError("Could not load reports. Check your connection and try again.");
 setPortfolio(null);
 setAging(null);
 setMonthlyData([]);
 } finally {
 setLoading(false);
 }
 }, [detailView, effectiveBranchId, endDateFilter, invalidDateRange, loanOfficerFilter, productFilter, range.from, range.to]);

 useEffect(() => {
 if (!sessionLoaded) return;
 if (isScopedRole && !scopedBranchId) {
 setError("Your account is not linked to a branch. Contact an administrator.");
 setLoading(false);
 return;
 }
 void loadReports();
 }, [loadReports, sessionLoaded, isScopedRole, scopedBranchId]);

 const metrics = portfolio?.metrics;
 const productPerformance = portfolio?.byProduct ?? [];
 const branchPerformance = portfolio?.byBranch ?? [];
 const filterOptions = portfolio?.filterOptions;
 const agingRows = aging?.rows ?? [];

 const branchPerformanceDisplay = useMemo(() => {
 if (branchPerformance.length) {
 const resolvedRows = branchPerformance.flatMap((branch) => {
 const resolved = resolveReportBranchFields({
 branchId: branch.branchId,
 branchName: branch.name,
 branches,
 fallbackBranchId: scopedBranchId,
 fallbackBranchName: scopeLabel,
 });
 if (!resolved) return [];

 return [{
 ...branch,
 name: resolved.branch_name,
 code: branch.code || (resolved.branch_id !== branch.branchId ? resolved.branch_id : ""),
 }];
 });
 if (scopedBranchId) {
 return resolvedRows.filter((branch) => branchIdsMatch(branch.branchId, scopedBranchId));
 }
 return resolvedRows;
 }
 if (scopedBranchId && metrics) {
 return [
 {
 branchId: scopedBranchId,
 name: scopeLabel,
 code: "",
 loanCount: metrics.activeLoans,
 outstanding: metrics.totalPortfolio,
 disbursed: 0,
 collected: 0,
 collectionRate: 0,
 },
 ];
 }
 return [];
 }, [branchPerformance, branches, scopedBranchId, metrics, scopeLabel]);

 const monthlyActivity = useMemo(() => buildMonthlyActivityView(monthlyData), [monthlyData]);

 const portfolioMoM = useMemo(() => {
 const rows = monthlyActivity.displayRows;
 if (rows.length < 2) return null;
 const prev = rows[rows.length - 2]?.outstanding ?? 0;
 const curr = rows[rows.length - 1]?.outstanding ?? metrics?.totalPortfolio ?? 0;
 if (prev <= 0) return null;
 return ((curr - prev) / prev) * 100;
 }, [monthlyActivity.displayRows, metrics?.totalPortfolio]);

 const growthChartData = useMemo(
 () =>
 monthlyActivity.displayRows.map((row) => ({
 month: row.month,
 portfolio: row.outstanding > 0 ? row.outstanding : row.disbursements,
 })),
 [monthlyActivity.displayRows]
 );

 const exportReport = async () => {
 if (!portfolio || !metrics || invalidDateRange) return;
 setExporting(true);
 try {
 const detailRows = await loadReportExportDetailRows({
 branchId: effectiveBranchId,
 from: range.from,
 to: range.to,
 productId: productFilter !== "all" ? productFilter : undefined,
 loanOfficerId: loanOfficerFilter !== "all" ? loanOfficerFilter : undefined,
 });

 const payload = {
 branchName: scopeLabel,
 periodLabel: range.label,
 generatedAt: formatDateTime(new Date().toISOString()),
 fromDate: range.from,
 toDate: range.to,
 summary: {
 totalPortfolio: metrics.totalPortfolio,
 totalPar: metrics.parAmount,
 parRatio: metrics.parRate,
 nplRatio: metrics.nplRate,
 requiredProvision: metrics.requiredProvision,
 },
 productPerformance: productPerformance.map((p) => ({
 name: p.name,
 loanCount: p.loanCount,
 outstanding: p.outstanding,
 par: p.par,
 parRate: p.parRate,
 })),
 agingReport: agingRows.map((row) => ({
 classificationLabel: row.label,
 outstanding: row.outstandingAmount,
 provision: row.provisionAmount,
 rate: row.provisionRate,
 })),
 branchPerformance: branchPerformanceDisplay.map((b) => ({
 name: b.name,
 loanCount: b.loanCount,
 disbursed: b.disbursed,
 collected: b.collected,
 outstanding: b.outstanding,
 collectionRate: b.collectionRate,
 })),
 applications: detailRows.applications,
 customers: detailRows.customers,
 loans: detailRows.loans,
 collections: detailRows.collections,
 };

 if (exportOption === "csv") {
 const csv = buildBranchReportCsv(payload);
 const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
 const url = URL.createObjectURL(blob);
 const anchor = document.createElement("a");
 anchor.href = url;
 anchor.download = `falco-portfolio-report-${endDateFilter || todayInputDate()}.csv`;
 anchor.click();
 URL.revokeObjectURL(url);
 return;
 }

 if (exportOption === "excel") {
 const { exportBranchReportExcel } = await import("@/lib/branch-report-excel");
 await exportBranchReportExcel(
 payload,
 `falco-portfolio-report-${endDateFilter || todayInputDate()}.xlsx`
 );
 return;
 }

 exportBranchReportPdf(payload);
 } catch (e) {
 setError(e instanceof Error ? e.message : "Export failed");
 } finally {
 setExporting(false);
 }
 };

 if (detailView) {
 return (
 <>
 <DashboardHeader title="Reports" description="Live operational and management reports" />
 <main className="flex-1 overflow-auto p-4 lg:p-6">
 <div className="mx-auto max-w-7xl space-y-6">
 <ReportNavigation pathname={pathname} current={detailView} role={user?.role} />
 <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
 {detailView === "portfolio-aging" || detailView === "loan-product-performance" ? <span className="text-sm text-muted-foreground">{detailView === "portfolio-aging" ? "Current portfolio balances" : "Current product performance"}</span> : <>
 <Select value={selectedPeriod} onValueChange={selectPeriod}>
 <SelectTrigger className="w-40"><Calendar className="mr-2 h-4 w-4" /><SelectValue /></SelectTrigger>
 <SelectContent>
 <SelectItem value="custom" disabled>Custom Range</SelectItem>
 <SelectItem value="1m">Last Month</SelectItem><SelectItem value="3m">Last 3 Months</SelectItem>
 <SelectItem value="6m">Last 6 Months</SelectItem><SelectItem value="1y">Last Year</SelectItem>
 </SelectContent>
 </Select>
 <Input type="date" max={endDateFilter || undefined} value={startDateFilter || range.from} onChange={(event) => { setStartDateFilter(event.target.value); updateUrlFilter("from", event.target.value); }} className="w-[170px]" />
 <Input type="date" min={startDateFilter || undefined} value={endDateFilter || range.to} onChange={(event) => { setEndDateFilter(event.target.value); updateUrlFilter("to", event.target.value); }} className="w-[170px]" />
 </>}
 {isSuperAdmin ? (
 <Select value={branchFilter} onValueChange={(value) => { setBranchFilter(value); setLoanOfficerFilter("all"); setProductFilter("all"); updateUrlFilters({ branch_id: value, loan_officer_id: "all", product_id: "all" }); }}>
 <SelectTrigger className="w-[190px]"><SelectValue placeholder="All branches" /></SelectTrigger>
 <SelectContent><SelectItem value="all">All branches</SelectItem>{branches.map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}</SelectContent>
 </Select>
 ) : null}
 { !isOfficerView && filterOptions?.loanOfficers.length ? (
 <Select value={loanOfficerFilter} onValueChange={(value) => { setLoanOfficerFilter(value); updateUrlFilter("loan_officer_id", value); }}>
 <SelectTrigger className="w-[190px]"><SelectValue placeholder="All loan officers" /></SelectTrigger>
 <SelectContent><SelectItem value="all">All loan officers</SelectItem>{filterOptions.loanOfficers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.name}</SelectItem>)}</SelectContent>
 </Select>
 ) : null}
 {filterOptions?.products.length ? (
 <Select value={productFilter} onValueChange={(value) => { setProductFilter(value); updateUrlFilter("product_id", value); }}>
 <SelectTrigger className="w-[190px]"><SelectValue placeholder="All loan products" /></SelectTrigger>
 <SelectContent><SelectItem value="all">All loan products</SelectItem>{filterOptions.products.map((product) => <SelectItem key={product.id} value={product.id}>{product.name}{product.code ? ` (${product.code})` : ""}</SelectItem>)}</SelectContent>
 </Select>
 ) : null}
 </div>
 <ReportDetailView
 view={detailView}
 from={startDateFilter || range.from}
 to={endDateFilter || range.to}
 asOf={endDateFilter || range.to}
 branchId={effectiveBranchId}
 loanOfficerId={loanOfficerFilter !== "all" ? loanOfficerFilter : undefined}
 productId={productFilter !== "all" ? productFilter : undefined}
 scopeLabel={scopeLabel}
 />
 </div>
 </main>
 </>
 );
 }

 return (
 <>
 <DashboardHeader
 title="Reports"
 description={
 isOfficerView
 ? "Portfolio analysis for customers assigned to you in your branch"
 : scopedBranchId
 ? `Portfolio analysis for ${scopeLabel}`
 : "Portfolio analysis and regulatory reports"
 }
 />
 <main className="flex-1 overflow-auto p-4 lg:p-6">
 <div className="mx-auto max-w-7xl space-y-6">
 <ReportNavigation pathname={pathname} role={user?.role} />
 {scopedBranchId ? (
 <div className="flex flex-wrap items-center gap-2">
 <Badge variant="secondary">
 {isOfficerView ? "Portfolio scope" : "Branch scope"}: {scopeLabel}
 </Badge>
 <span className="text-sm text-muted-foreground">
 {isOfficerView
 ? "Metrics built from your assigned customers’ loans"
 : "Live data from your assigned branch"}
 </span>
 </div>
 ) : null}
 <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
 <div className="flex flex-wrap items-center gap-3">
 <Select value={selectedPeriod} onValueChange={selectPeriod}>
 <SelectTrigger className="w-36">
 <Calendar className="mr-2 h-4 w-4" />
 <SelectValue />
 </SelectTrigger>
 <SelectContent>
 <SelectItem value="custom" disabled>Custom Range</SelectItem>
 <SelectItem value="1m">Last Month</SelectItem>
 <SelectItem value="3m">Last 3 Months</SelectItem>
 <SelectItem value="6m">Last 6 Months</SelectItem>
 <SelectItem value="1y">Last Year</SelectItem>
 </SelectContent>
 </Select>
 <Input
 type="date"
 max={endDateFilter || undefined}
 value={startDateFilter}
 onChange={(e) => { setStartDateFilter(e.target.value); updateUrlFilter("from", e.target.value); }}
 className="w-[170px]"
 />
 <Input
 type="date"
 min={startDateFilter || undefined}
 value={endDateFilter}
 onChange={(e) => { setEndDateFilter(e.target.value); updateUrlFilter("to", e.target.value); }}
 className="w-[170px]"
 />
 <Button
 variant="ghost"
 size="sm"
 onClick={() => {
 setStartDateFilter("");
 setEndDateFilter("");
 updateUrlFilters({ from: "", to: "" });
 }}
 >
 Clear Dates
 </Button>
 {isSuperAdmin ? (
 <Select value={branchFilter} onValueChange={(value) => { setBranchFilter(value); setLoanOfficerFilter("all"); setProductFilter("all"); updateUrlFilters({ branch_id: value, loan_officer_id: "all", product_id: "all" }); }}>
 <SelectTrigger className="w-[180px]">
 <SelectValue placeholder="All branches" />
 </SelectTrigger>
 <SelectContent>
 <SelectItem value="all">All branches</SelectItem>
 {branches.map((branch) => (
 <SelectItem key={branch.id} value={branch.id}>
 {branch.name}
 </SelectItem>
 ))}
 </SelectContent>
 </Select>
 ) : null}
 </div>
 <div className="flex items-center gap-2">
 <Select value={exportOption} onValueChange={(v) => setExportOption(v as "pdf" | "csv" | "excel")}>
 <SelectTrigger className="w-[150px]">
 <SelectValue />
 </SelectTrigger>
 <SelectContent>
 <SelectItem value="pdf">PDF</SelectItem>
 <SelectItem value="csv">CSV</SelectItem>
 <SelectItem value="excel">Excel (.xlsx)</SelectItem>
 </SelectContent>
 </Select>
 <Button variant="outline" onClick={() => void exportReport()} disabled={exporting || !portfolio || invalidDateRange}>
 {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
 Export Report
 </Button>
 </div>
 </div>

 {error ? (
 <Card className="border-destructive/40 bg-destructive/5">
 <CardContent className="py-3 text-sm text-destructive">{error}</CardContent>
 </Card>
 ) : null}

 {loading && !portfolio ? (
 <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
 <Loader2 className="h-5 w-5 animate-spin" />
 Loading reports…
 </div>
 ) : null}

 {metrics ? (
 <>
 <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-sm font-medium text-muted-foreground">Total Portfolio</CardTitle>
 </CardHeader>
 <CardContent>
 <p className="text-2xl font-bold">{formatCurrency(metrics.totalPortfolio)}</p>
 {portfolioMoM !== null ? (
 <div className="flex items-center gap-1 text-sm">
 {portfolioMoM >= 0 ? (
 <ArrowUpRight className="h-4 w-4 text-accent" />
 ) : (
 <ArrowDownRight className="h-4 w-4 text-destructive" />
 )}
 <span className={portfolioMoM >= 0 ? "text-accent" : "text-destructive"}>
 {portfolioMoM >= 0 ? "+" : ""}
 {portfolioMoM.toFixed(1)}%
 </span>
 <span className="text-muted-foreground">vs prior month (live)</span>
 </div>
 ) : (
 <p className="text-sm text-muted-foreground">{metrics.activeLoans} active loans</p>
 )}
 </CardContent>
 </Card>
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-sm font-medium text-muted-foreground">
 Portfolio at Risk ({">"}30d)
 </CardTitle>
 </CardHeader>
 <CardContent>
 <div className="text-2xl font-bold text-destructive">{formatCurrency(metrics.parAmount)}</div>
 <div className="flex items-center gap-1 text-sm">
 <ArrowDownRight className="h-4 w-4 text-destructive" />
 <span className="text-destructive">{safeRate(metrics.parRate).toFixed(1)}%</span>
 <span className="text-muted-foreground">PAR ratio</span>
 </div>
 </CardContent>
 </Card>
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-sm font-medium text-muted-foreground">NPL Ratio</CardTitle>
 </CardHeader>
 <CardContent>
 <div className="text-2xl font-bold">{safeRate(metrics.nplRate).toFixed(1)}%</div>
 <p className="text-sm text-muted-foreground">Non-performing loans</p>
 </CardContent>
 </Card>
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-sm font-medium text-muted-foreground">Required Provision</CardTitle>
 </CardHeader>
 <CardContent>
 <div className="text-2xl font-bold text-warning">
 {formatCurrency(metrics.requiredProvision || aging?.totalProvision || 0)}
 </div>
 <p className="text-sm text-muted-foreground">Per BOT guidelines</p>
 </CardContent>
 </Card>
 </div>

 <Tabs defaultValue="portfolio" className="space-y-4">
 <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 sm:inline-flex sm:h-9 sm:w-fit">
 <TabsTrigger value="portfolio" className="gap-1.5 text-xs sm:text-sm">
 <TrendingUp className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
 Portfolio
 </TabsTrigger>
 <TabsTrigger value="aging" className="gap-1.5 text-xs sm:text-sm">
 <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
 <span className="sm:hidden">Aging</span>
 <span className="hidden sm:inline">Aging Analysis</span>
 </TabsTrigger>
 <TabsTrigger value="products" className="gap-1.5 text-xs sm:text-sm">
 <PieChart className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
 Products
 </TabsTrigger>
 <TabsTrigger value="branches" className="gap-1.5 text-xs sm:text-sm">
 <BarChart3 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
 Branches
 </TabsTrigger>
 </TabsList>

 <TabsContent value="portfolio" className="space-y-6">
 <div className="grid gap-6 lg:grid-cols-2">
 <Card>
 <CardHeader>
 <CardTitle>Disbursements vs Collections</CardTitle>
 <CardDescription>Monthly comparison — live dashboard timeseries</CardDescription>
 </CardHeader>
 <CardContent>
 <div className="h-[300px]">
                {monthlyActivity.displayRows.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={monthlyActivity.displayRows}
                      margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                      <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                      <YAxis tickFormatter={formatYAxis} domain={[0, "auto"]} width={48} />
                      <Tooltip content={<ReportChartTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
                      <Legend />
                      <Bar
                        dataKey="disbursements"
                        name="Disbursements"
                        fill={REPORT_CHART_DISBURSEMENTS}
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="collections"
                        name="Collections"
                        fill={REPORT_CHART_COLLECTIONS}
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
 <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
 No timeseries data for this period.
 </p>
 )}
 </div>
 </CardContent>
 </Card>

 <Card>
 <CardHeader>
 <CardTitle>Portfolio Growth</CardTitle>
 <CardDescription>Outstanding balance trend</CardDescription>
 </CardHeader>
 <CardContent>
 <div className="h-[300px]">
 {growthChartData.length ? (
 <ResponsiveContainer width="100%" height="100%">
 <AreaChart data={growthChartData}>
                      <defs>
                        <linearGradient id="portfolioGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={REPORT_CHART_PORTFOLIO} stopOpacity={0.3} />
                          <stop offset="95%" stopColor={REPORT_CHART_PORTFOLIO} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                      <XAxis dataKey="month" />
                      <YAxis tickFormatter={formatYAxis} domain={[0, "auto"]} />
                      <Tooltip content={<ReportChartTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
                      <Area
                        type="monotone"
                        dataKey="portfolio"
                        name="Portfolio"
                        stroke={REPORT_CHART_PORTFOLIO}
                        fill="url(#portfolioGrad)"
                        strokeWidth={2}
                      />
 </AreaChart>
 </ResponsiveContainer>
 ) : (
 <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
 No outstanding trend for this period.
 </p>
 )}
 </div>
 </CardContent>
 </Card>
 </div>

 <Card>
 <CardHeader className="space-y-3">
 <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
 <div>
 <CardTitle>Loan Activity Summary</CardTitle>
 <CardDescription>
 Period totals and monthly breakdown for {range.label.toLowerCase()}
 </CardDescription>
 </div>
 {monthlyActivity.activeMonths > 0 ? (
 <Badge variant="secondary" className="w-fit shrink-0">
 {monthlyActivity.activeMonths} active month
 {monthlyActivity.activeMonths === 1 ? "" : "s"}
 </Badge>
 ) : null}
 </div>
 {monthlyActivity.activeMonths > 0 ? (
 <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 <div className="rounded-lg border bg-muted/30 px-3 py-2">
 <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
 Total disbursed
 </p>
 <p className="mt-0.5 text-lg font-semibold tabular-nums">
 {formatCurrency(monthlyActivity.periodTotals.disbursements)}
 </p>
 </div>
 <div className="rounded-lg border bg-muted/30 px-3 py-2">
 <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
 Total collected
 </p>
 <p className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700">
 {formatCurrency(monthlyActivity.periodTotals.collections)}
 </p>
 </div>
 <div className="rounded-lg border bg-muted/30 px-3 py-2">
 <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
 New loans
 </p>
 <p className="mt-0.5 text-lg font-semibold tabular-nums">
 {monthlyActivity.periodTotals.newLoans.toLocaleString()}
 </p>
 </div>
 <div className="rounded-lg border bg-muted/30 px-3 py-2">
 <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
 Collection rate
 </p>
 <p className="mt-0.5 text-lg font-semibold tabular-nums">
 {monthlyActivity.periodTotals.disbursements > 0
 ? `${(
 (monthlyActivity.periodTotals.collections /
 monthlyActivity.periodTotals.disbursements) *
 100
 ).toFixed(1)}%`
 : "—"}
 </p>
 </div>
 </div>
 ) : null}
 </CardHeader>
 <CardContent className="space-y-3">
 {monthlyActivity.displayRows.length ? (
 <>
 {monthlyActivity.hiddenEmptyMonths > 0 ? (
 <p className="text-xs text-muted-foreground">
 Showing {monthlyActivity.displayRows.length} month
 {monthlyActivity.displayRows.length === 1 ? "" : "s"} with activity.{" "}
 {monthlyActivity.hiddenEmptyMonths} empty month
 {monthlyActivity.hiddenEmptyMonths === 1 ? "" : "s"} hidden from the list.
 </p>
 ) : null}
 <div className="overflow-x-auto rounded-md border">
 <Table>
 <TableHeader>
 <TableRow className="bg-muted/40">
 <TableHead>Month</TableHead>
 <TableHead className="text-right">Disbursements</TableHead>
 <TableHead className="text-right">Collections</TableHead>
 <TableHead className="text-right">New loans</TableHead>
 <TableHead className="text-right">Payments</TableHead>
 </TableRow>
 </TableHeader>
 <TableBody>
 {monthlyActivity.displayRows.map((month) => (
 <TableRow key={month.month}>
 <TableCell className="font-medium">{month.month}</TableCell>
 <TableCell className="text-right tabular-nums">
 {month.disbursements > 0 ? formatCurrency(month.disbursements) : "—"}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {month.collections > 0 ? formatCurrency(month.collections) : "—"}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {month.newLoans > 0 ? month.newLoans : "—"}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {month.collectionCount > 0 ? month.collectionCount : "—"}
 </TableCell>
 </TableRow>
 ))}
 <TableRow className="border-t-2 bg-muted/20 font-semibold">
 <TableCell>Period total</TableCell>
 <TableCell className="text-right tabular-nums">
 {formatCurrency(monthlyActivity.periodTotals.disbursements)}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {formatCurrency(monthlyActivity.periodTotals.collections)}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {monthlyActivity.periodTotals.newLoans || "—"}
 </TableCell>
 <TableCell className="text-right tabular-nums">
 {monthlyActivity.periodTotals.collectionCount || "—"}
 </TableCell>
 </TableRow>
 </TableBody>
 </Table>
 </div>
 </>
 ) : (
 <div className="rounded-lg border border-dashed py-10 text-center">
 <p className="text-sm font-medium text-foreground">No loan activity in this period</p>
 <p className="mt-1 text-xs text-muted-foreground">
 Try a wider date range or confirm disbursements and payments were recorded for this branch.
 </p>
 </div>
 )}
 </CardContent>
 </Card>
 </TabsContent>

 <TabsContent value="aging" className="space-y-4 sm:space-y-6">
 <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
 <Card className="overflow-hidden">
 <CardHeader className="pb-2 sm:pb-3">
 <CardTitle className="text-base sm:text-lg">Portfolio Aging (BOT Classification)</CardTitle>
 <CardDescription className="text-xs sm:text-sm">
 Live aging buckets from the reports API
 </CardDescription>
 </CardHeader>
 <CardContent className="px-3 sm:px-6">
 <div className="h-[260px] min-w-0 sm:h-[300px]">
 {agingRows.some((a) => a.outstandingAmount > 0) ? (
 <ResponsiveContainer width="100%" height="100%">
 <RechartsPieChart>
 <Pie
 data={agingRows.filter((a) => a.outstandingAmount > 0)}
 cx="50%"
 cy="45%"
 innerRadius="32%"
 outerRadius="58%"
 paddingAngle={2}
 dataKey="outstandingAmount"
 nameKey="classification"
 >
 {agingRows
 .filter((a) => a.outstandingAmount > 0)
 .map((entry) => (
 <Cell key={entry.classification} fill={agingColor(entry.classification)} />
 ))}
 </Pie>
 <Tooltip
 formatter={(value: number) => formatCurrency(value)}
 contentStyle={{
 backgroundColor: "hsl(var(--card))",
 border: "1px solid hsl(var(--border))",
 fontSize: "12px",
 }}
 />
 <Legend
 layout="horizontal"
 verticalAlign="bottom"
 wrapperStyle={{ fontSize: "11px", lineHeight: "1.25rem", paddingTop: "8px" }}
 formatter={(value) => agingRows.find((r) => r.classification === value)?.label ?? value}
 />
 </RechartsPieChart>
 </ResponsiveContainer>
 ) : (
 <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
 No aging breakdown for this scope.
 </p>
 )}
 </div>
 </CardContent>
 </Card>

 <Card className="overflow-hidden">
 <CardHeader className="pb-2 sm:pb-3">
 <CardTitle className="text-base sm:text-lg">Provision Requirements</CardTitle>
 <CardDescription className="text-xs sm:text-sm">
 Based on classification and BOT rates
 </CardDescription>
 </CardHeader>
 <CardContent className="space-y-4 p-0 sm:p-6 sm:pt-0">
 <div className="grid gap-3 p-4 pt-0 sm:hidden">
 {agingRows.map((item) => (
 <div
 key={item.classification}
 className="rounded-xl border border-emerald-100 bg-emerald-50/30 p-3"
 >
 <div className="flex items-center gap-2">
 <div
 className="h-3 w-3 shrink-0 rounded-full"
 style={{ backgroundColor: agingColor(item.classification) }}
 />
 <p className="font-medium leading-snug">{item.label}</p>
 </div>
 <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
 <div className="min-w-0">
 <p className="text-xs text-muted-foreground">Outstanding</p>
 <p className="font-semibold tabular-nums">{formatCurrency(item.outstandingAmount)}</p>
 </div>
 <div>
 <p className="text-xs text-muted-foreground">Rate</p>
 <p className="font-semibold tabular-nums">{safeRate(item.provisionRate).toFixed(0)}%</p>
 </div>
 <div className="min-w-0">
 <p className="text-xs text-muted-foreground">Provision</p>
 <p className="font-semibold tabular-nums">{formatCurrency(item.provisionAmount)}</p>
 </div>
 </div>
 </div>
 ))}
 <div className="rounded-xl border bg-muted/30 p-3">
 <p className="font-semibold">Total</p>
 <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
 <div>
 <p className="text-xs text-muted-foreground">Outstanding</p>
 <p className="font-semibold tabular-nums">
 {formatCurrency(aging?.totalOutstanding ?? 0)}
 </p>
 </div>
 <div>
 <p className="text-xs text-muted-foreground">Provision</p>
 <p className="font-semibold tabular-nums text-warning">
 {formatCurrency(aging?.totalProvision ?? 0)}
 </p>
 </div>
 </div>
 </div>
 </div>

 <div className="hidden overflow-x-auto sm:block">
 <Table>
 <TableHeader>
 <TableRow>
 <TableHead>Classification</TableHead>
 <TableHead className="text-right">Outstanding</TableHead>
 <TableHead className="text-center">Rate</TableHead>
 <TableHead className="text-right">Provision</TableHead>
 </TableRow>
 </TableHeader>
 <TableBody>
 {agingRows.map((item) => (
 <TableRow key={item.classification}>
 <TableCell>
 <div className="flex items-center gap-2">
 <div
 className="h-3 w-3 rounded-full"
 style={{ backgroundColor: agingColor(item.classification) }}
 />
 {item.label}
 </div>
 </TableCell>
 <TableCell className="text-right">{formatCurrency(item.outstandingAmount)}</TableCell>
 <TableCell className="text-center">{safeRate(item.provisionRate).toFixed(0)}%</TableCell>
 <TableCell className="text-right font-medium">
 {formatCurrency(item.provisionAmount)}
 </TableCell>
 </TableRow>
 ))}
 <TableRow className="font-bold">
 <TableCell>Total</TableCell>
 <TableCell className="text-right">
 {formatCurrency(aging?.totalOutstanding ?? 0)}
 </TableCell>
 <TableCell />
 <TableCell className="text-right text-warning">
 {formatCurrency(aging?.totalProvision ?? 0)}
 </TableCell>
 </TableRow>
 </TableBody>
 </Table>
 </div>
 </CardContent>
 </Card>
 </div>
 </TabsContent>

 <TabsContent value="products">
 <Card>
 <CardHeader>
 <CardTitle>Product Performance</CardTitle>
 <CardDescription>Portfolio breakdown by loan product</CardDescription>
 </CardHeader>
 <CardContent>
 <Table>
 <TableHeader>
 <TableRow>
 <TableHead>Product</TableHead>
 <TableHead className="text-center">Active Loans</TableHead>
 <TableHead className="text-right">Outstanding</TableHead>
 <TableHead className="text-right">PAR ({">"}30d)</TableHead>
 <TableHead className="text-right">PAR Rate</TableHead>
 </TableRow>
 </TableHeader>
 <TableBody>
 {productPerformance.length ? (
 productPerformance.map((product) => (
 <TableRow key={product.productId || product.code || product.name}>
 <TableCell>
 <div>
 <p className="font-medium">{product.name}</p>
 {product.code ? (
 <p className="text-sm text-muted-foreground">{product.code}</p>
 ) : null}
 </div>
 </TableCell>
 <TableCell className="text-center">{product.loanCount}</TableCell>
 <TableCell className="text-right">{formatCurrency(product.outstanding)}</TableCell>
 <TableCell className="text-right text-destructive">{formatCurrency(product.par)}</TableCell>
 <TableCell className="text-right">
 <span
 className={
 product.parRate > 10
 ? "text-destructive"
 : product.parRate > 5
 ? "text-warning"
 : "text-accent"
 }
 >
 {safeRate(product.parRate).toFixed(1)}%
 </span>
 </TableCell>
 </TableRow>
 ))
 ) : (
 <TableRow>
 <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
 No product rows for this scope.
 </TableCell>
 </TableRow>
 )}
 </TableBody>
 </Table>
 </CardContent>
 </Card>
 </TabsContent>

 <TabsContent value="branches">
 <Card>
 <CardHeader>
 <CardTitle>{scopedBranchId ? "Your branch" : "Branch Performance"}</CardTitle>
 <CardDescription>
 {scopedBranchId
 ? `Current portfolio and cumulative verified cash totals for ${scopeLabel}`
 : "Current portfolio and cumulative verified cash totals by branch"}
 </CardDescription>
 </CardHeader>
 <CardContent>
 <Table>
 <TableHeader>
 <TableRow>
 <TableHead>Branch</TableHead>
 <TableHead className="text-center">Active Loans</TableHead>
 <TableHead className="text-right">Disbursed</TableHead>
 <TableHead className="text-right">Collected</TableHead>
 <TableHead className="text-right">Outstanding</TableHead>
 <TableHead className="text-right">Collection Rate</TableHead>
 </TableRow>
 </TableHeader>
 <TableBody>
 {branchPerformanceDisplay.length ? (
 branchPerformanceDisplay.map((branch) => (
 <TableRow key={branch.branchId || branch.code || branch.name}>
 <TableCell>
 <div>
 <p className="font-medium">{branch.name}</p>
 {branch.code ? (
 <p className="text-sm text-muted-foreground">{branch.code}</p>
 ) : null}
 </div>
 </TableCell>
 <TableCell className="text-center">{branch.loanCount}</TableCell>
 <TableCell className="text-right">{formatCurrency(branch.disbursed)}</TableCell>
 <TableCell className="text-right text-accent">{formatCurrency(branch.collected)}</TableCell>
 <TableCell className="text-right">{formatCurrency(branch.outstanding)}</TableCell>
 <TableCell className="text-right">
 <span
 className={
 branch.collectionRate > 80
 ? "text-accent"
 : branch.collectionRate > 60
 ? "text-warning"
 : "text-destructive"
 }
 >
 {safeRate(branch.collectionRate).toFixed(1)}%
 </span>
 </TableCell>
 </TableRow>
 ))
 ) : (
 <TableRow>
 <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
 No branch performance data for this scope.
 </TableCell>
 </TableRow>
 )}
 </TableBody>
 </Table>
 </CardContent>
 </Card>
 </TabsContent>
 </Tabs>
 </>
 ) : !loading && !error ? (
 <Card>
 <CardContent className="py-10 text-center text-sm text-muted-foreground">
 No report data is available for the selected filters.
 </CardContent>
 </Card>
 ) : null}
 </div>
 </main>
 </>
 );
}
