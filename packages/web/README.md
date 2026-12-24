# @veyro/web

The Veyro web app. React 19, Vite, Tailwind, wagmi, Zama React SDK, BNB Smart Chain testnet.

```bash
npm install
npm --workspace @veyro/web run dev     # http://localhost:5173
npm --workspace @veyro/web run test
npm --workspace @veyro/web run build
```

## What works

| Page | What it does |
|---|---|
| `/` | Lists payroll runs from chain events |
| `/run/:id` | Public view, and a private view for the owner, approved auditors and each paid person. The owner also runs the budget check, pays or cancels here |
| `/payslips` | Runs that paid the connected wallet |
| `/auditors` | The owner approves auditors and shares runs. An auditor sees the runs shared with them. Anyone sees who is approved |
| `/funds` | The owner gets test USDC, converts it to cUSDC (public) and sends it to payroll (encrypted). Opened from Account |
| `/account` | Connect or disconnect, wallet access, network and contract |
| `/new` | Sets the first budget cap, then creates a run with pay encrypted in the browser |

- Addresses come from `packages/contracts/deployments/97.json`, ABIs from `packages/contracts/abis`.
- One signature unlocks amounts. The app clears the keys after 15 minutes, on wallet change, and when the tab closes. They are kept in memory only.
- The contract lets nobody read its balance. `useFunds` adds up the owner's deposits and takes off paid runs. The owner cannot pay a run until this shows enough, because the token sends zero without an error when payroll is short.
- There is no withdraw function. Money sent to payroll only leaves as pay.
- The app asks Zama's access list which amounts a wallet can read before it offers to unlock them.

Navigation is one centered glass bar, `.dock` in `src/index.css`, on phones and desktop. Only add a tab when its page works. Pages are white. Each screen has at most one orange block (`Hero`) for its main figure, with the 3D logo in its corner. Related things sit in a warm grey `Box`. Main buttons are black, so they do not compete with the orange block. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and totals. Public Sans sets everything else.

## Motion

| Move | When it plays | Where it lives |
|---|---|---|
| Crash zoom | The 3D logo on the first screen, once per visit. Again when a payment goes through, with "Payment sent" | `Mark` in `src/ui/art.tsx` |
| Whip pan | Between tabs, in the direction of the bar | `src/ui/motion.ts` |
| Match cut | The orange block or date tile of a payroll turns into the block of the page it opens, and back. Same from Account to Payroll funds | `src/ui/motion.ts` |
| Shape morph | Locked strokes turn into figures on unlock, and back on lock | `src/ui/morph.ts` |
| Falling strokes | The payslip on an empty screen, once per visit | `PayslipArt` in `src/ui/art.tsx` |

- Timing and keyframes sit in `src/index.css`. Move between pages with `useGo()`. Parts that two pages share carry the same `data-part`.
- A tap ends a running move, and a tap on the bar still changes the tab. The last tap always wins. A keyboard and the browser's back button change the page at once.
- People who ask for less motion get short fades. Browsers without view transitions change the page at once.
- "Payment sent" plays only after the chain confirms the payment.
- After a font update, run `python3 scripts/glyphs.py`, so the strokes still turn into the right figures.

## Not built yet

Sharing a payslip, vendor bills, people directory, sign-in with the backend.

The run list reads events straight from the RPC, 9,999 blocks at a time. It gets slower as the chain grows. Replace `readRuns` in `src/lib/runs.ts` with the backend's run list when that endpoint exists.
