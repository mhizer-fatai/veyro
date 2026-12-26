import { ArrowDownUp, FileText, LockKeyhole, LockOpen, Users, type LucideIcon } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Address } from "viem";
import { useConnection, usePublicClient } from "wagmi";
import { CHAIN_ID, CUSDC, INVOICES, USDC, VAULT } from "../lib/chain";
import { formatAmount, parseAmount } from "../lib/payroll";
import { cusdcAbi, erc20Abi, useCompanyRole, useFunds, type Pot } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Box, Button, Countdown, field, FieldError, Page, Problem, Statement, Title } from "../ui";
import { ConnectPrompt } from "../ui/Shell";
import { ReadError } from "./Runs";

const TEST_USDC = 10_000_000_000n; // 10,000

export function Funds() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  return (
    !address ? <Page head={head}><ConnectPrompt>Connect the company wallet to add money.</ConnectPrompt></Page>
      : role.isLoading ? <Page head={head}><p className="text-muted" role="status">Checking this wallet</p></Page>
      : !role.isOwner ? <Page head={head}><p className="max-w-lg text-muted">Only the company owner manages the money. Switch to the company wallet.</p></Page>
      : <OwnerFunds address={address} />
  );
}

const head = <Title>Funds</Title>;

function OwnerFunds({ address }: { address: Address }) {
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const pot: Pot = params.get("for") === "invoices" ? "invoices" : "payroll";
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
    setTarget("send");
    return run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: CUSDC, userAddress: address });
      s("Confirm in your wallet");
      const token = { address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID } as const;
      return pot === "payroll" ? write({ ...token, functionName: "confidentialTransferAndCall", args: [VAULT, encryptedValues[0]!, inputProof, "0x"] })
        : write({ ...token, functionName: "confidentialTransfer", args: [INVOICES, encryptedValues[0]!, inputProof] });
    });
  };

  return (
    <Page head={head} aside={
      <>
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-well p-1" role="group" aria-label="Which money">
        {(["payroll", "invoices"] as const).map((one) => <button key={one} type="button" aria-pressed={pot === one} disabled={busy} onClick={() => setParams(one === "invoices" ? { for: one } : {}, { replace: true })} className={`flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors ${pot === one ? "bg-white text-ink shadow-[0_1px_3px_rgb(23_19_15/0.14)]" : "text-muted hover:text-ink"}`}>{one === "payroll" ? <Users className="size-4.5" aria-hidden="true" /> : <FileText className="size-4.5" aria-hidden="true" />}{one === "payroll" ? "Payroll" : "Invoices"}</button>)}
      </div>
      <Statement facts={[{ name: "Added", value: <Amount value={funds.added} /> }, { name: pot === "payroll" ? "Paid to people" : "Paid to vendors", value: <>{!!funds.spent && "− "}<Amount value={funds.spent} /></> }]} total={`Left for ${pot}`} value={funds.left} />
      <div className="mt-4 min-h-11 text-sm text-muted">
        {funds.error ? <ReadError error={funds.error} retry={funds.refetch} />
          : !session.unlocked ? (
            <Button className="max-sm:w-full" onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : <><LockOpen aria-hidden="true" />Unlock amounts</>}</Button>
          ) : funds.left === undefined || funds.inWallet === undefined ? <p role="status">Decrypting on this device</p>
          : <p>Amounts lock again in <Countdown endsAt={session.endsAt} />. <button type="button" className="font-semibold text-brand underline-offset-4 hover:underline" onClick={session.lock}>Lock now</button></p>}
        {session.error && <div className="mt-3"><Problem>{explain(session.error)}</Problem></div>}
      </div>
      {funds.hiddenDeposits > 0 && <p className="mt-4 text-sm text-muted">{funds.hiddenDeposits} {funds.hiddenDeposits === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
      </>
    }>
      {error && <div className="mb-6"><Problem>{error}</Problem></div>}

      <Step icon={ArrowDownUp} title="1. Convert USDC to cUSDC" note="Anyone can see how much you convert. Convert more than you plan to send, so the two amounts do not match.">
        <AmountForm id="convert" label="Amount to convert" max={funds.usdc} unit="USDC" busy={busy} button={label("convert", "Convert")} quiet onSubmit={convert} />
        <button type="button" className="mt-2 h-11 text-sm font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-55" disabled={busy} onClick={getTestUsdc}>{label("test", "Get 10,000 test USDC")}</button>
      </Step>
      <Step icon={LockKeyhole} title={`2. Send cUSDC to ${pot}`} note={`This amount is encrypted. You cannot withdraw it later. It only leaves as ${pot === "payroll" ? "pay" : "payments to vendors"}. Payroll and invoices keep separate money.`}>
        {session.unlocked ? <AmountForm id="send" label="Amount to send" max={funds.inWallet} unit="cUSDC" busy={busy} button={label("send", `Send to ${pot}`)} onSubmit={send} />
          : <p className="font-medium">Unlock amounts first, so Veyro can check your balance.</p>}
      </Step>
    </Page>
  );
}

function Step({ icon: Icon, title, note, children }: { icon: LucideIcon; title: string; note: string; children: ReactNode }) {
  return <Box className="py-6 not-first:mt-5"><h2 className="flex items-center gap-2.5 text-xl"><Icon className="size-5.5 shrink-0 text-brand" aria-hidden="true" />{title}</h2><p className="mt-1.5 max-w-md text-muted">{note}</p><div className="mt-5">{children}</div></Box>;
}

function AmountForm({ id, label, max, unit, busy, button, quiet, onSubmit }: { id: string; label: string; max?: bigint; unit: string; busy: boolean; button: string; quiet?: boolean; onSubmit: (amount: bigint) => Promise<unknown> }) {
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (max === undefined) return;
    const amount = parseAmount(value);
    const wrong = amount === null ? "Enter an amount" : amount > max ? `That is more than your ${formatAmount(max)} ${unit}` : null;
    setProblem(wrong);
    if (wrong || amount === null) return;
    if (await onSubmit(amount)) setValue("");
  };
  return (
    <form onSubmit={submit} noValidate>
      <div className="flex items-baseline justify-between gap-4 text-sm"><label htmlFor={id} className="font-medium">{label}, {unit}</label><span className="text-muted">{max !== undefined && <>You have <span>{formatAmount(max)}</span></>}</span></div>
      <div className="mt-1.5 flex gap-3">
        <input id={id} className={field} inputMode="decimal" autoComplete="off" value={value} disabled={busy} aria-invalid={!!problem} aria-describedby={problem ? `${id}-error` : undefined} onChange={(e) => { setValue(e.target.value); setProblem(null); }} />
        <Button type="submit" kind={quiet ? "quiet" : "primary"} className="h-12" disabled={busy || max === undefined}>{button}</Button>
      </div>
      {problem && <FieldError id={`${id}-error`}>{problem}</FieldError>}
    </form>
  );
}
