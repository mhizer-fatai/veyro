import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { useCompany, useGetPaid } from "../lib/account";
import { INVOICE } from "../lib/invoices";
import { useAmounts, type Invoice } from "../lib/runs";
import { useSession } from "../lib/session";
import { payMeMessage } from "../lib/username";
import { asAddress, useVaults } from "../lib/vaults";
import { buttonLook, Group, Page, Total } from "../ui";
import { LockHead } from "../ui/Access";
import { Copy } from "../ui/Copy";
import { InvoiceList } from "./Bills";
import { ReadError } from "./Runs";

const ZERO = `0x${"0".repeat(64)}` as Hex;
const seconds = (value?: string | null) => BigInt(Number.isFinite(Date.parse(value ?? "")) ? Math.floor(Date.parse(value!) / 1000) : 0);

/** The bills other businesses pay to this one. They create them, so this page only reads. Each bill lives on its buyer's bills vault; the server tells us which one. */
export function GetPaid() {
  const { address } = useConnection();
  const session = useSession();
  const { company } = useCompany();
  const { payroll, bills } = useVaults();
  const { data: records, error, refetch } = useGetPaid();
  const incoming = new Map((records ?? []).map((record) => [record.onchainInvoiceId, record]));

  // Every encrypted amount on an incoming bill is read through the buyer's own bills vault.
  const contractByHandle = new Map<Hex, Address>();
  for (const record of records ?? []) {
    const buyer = asAddress(record.buyerInvoicePayAddress);
    if (!buyer) continue;
    for (const handle of [record.amountHandle, record.whtHandle, record.netHandle]) if (handle) contractByHandle.set(handle.toLowerCase() as Hex, buyer);
  }
  const handles = [...contractByHandle.keys()];
  const amounts = useAmounts(handles, (handle) => contractByHandle.get(handle.toLowerCase() as Hex), address, session.unlocked);

  // The chain's invoice shape, built from the records the server keeps for this supplier.
  const invoices = (records ?? []).flatMap((record): Invoice[] => {
    const { amountHandle: amount, whtHandle: wht, netHandle: net } = record;
    if (!amount || !wht || !net) return [];
    return [{
      id: record.onchainInvoiceId,
      referenceHash: (record.referenceHash ?? ZERO) as Hex,
      vendor: (address ?? "0x0000000000000000000000000000000000000000") as Address,
      whtBps: record.whtBps ?? 0,
      createdAt: seconds(record.createdAt),
      paidAt: seconds(record.paidAt),
      status: record.status === "PAID" ? INVOICE.PAID : record.status === "CANCELLED" ? INVOICE.CANCELLED : INVOICE.CREATED,
      amount,
      wht,
      net,
      solvencyCheckRequested: false,
      solvencyCertified: false,
      solvencyPassed: false,
      reservationActive: false,
      solvencyEpoch: 0n,
      solvent: ZERO as Hex,
    }];
  });

  const count = (status: string) => (records ? records.filter((record) => record.status === status).length : "–");
  if (!company) return null;
  const problem = error ?? amounts.error;
  // Incoming bills live on their buyer's bills vault, so one permit must also cover those vaults.
  const buyerContracts = [...new Set((records ?? []).map((record) => asAddress(record.buyerInvoicePayAddress)).filter((one): one is Address => !!one))];
  const href = (invoice: Invoice) => {
    const record = incoming.get(invoice.id);
    const buyer = asAddress(record?.buyerInvoicePayAddress);
    // The buyer's bills vault was created at a known block: the bill page scans from there.
    const from = record?.buyerInvoicePayCreatedBlock != null ? `&billsFrom=${BigInt(record.buyerInvoicePayCreatedBlock) + 1n}` : "";
    return `/app/bills/${invoice.id}?view=private${buyer ? `&bills=${buyer}` : ""}${from}`;
  };
  return (
    <Page head={<LockHead title="Get paid" canUnlock={invoices.length > 0} onUnlock={() => void session.unlock(buyerContracts)} />} aside={
      <>
        <Total name={company.name} parts={[{ name: "Awaiting payment", text: count("APPROVED") }, { name: "Payment sent", text: count("PAID") }]}>
          <p className="mt-2 mb-4 text-[1.75rem] leading-tight font-semibold tracking-[-0.03em] wrap-anywhere">@{company.username}</p>
        </Total>
        <div className="mt-3 grid gap-2 min-[22.5rem]:grid-cols-2"><Copy text={`@${company.username}`} look={`${buttonLook()} h-12 px-3!`}>Copy username</Copy><Copy text={payMeMessage(company.name, company.username)} look={`${buttonLook("quiet")} h-12 px-3!`}>Copy message</Copy></div>
        <p className="mt-3 px-1 text-sm text-muted">A business adds you as a business partner with this username. Then its bills to you show up here.</p>
      </>
    }>
      <div className="dash">
        {problem && <ReadError error={problem} retry={() => { void refetch(); amounts.refetch(); }} />}
        {records?.length === 0 ? <Group title="No incoming bills yet"><p className="py-5 text-muted">Share @{company.username} with businesses that need to pay you.</p></Group>
          : invoices.length > 0 ? <InvoiceList title="Incoming bills" invoices={invoices} incoming={incoming} href={href} net={amounts.read} />
          : !problem && <p role="status" className="px-1 text-muted">Reading your bills</p>}
        {records && records.length > 0 && invoices.length === 0 && !problem && <p className="px-1 text-sm text-muted">These bills were recorded before bills vaults existed, so their amounts cannot be read.</p>}
        {!payroll && !bills && <Group title="Paying from this account"><p className="py-5 text-muted">You can get paid with your username now. To run payroll and pay bills too, create your vaults from the dashboard.</p></Group>}
      </div>
    </Page>
  );
}
