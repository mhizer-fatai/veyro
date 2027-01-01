import { ArrowDownUp, FileText, LockKeyhole, Users, type LucideIcon } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Address } from "viem";
import { useConnection, usePublicClient } from "wagmi";
import { CHAIN_ID, CUSDC, USDC } from "../lib/chain";
import { inks } from "../lib/dashboard";
import { formatAmount, parseAmount } from "../lib/payroll";
import { cusdcAbi, erc20Abi, useFunds, type Pot } from "../lib/runs";
import { useSession } from "../lib/session";
import { useAction, useSend } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { AccountCard, Box, Button, field, FieldError, Group, Page, Problem, Total } from "../ui";
import { LockHead } from "../ui/Access";
import { ReadError } from "./Runs";

const TEST_USDC = 10_000_000_000n; // 10,000

export function Funds() {
  const { address } = useConnection();
  return address ? <OwnerFunds address={address} /> : null;
}

function OwnerFunds({ address }: { address: Address }) {
  const session = useSession();
  const { vault, invoices: invoicePay } = useVaults();
  const [params, setParams] = useSearchParams();
  const pot: Pot = params.get("for") === "bills" ? "bills" : "payroll";
  const destination = pot === "payroll" ? vault : invoicePay;
  const funds = useFunds(address, session.unlocked, pot);
  const client = usePublicClient({ chainId: CHAIN_ID });
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const [target, setTarget] = useState("");
  const label = (key: string, idle: string) => (target === key && step ? step : idle);

  const getTestUsdc = () => {
    setTarget("test");
    return run((s) => { s("Confirm in your wallet"); return write({ address: USDC, abi: erc20Abi, chainId: CHAIN_ID, functionName: "mint", args: [address, TEST_USDC] }); });
  };
  const convert = (amount: bigint) => {
    setTarget("convert");
    return run(async (s, confirm) => {
      const allowed = await client!.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [address, CUSDC] });
      if (allowed < amount) {
        s("Approve USDC in your wallet, 1 of 2");
        await confirm(await write({ address: USDC, abi: erc20Abi, chainId: CHAIN_ID, functionName: "approve", args: [CUSDC, amount] }));
        s("Convert in your wallet, 2 of 2");
      } else s("Confirm in your wallet");
      return write({ address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID, functionName: "wrap", args: [address, amount] });
    });
  };
  const send = (amount: bigint) => {
    if (!destination) return Promise.resolve(undefined);
    setTarget("send");
    return run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: CUSDC, userAddress: address });
      s("Confirm in your wallet");
      const token = { address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID } as const;
      return pot === "payroll" ? write({ ...token, functionName: "confidentialTransferAndCall", args: [destination, encryptedValues[0]!, inputProof, "0x"] })
        : write({ ...token, functionName: "confidentialTransfer", args: [destination, encryptedValues[0]!, inputProof] });
    });
  };

  return (
    <Page head={<LockHead title="Funds" />}>
      <div className="dash">
      <Total name={`Left for ${pot}`} value={funds.left} ink={inks[pot]} parts={[{ name: pot === "payroll" ? "Paid to people" : "Paid to business partners", amount: funds.paidNet, ink: "var(--color-muted)" }, { name: "Tax reserved", amount: funds.reservedTax, ink: "var(--color-gold)" }, { name: "Added", amount: funds.added }]} />
      <Group bare title="Accounts"><div className="accounts" role="group" aria-label="Which money">
        {(["payroll", "bills"] as const).map((one) => <AccountCard key={one} icon={one === "payroll" ? Users : FileText} name={one === "payroll" ? "Payroll" : "Bills"} note={one === "payroll" ? "Pays your people" : "Pays your business partners"} picked={pot === one} disabled={busy} onClick={() => setParams(one === "bills" ? { for: one } : {}, { replace: true })} />)}
      </div></Group>
      {funds.error && <ReadError error={funds.error} retry={funds.refetch} />}
      {funds.hiddenDeposits > 0 && <p className="px-1 text-sm text-muted">{funds.hiddenDeposits} {funds.hiddenDeposits === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
      {error && <Problem>{error}</Problem>}
      <div className="grid gap-[inherit] lg:grid-cols-2">
      <Step icon={ArrowDownUp} title="1. Convert USDC to cUSDC" note="Anyone can see how much you convert. Convert more than you plan to send, so the two amounts do not match.">
        <AmountForm id="convert" label="Amount to convert" max={funds.usdc} unit="USDC" busy={busy} button={label("convert", "Convert")} quiet onSubmit={convert} />
        <button type="button" className="mt-2 h-11 text-sm font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-55" disabled={busy} onClick={getTestUsdc}>{label("test", "Get 10,000 test USDC")}</button>
      </Step>
      <Step icon={LockKeyhole} title={`2. Send cUSDC to ${pot}`} note={`This amount is encrypted. You cannot withdraw it later. It only leaves as ${pot === "payroll" ? "pay" : "payments to business partners"}. Payroll and bills keep separate money.`}>
        {session.unlocked ? <AmountForm id="send" label="Amount to send" max={funds.inWallet} shown={funds.inWalletSeen} unit="cUSDC" busy={busy} button={label("send", `Send to ${pot}`)} onSubmit={send} />
          : <p className="font-medium">Unlock amounts first, so Veyro can check your balance.</p>}
      </Step>
      </div>
      </div>
    </Page>
  );
}

function Step({ icon: Icon, title, note, children }: { icon: LucideIcon; title: string; note: string; children: ReactNode }) {
  return <Box title={<span className="flex items-center gap-2"><Icon className="size-5 shrink-0 text-brand" aria-hidden="true" />{title}</span>}><p className="text-muted">{note}</p><div className="mt-5">{children}</div></Box>;
}

function AmountForm({ id, label, max, shown, unit, busy, button, quiet, onSubmit }: { id: string; label: string; max?: bigint; shown?: bigint; unit: string; busy: boolean; button: string; quiet?: boolean; onSubmit: (amount: bigint) => Promise<unknown> }) {
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // Worked out on every render, so a balance that arrives a moment later (or a cap that changed)
  // updates the message instead of leaving an old "more than your 0.00" behind.
  const amount = parseAmount(value);
  const over = max !== undefined && amount !== null && amount > max ? `That is more than your ${formatAmount(max)} ${unit}` : null;
  const message = over ?? problem;
  // `max` is the balance known right now — what the form checks against and needs before it sends.
  // `shown` is what to print while the fresh balance is still being decrypted: the last one.
  const balance = max ?? shown;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (max === undefined) return;
    if (amount === null) {
      setProblem("Enter an amount");
      return;
    }
    if (amount > max) return;
    setProblem(null);
    if (await onSubmit(amount)) setValue("");
  };
  return (
    <form onSubmit={submit} noValidate>
      <div className="flex items-baseline justify-between gap-4 text-sm"><label htmlFor={id} className="font-medium">{label}, {unit}</label><span className="text-muted">{balance !== undefined && <>You have <span>{formatAmount(balance)}</span></>}</span></div>
      <div className="mt-1.5 flex gap-3">
        <input id={id} className={field} inputMode="decimal" autoComplete="off" value={value} disabled={busy} aria-invalid={!!message} aria-describedby={message ? `${id}-error` : undefined} onChange={(e) => { setValue(e.target.value); setProblem(null); }} />
        <Button type="submit" kind={quiet ? "quiet" : "primary"} className="h-12" disabled={busy || max === undefined}>{button}</Button>
      </div>
      {message && <FieldError id={`${id}-error`}>{message}</FieldError>}
    </form>
  );
}
