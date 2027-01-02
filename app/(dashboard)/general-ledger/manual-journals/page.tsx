import { ManualJournalsClient } from "@/components/general-ledger/manual-journals-client";
import { requireGeneralLedgerAccess } from "@/lib/general-ledger-access";

export default async function ManualJournalsPage() {
  await requireGeneralLedgerAccess();

  return <ManualJournalsClient />;
}
