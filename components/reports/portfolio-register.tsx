"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/lib/formatters";

type Filters = { branchId?: string; loanOfficerId?: string; productId?: string };
type PortfolioRow = {
  loan_number: string;
  customer_number: string | null;
  phone_number: string | null;
  business_name: string | null;
  principal_outstanding: number;
  interest_outstanding: number;
  fees_outstanding: number;
  penalty_outstanding: number;
  disbursement_date: string | null;
  maturity_date: string | null;
  next_due_date: string | null;
  next_due_amount: number | null;
  customer_name: string;
  branch_name: string | null;
  loan_officer: string;
  product_name: string | null;
  principal: number;
  outstanding_amount: number;
  days_in_arrears: number;
  classification: string;
  provision_amount: number;
  status: string;
};

export function PortfolioRegister({ branchId, loanOfficerId, productId }: Filters) {
  return <PortfolioRegisterPage key={JSON.stringify([branchId, loanOfficerId, productId])} branchId={branchId} loanOfficerId={loanOfficerId} productId={productId} />;
}

function PortfolioRegisterPage({ branchId, loanOfficerId, productId }: Filters) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const [rows, setRows] = useState<PortfolioRow[]>([]);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), page_size: "50" });
    if (query) params.set("search", query);
    if (branchId) params.set("branch_id", branchId);
    if (loanOfficerId) params.set("loan_officer_id", loanOfficerId);
    if (productId) params.set("product_id", productId);
    setLoading(true);
    setError(null);
    void fetch(`/api/reports/portfolio-details?${params}`, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message ?? "Could not load portfolio details.");
        if (controller.signal.aborted) return;
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setTotal(data.meta?.total ?? 0);
        setLastPage(data.meta?.last_page ?? 1);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setRows([]);
          setError(reason instanceof Error ? reason.message : "Could not load portfolio details.");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, query, branchId, loanOfficerId, productId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Customer and loan register</CardTitle>
        <CardDescription>Current outstanding loans for the selected filters. Officer assignments come from the group or loan application. Unassigned loans need review.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Input
          aria-label="Search customer or loan"
          placeholder="Search customer name, number, phone or loan"
          value={search}
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
          className="max-w-md"
        />
        {error ? <p className="text-sm text-destructive">{error}</p> : loading ? <p className="text-sm text-muted-foreground">Loading loans…</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">No loans match these filters.</p> : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>{["Customer", "Loan number", "Branch", "Loan officer", "Product", "Principal", "Outstanding", "Days in arrears", "Classification", "Provision", "Status"].map((heading) => <TableHead key={heading}>{heading}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{rows.map((row) => (
                <TableRow key={row.loan_number}>
                  <TableCell>
                    <details>
                      <summary className="cursor-pointer font-medium text-primary">{row.customer_name || row.business_name || "—"}</summary>
                      <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
                        <div>Customer number · {row.customer_number ?? "—"}</div>
                        <div>Phone · {row.phone_number ?? "—"}</div>
                        {row.business_name ? <div>Business · {row.business_name}</div> : null}
                        <div>Disbursed · {row.disbursement_date?.slice(0, 10) ?? "—"}</div>
                        <div>Maturity · {row.maturity_date?.slice(0, 10) ?? "—"}</div>
                        <div>Principal outstanding · {formatCurrency(Number(row.principal_outstanding))}</div>
                        <div>Interest outstanding · {formatCurrency(Number(row.interest_outstanding))}</div>
                        <div>Fees outstanding · {formatCurrency(Number(row.fees_outstanding))}</div>
                        <div>Penalties outstanding · {formatCurrency(Number(row.penalty_outstanding))}</div>
                        <div>Next due · {row.next_due_date?.slice(0, 10) ?? "—"} {row.next_due_amount != null ? formatCurrency(Number(row.next_due_amount)) : ""}</div>
                      </dl>
                    </details>
                  </TableCell><TableCell>{row.loan_number}</TableCell>
                  <TableCell>{row.branch_name ?? "—"}</TableCell><TableCell>{row.loan_officer}</TableCell>
                  <TableCell>{row.product_name ?? "—"}</TableCell><TableCell>{formatCurrency(Number(row.principal))}</TableCell>
                  <TableCell>{formatCurrency(Number(row.outstanding_amount))}</TableCell><TableCell>{row.days_in_arrears}</TableCell>
                  <TableCell className="capitalize">{row.classification.replace(/_/g, " ")}</TableCell>
                  <TableCell>{formatCurrency(Number(row.provision_amount))}</TableCell><TableCell className="capitalize">{row.status.replace(/_/g, " ")}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>{total.toLocaleString()} loans · Page {page} of {lastPage}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={loading || page >= lastPage} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
