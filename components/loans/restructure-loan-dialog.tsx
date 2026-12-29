"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, apiErrorMessage } from "@/lib/api-client";
import { formatCurrency } from "@/lib/formatters";
import { loanCustomerLabel } from "@/lib/loan-display";
import type { LoanListRow } from "@/lib/loan-adapters";

type Preview = {
 preview_token: string;
 pricing: {
  interest_amount: number; fees_amount: number; processing_fee: number | null;
  interest_delta: number; processing_fee_delta: number; insurance_fee_delta: number;
  fee_journals: Record<string, { original_journal_id: number; display_lines: { account: string; debit: number; credit: number }[] }>;
 };
 outstanding: number;
 total_repayment: number;
 installment_amount: number;
 remaining_installments: number;
 retained_installments: number;
 maturity_date: string;
 schedule: { due_date: string; total_due: number; penalty_due: number; balance_due: number }[];
};

export function RestructureLoanDialog({ loan, onClose, onSaved }: {
 loan: LoanListRow;
 onClose: () => void;
 onSaved: () => void;
}) {
 const [count, setCount] = useState(String(loan.repayment_count || 12));
 const [frequency, setFrequency] = useState<string>(loan.repayment_frequency || "monthly");
 const [date, setDate] = useState(() => {
  const next = new Date();
  next.setMonth(next.getMonth() + 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
 });
 const [interest, setInterest] = useState(String(loan.interest_amount));
 const [processingFee, setProcessingFee] = useState("");
 const [insuranceFee, setInsuranceFee] = useState("");
 const [reason, setReason] = useState("");
 const [preview, setPreview] = useState<Preview | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState("");
 const payload = {
  remaining_installments: Number(count), repayment_frequency: frequency, first_due_date: date, reason,
  ...(interest.trim() !== "" ? { interest_amount: interest } : {}),
  ...(processingFee.trim() !== "" ? { processing_fee: processingFee } : {}),
  ...(insuranceFee.trim() !== "" ? { insurance_fee: insuranceFee } : {}),
 };

 async function submit(confirm: boolean) {
  setBusy(true);
  setError("");
  try {
   const response = await apiFetch(`/api/loans/${encodeURIComponent(loan.id)}/restructure${confirm ? "" : "/preview"}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirm ? { ...payload, preview_token: preview?.preview_token } : payload),
   });
   const json = await response.json().catch(() => ({}));
   if (!response.ok) {
    const details = json.error?.details ?? json.details?.errors ?? json.details;
    const entries = details && typeof details === "object" ? Object.values(details).flat() : [];
    const first = entries.map((v) => typeof v === "string" ? v : v && typeof v === "object" && "message" in v ? v.message : null).find((v) => typeof v === "string");
    throw new Error(typeof first === "string" ? first : apiErrorMessage(json.error ?? json, "Could not restructure loan."));
   }
   if (confirm) {
    toast.success("Loan repayment schedule restructured.");
    onSaved();
    onClose();
   } else {
    setPreview(json.preview);
   }
  } catch (e) {
   setError(e instanceof Error ? e.message : "Could not restructure loan.");
  } finally { setBusy(false); }
 }

 return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
  <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
   <DialogHeader>
    <DialogTitle>Restructure loan</DialogTitle>
    <DialogDescription>{loanCustomerLabel(loan)} · {loan.loan_number || loan.id}</DialogDescription>
   </DialogHeader>
   <p className="text-sm text-muted-foreground">Adjust the remaining schedule and optional pricing. Existing payments and principal are preserved.</p>
   {!preview ? <div className="space-y-4">
    <label className="block space-y-1 text-sm">Remaining installments
     <Input type="number" min={1} max={120} value={count} onChange={(e) => setCount(e.target.value)} />
    </label>
    <label className="block space-y-1 text-sm">Repayment frequency
     <Select value={frequency} onValueChange={setFrequency}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
       {["daily", "weekly", "bi_weekly", "monthly"].map((value) =>
        <SelectItem key={value} value={value}>{value === "bi_weekly" ? "Every two weeks" : value[0].toUpperCase() + value.slice(1)}</SelectItem>)}
      </SelectContent>
     </Select>
    </label>
    <label className="block space-y-1 text-sm">First new due date
     <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
    </label>
    <label className="block space-y-1 text-sm">New contractual interest (TZS)
     <Input type="number" min={0} step="0.01" value={interest} onChange={(e) => setInterest(e.target.value)} />
    </label>
    <label className="block space-y-1 text-sm">New processing fee (TZS, optional)
     <Input type="number" min={0} step="0.01" placeholder="Leave blank to keep current fee" value={processingFee} onChange={(e) => setProcessingFee(e.target.value)} />
    </label>
    <label className="block space-y-1 text-sm">New insurance fee (TZS, optional)
     <Input type="number" min={0} step="0.01" placeholder="Leave blank to keep current fee" value={insuranceFee} onChange={(e) => setInsuranceFee(e.target.value)} />
    </label>
    <p className="text-xs text-muted-foreground">Pricing changes require reconciled ledger records and approved fee mappings. Paid or accrued interest and previously paid fees cannot be reduced here.</p>
    <label className="block space-y-1 text-sm">Reason for restructuring
     <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Enter the approved reason" maxLength={1000} />
    </label>
   </div> : <div className="space-y-2 text-sm">
    <p>Outstanding balance · {formatCurrency(preview.outstanding)}</p>
    <p>New contract total · {formatCurrency(preview.total_repayment)}</p>
    <p>Contractual interest · {formatCurrency(preview.pricing.interest_amount)} ({formatCurrency(preview.pricing.interest_delta)} change)</p>
    <p>Total fees · {formatCurrency(preview.pricing.fees_amount)} </p>
    <p>Processing fee change · {formatCurrency(preview.pricing.processing_fee_delta)}</p>
    <p>Insurance fee change · {formatCurrency(preview.pricing.insurance_fee_delta)}</p>
    <p>New regular installment · {formatCurrency(preview.installment_amount)}</p>
    <p>{preview.remaining_installments} remaining installments · maturity {preview.maturity_date}</p>
    <p>{preview.retained_installments} paid or partially paid schedule rows retained.</p>
    <div className="max-h-44 overflow-y-auto rounded border p-2">
     {preview.schedule.map((row, i) => <div key={i} className="flex justify-between gap-2 border-b py-1">
      <span>{row.due_date}</span><span>{formatCurrency(row.balance_due)}{row.penalty_due > 0 ? " incl. penalty" : ""}</span>
     </div>)}
    </div>
    {Object.entries(preview.pricing.fee_journals ?? {}).map(([component, journal]) =>
     <div key={component} className="rounded border p-2">
      <p className="font-medium">Ledger adjustment · {component.replaceAll("_", " ")}</p>
      <p className="text-xs text-muted-foreground">Based on original journal #{journal.original_journal_id}</p>
      {journal.display_lines.map((line, index) => <div key={index} className="flex justify-between gap-2 py-1">
       <span>{line.account}</span><span>{line.debit > 0 ? "Dr" : "Cr"} {formatCurrency(line.debit || line.credit)}</span>
      </div>)}
     </div>)}
    <p className="text-muted-foreground">Confirming replaces the unpaid schedule. The change and reason are recorded in the audit log.</p>
   </div>}
   {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
   <DialogFooter>
    <Button variant="outline" disabled={busy} onClick={() => preview ? setPreview(null) : onClose()}>{preview ? "Edit details" : "Cancel"}</Button>
    <Button disabled={busy || !Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > 120 || !date || !interest.trim() || !Number.isFinite(Number(interest)) || Number(interest) < 0 || (processingFee !== "" && (!Number.isFinite(Number(processingFee)) || Number(processingFee) < 0)) || (insuranceFee !== "" && (!Number.isFinite(Number(insuranceFee)) || Number(insuranceFee) < 0)) || reason.trim().length < 10}
     onClick={() => void submit(Boolean(preview))}>{busy ? "Please wait…" : preview ? "Confirm restructure" : "Preview schedule"}</Button>
   </DialogFooter>
  </DialogContent>
 </Dialog>;
}
