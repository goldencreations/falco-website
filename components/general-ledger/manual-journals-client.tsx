"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Plus, RefreshCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatApiResponseError } from "@/lib/falco-api";
import { extractBranchesList } from "@/lib/branch-adapters";
import { useSessionUser } from "@/lib/use-session-user";

type Account = { id: number; code: string; name: string; is_active: boolean; is_postable: boolean };
type Branch = { id: string; name: string };
type Line = { account_id: string; debit: string; credit: string; description: string };
type JournalLine = { account_id: number; debit: string; credit: string; description?: string; account?: Account };
type Journal = { id: number; journal_number: string; transaction_date: string; narration: string; status: string; created_by: number | string; lines?: JournalLine[] };
type Page = { data: Journal[]; current_page: number; last_page: number };

const newLine = (): Line => ({ account_id: "", debit: "", credit: "", description: "" });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const minor = (value: string) => {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value || "0")) return NaN;
  const [whole, fraction = ""] = (value || "0").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
};
const formatAmount = (value: string) => {
  const [whole, fraction] = value.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction === undefined ? "" : `.${fraction}`);
};
const parseAmount = (value: string) => {
  const raw = value.replaceAll(",", "");
  return /^\d{0,16}(\.\d{0,2})?$/.test(raw) ? raw : null;
};
const money = (value: number) => (value / 100).toLocaleString("en-TZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/general-ledger/${path}`, { ...options, cache: "no-store", headers: { "Content-Type": "application/json", ...options?.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(formatApiResponseError(body, "Unable to complete the journal request."));
  return body as T;
}

