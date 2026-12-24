import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Address } from "viem";
import { useConnection, usePublicClient } from "wagmi";
import { CHAIN_ID, CUSDC, USDC, VAULT } from "../lib/chain";
import { formatAmount, parseAmount } from "../lib/payroll";
import { cusdcAbi, erc20Abi, useCompanyRole, useFunds } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Button, Countdown, Line, Problem, Sheet, Title } from "../ui";
import { ConnectPrompt } from "../ui/Shell";
import { ReadError } from "./Runs";

const TEST_USDC = 10_000_000_000n; // 10,000

export function Funds() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  return (
    <main className="pt-4 sm:pt-8">
      <Title>Payroll funds</Title>
      <div className="mt-3">
        {!address ? <ConnectPrompt>Connect the company wallet to add money to payroll.</ConnectPrompt>
          : role.isLoading ? <p className="text-muted" role="status">Checking this wallet</p>
          : !role.isOwner ? <p className="max-w-lg text-muted">Only the company owner manages payroll funds. Switch to the company wallet.</p>
          : <OwnerFunds address={address} />}
      </div>
    </main>
  );
}

function OwnerFunds({ address }: { address: Address }) {
  const session = useSession();
  const funds = useFunds(address, session.unlocked);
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
      return write({ address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID, functionName: "confidentialTransferAndCall", args: [VAULT, encryptedValues[0]!, inputProof, "0x"] });
    });
  };

  return (
    <>
      <div className="min-h-11 text-muted">
        {funds.error ? <ReadError error={funds.error} retry={funds.refetch} />
          : !session.unlocked ? (
            <div className="flex flex-wrap items-center gap-4"><Button onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : "Unlock amounts"}</Button><p>Unlock to see and send funds.</p></div>
          ) : funds.left === undefined || funds.inWallet === undefined ? <p role="status">Decrypting on this device</p>
          : <p>Amounts lock again in <Countdown endsAt={session.endsAt} />. <button type="button" className="font-semibold text-brand underline-offset-4 hover:underline" onClick={session.lock}>Lock now</button></p>}
        {session.error && <div className="mt-3"><Problem>{explain(session.error)}</Problem></div>}
      </div>

      <Sheet className="mt-5 pt-5 pb-1.5 sm:pt-7">
        <p className="text-muted">Left for payroll</p>
        <p className="mt-2 mb-5 flex flex-wrap items-baseline gap-x-2.5 text-[2.5rem] leading-tight font-semibold tracking-tight sm:mb-6 sm:text-5xl"><Amount value={funds.left} /><span className="text-base font-normal tracking-normal text-muted">cUSDC</span></p>
        <dl>
          <Line name="Added"><Amount value={funds.added} /></Line>
          <Line name="Paid to people"><Amount value={funds.spent} /></Line>
          <Line name="In your wallet, cUSDC"><Amount value={funds.inWallet} /></Line>
          <Line name="In your wallet, USDC"><span className="num">{funds.usdc === undefined ? "–" : formatAmount(funds.usdc)}</span></Line>
          {funds.hiddenDeposits > 0 && <Line name="Deposits from other wallets">{funds.hiddenDeposits}, not counted</Line>}
        </dl>
      </Sheet>

      {error && <div className="mt-6"><Problem>{error}</Problem></div>}

      <Step title="1. Convert USDC to cUSDC" note="Anyone can see how much you convert. Convert more than you plan to send, so the two amounts do not match.">
        <AmountForm id="convert" label="Amount to convert" max={funds.usdc} unit="USDC" busy={busy} button={label("convert", "Convert")} quiet onSubmit={convert} />
        <button type="button" className="mt-2 h-11 text-sm font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-55" disabled={busy} onClick={getTestUsdc}>{label("test", "Get 10,000 test USDC")}</button>
      </Step>
      <Step title="2. Send cUSDC to payroll" note="This amount is encrypted. You cannot withdraw it later. It only leaves payroll as pay.">
        {session.unlocked ? <AmountForm id="send" label="Amount to send" max={funds.inWallet} unit="cUSDC" busy={busy} button={label("send", "Send to payroll")} onSubmit={send} />
          : <p className="font-medium">Unlock amounts first, so Veyro can check your balance.</p>}
      </Step>
    </>
  );
}

function Step({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <section className="mt-9"><h2 className="text-xl">{title}</h2><p className="mt-1.5 max-w-lg text-muted">{note}</p><div className="mt-4">{children}</div></section>;
}

function AmountForm({ id, label, max, unit, busy, button, quiet, onSubmit }: { id: string; label: string; max?: bigint; unit: string; busy: boolean; button: string; quiet?: boolean; onSubmit: (amount: bigint) => Promise<unknown> }) {
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (max === undefined) return;
    const amount = parseAmount(value);
    const wrong = amount === null ? "Enter an amount, like 1200.50" : amount > max ? `You have ${formatAmount(max)} ${unit}` : null;
    setProblem(wrong);
    if (wrong || amount === null) return;
    if (await onSubmit(amount)) setValue("");
  };
  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor={id} className="text-sm font-medium">{label}, {unit}</label>
      <div className="mt-1.5 flex gap-3">
        <input id={id} className="num h-12 w-full min-w-0 rounded-xl border border-line bg-white px-3 aria-invalid:border-brand sm:max-w-xs" inputMode="decimal" autoComplete="off" value={value} disabled={busy} aria-invalid={!!problem} aria-describedby={problem ? `${id}-error` : undefined} onChange={(e) => { setValue(e.target.value); setProblem(null); }} />
        <Button type="submit" kind={quiet ? "quiet" : "primary"} className="h-12" disabled={busy || max === undefined}>{button}</Button>
      </div>
      {problem && <p id={`${id}-error`} className="mt-1.5 text-sm text-brand">{problem}</p>}
    </form>
  );
}
