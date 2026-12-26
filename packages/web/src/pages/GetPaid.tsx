import { useConnection } from "wagmi";
import { INVOICES } from "../lib/chain";
import { useCompany, useGetPaid } from "../lib/account";
import { useAmounts, useCanPay, useInvoices } from "../lib/runs";
import { useSession } from "../lib/session";
import { payMeMessage } from "../lib/username";
import { buttonLook, Group, Hero, Page } from "../ui";
import { LockHead } from "../ui/Access";
import { Copy } from "../ui/Copy";
import { InvoiceList } from "./Bills";
import { ReadError } from "./Runs";

/** The bills other businesses pay to this one. They create them, so this page only reads. */
export function GetPaid() {
  const { address } = useConnection();
  const session = useSession();
  const pays = useCanPay(address);
  const { company } = useCompany();
  const { data: records, error, refetch } = useGetPaid();
  const chain = useInvoices();
  const incoming = new Map((records ?? []).map((record) => [record.onchainInvoiceId, record]));
  const invoices = chain.invoices.filter((invoice) => incoming.has(invoice.id));
  const amounts = useAmounts(invoices.map((invoice) => invoice.net), INVOICES, address, session.unlocked);
  const count = (status: string) => (records ? records.filter((record) => record.status === status).length : "–");
  if (!company) return null;
  const problem = error ?? chain.error ?? amounts.error;
  return (
    <Page head={<LockHead title="Get paid" canUnlock={invoices.length > 0} />} aside={
      <>
        <Hero name={company.name} facts={[{ name: "Awaiting payment", value: count("APPROVED") }, { name: "Payment sent", value: count("PAID") }]}>
          <p className="text-[1.75rem] leading-tight font-semibold tracking-[-0.03em] wrap-anywhere">@{company.username}</p>
        </Hero>
        <div className="mt-3 grid gap-2 min-[22.5rem]:grid-cols-2"><Copy text={`@${company.username}`} look={`${buttonLook()} h-12 px-3!`}>Copy username</Copy><Copy text={payMeMessage(company.name, company.username)} look={`${buttonLook("quiet")} h-12 px-3!`}>Copy message</Copy></div>
        <p className="mt-3 px-1 text-sm text-muted">A business adds you as a supplier with this username. Then its bills to you show up here.</p>
      </>
    }>
      <div className="grid gap-4">
        {problem && <ReadError error={problem} retry={() => { void refetch(); chain.refetch(); amounts.refetch(); }} />}
        {records?.length === 0 ? <Group title="No incoming bills yet"><p className="py-5 text-muted">Share @{company.username} with businesses that need to pay you.</p></Group>
          : invoices.length > 0 ? <InvoiceList title="Incoming bills" invoices={invoices} incoming={incoming} query="?view=private" net={amounts.read} />
          : !problem && <p role="status" className="px-1 text-muted">Reading your bills</p>}
        {!pays.isLoading && !pays.payroll && !pays.bills && <Group title="Paying from this account"><p className="py-5 text-muted">This test version has one shared pair of payment contracts, and only the wallet that owns them can pay. With yours you can get paid, and set up employees and suppliers.</p></Group>}
      </div>
    </Page>
  );
}