export function ManualJournalsClient() {
  const { user } = useSessionUser();
  const isAdmin = ["admin", "super_admin"].includes(String(user?.role));
  const canSubmit = isAdmin || !!user?.permissions?.includes("gl.post");
  const canApprove = isAdmin || !!user?.permissions?.includes("gl.approve");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branch, setBranch] = useState("");
  const [date, setDate] = useState(today);
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine(), newLine()]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [journals, setJournals] = useState<Journal[]>([]);
  const [selected, setSelected] = useState<Journal | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requestKey = useRef<string | null>(null);
  const debits = lines.reduce((sum, line) => sum + minor(line.debit), 0);
  const credits = lines.reduce((sum, line) => sum + minor(line.credit), 0);
  const valid = Number.isFinite(debits) && debits > 0 && debits === credits && lines.every((line) => line.account_id && ((minor(line.debit) > 0) !== (minor(line.credit) > 0)));

  const reload = useCallback(async () => {
    const result = await api<Page>(`journals?source_module=manual_request&page=${page}`);
    setJournals(result.data); setLastPage(result.last_page);
  }, [page]);

  useEffect(() => {
    void reload().catch((reason) => setError(reason.message));
  }, [reload]);
  useEffect(() => {
    void api<{ data: Account[] }>("accounts").then((result) => setAccounts(result.data.filter((a) => a.is_active && a.is_postable))).catch((reason) => setError(reason.message));
    void fetch("/api/falco/branches").then((response) => response.ok ? response.json() : null)
      .then((result) => { if (result) setBranches(extractBranchesList(result)); }).catch(() => undefined);
  }, []);

  function changeLine(index: number, field: keyof Line, value: string) {
    requestKey.current = null;
    setLines((current) => current.map((line, i) => i === index ? {
      ...line, [field]: value,
      ...(field === "debit" && Number(value) > 0 ? { credit: "" } : {}),
      ...(field === "credit" && Number(value) > 0 ? { debit: "" } : {}),
    } : line));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setBusy(true); setError(""); setNotice("");
    requestKey.current ??= crypto.randomUUID();
    try {
      await api("journals", { method: "POST", body: JSON.stringify({
        transaction_date: date, narration, idempotency_key: requestKey.current,
        lines: lines.map((line) => ({ account_id: Number(line.account_id), debit: line.debit || "0", credit: line.credit || "0", description: line.description || null, branch_id: branch || null })),
      }) });
      requestKey.current = null; setLines([newLine(), newLine()]); setNarration("");
      setNotice("Journal submitted for approval. It has not affected the reports.");
      setPage(1);
      if (page === 1) await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Submission failed."); }
    finally { setBusy(false); }
  }

  async function openJournal(id: number) {
    setError(""); setNotice("");
    try { setSelected((await api<{ data: Journal }>(`journals/${id}`)).data); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to open journal."); }
  }

  async function approve() {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`journals/${selected.id}/approve`, { method: "POST" });
      setConfirmOpen(false); setSelected(null); setNotice("Journal approved and posted."); await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Approval failed."); }
    finally { setBusy(false); }
  }

  return <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-muted/25">
    <header className="flex min-h-16 items-center gap-3 border-b bg-background px-4">
      <SidebarTrigger /><div><h1 className="font-semibold">Manual Journals</h1><p className="text-xs text-muted-foreground">Submit and approve accounting adjustments.</p></div>
    </header>
    <main className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
      {error && <div className="flex gap-2 rounded-md border border-destructive/30 p-3 text-sm text-destructive"><AlertCircle className="size-4" />{error}</div>}
      {notice && <div className="rounded-md border border-emerald-300 p-3 text-sm text-emerald-800">{notice}</div>}
      {canSubmit && <Card><CardHeader><CardTitle>New manual journal</CardTitle></CardHeader><CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div><Label>Transaction date</Label><Input type="date" required value={date} onChange={(e) => { requestKey.current = null; setDate(e.target.value); }} /></div>
            <div><Label>Branch</Label><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={branch} onChange={(e) => { requestKey.current = null; setBranch(e.target.value); }}>
              <option value="">Head Office / unassigned</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select></div>
          </div>
          <div><Label>Narration</Label><Textarea required maxLength={1000} value={narration} onChange={(e) => { requestKey.current = null; setNarration(e.target.value); }} placeholder="Explain the adjustment" /></div>
          {lines.map((line, index) => <div key={index} className="grid gap-2 rounded-md border p-3 md:grid-cols-[2fr_1fr_1fr_auto]">
            <div><Label>Account</Label><select required className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={line.account_id} onChange={(e) => changeLine(index, "account_id", e.target.value)}>
              <option value="">Choose account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select></div>
            <div><Label>Debit</Label><Input inputMode="decimal" value={formatAmount(line.debit)} onChange={(e) => { const value = parseAmount(e.target.value); if (value !== null) changeLine(index, "debit", value); }} /></div>
            <div><Label>Credit</Label><Input inputMode="decimal" value={formatAmount(line.credit)} onChange={(e) => { const value = parseAmount(e.target.value); if (value !== null) changeLine(index, "credit", value); }} /></div>
            <Button type="button" variant="ghost" disabled={lines.length <= 2} onClick={() => { requestKey.current = null; setLines(lines.filter((_, i) => i !== index)); }} aria-label="Remove line"><Trash2 className="size-4" /></Button>
            <div className="md:col-span-3"><Input placeholder="Line memo (optional)" value={line.description} onChange={(e) => changeLine(index, "description", e.target.value)} /></div>
          </div>)}
          <Button type="button" variant="outline" onClick={() => { requestKey.current = null; setLines([...lines, newLine()]); }}><Plus className="size-4" />Add row</Button>
          <div className="flex flex-wrap gap-4 text-sm"><span>Debits TZS {money(debits)}</span><span>Credits TZS {money(credits)}</span><span>Difference TZS {money(debits - credits)}</span></div>
          <Button disabled={busy || !valid || !narration.trim()}>Submit for approval</Button>
        </form>
      </CardContent></Card>}
      <Card><CardHeader className="flex flex-row items-center justify-between"><CardTitle>Journal requests</CardTitle><Button variant="outline" size="sm" onClick={() => void reload().catch((reason) => setError(reason.message))}><RefreshCcw className="size-4" />Refresh</Button></CardHeader>
        <CardContent className="space-y-3"><Table><TableHeader><TableRow><TableHead>Voucher</TableHead><TableHead>Date</TableHead><TableHead>Narration</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{journals.map((j) => <TableRow key={j.id}><TableCell className="font-mono text-xs">{j.journal_number}</TableCell><TableCell>{j.transaction_date.slice(0, 10)}</TableCell><TableCell>{j.narration}</TableCell><TableCell><Badge variant="secondary">{j.status.replaceAll("_", " ")}</Badge></TableCell><TableCell><Button size="sm" variant="outline" onClick={() => void openJournal(j.id)}>Review</Button></TableCell></TableRow>)}</TableBody>
        </Table><div className="flex items-center gap-3"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">{page} / {lastPage}</span><Button size="sm" variant="outline" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>Next</Button></div></CardContent>
      </Card>
      {selected && <Card><CardHeader><CardTitle>Review {selected.journal_number}</CardTitle></CardHeader><CardContent className="space-y-3"><p>{selected.narration}</p>
        {selected.lines?.map((line, i) => <div className="flex flex-wrap gap-3 border-b py-2 text-sm" key={i}><span>{line.account?.code} {line.account?.name}</span><span>Debit {line.debit}</span><span>Credit {line.credit}</span><span>{line.description}</span></div>)}
        <div className="flex gap-2"><Button variant="outline" onClick={() => setSelected(null)}>Close</Button>
          {canApprove && selected.status === "pending_approval" && (isAdmin || String(selected.created_by) !== String(user?.id)) && <Button disabled={busy} onClick={() => { setError(""); setConfirmOpen(true); }}>Approve &amp; Post</Button>}
        </div></CardContent></Card>}
      <Dialog open={confirmOpen} onOpenChange={(open) => { if (!busy) setConfirmOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve and post journal</DialogTitle>
            <DialogDescription>Posting records this journal in the General Ledger and affects financial reports.</DialogDescription>
          </DialogHeader>
          {selected && <div className="space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
            <p className="font-medium">{selected.journal_number}</p>
            <p className="text-muted-foreground">{selected.narration}</p>
            <p>Transaction date {selected.transaction_date.slice(0, 10)}</p>
          </div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button disabled={busy} onClick={() => void approve()}>{busy ? "Posting…" : "Confirm and post"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  </div>;
}
