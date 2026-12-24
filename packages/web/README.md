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

Navigation is one centered glass bar, `.dock` in `src/index.css`, on phones and desktop. Only add a tab when its page works. Pages are white. Each screen has at most one orange card (`Hero`) for its main figure, shaped like a bank card. Its name and state are on top, its facts bottom left, and bottom right a picture of what the screen is for: a payday calendar, a pay envelope, a calculator, a cash box or a wallet (`public/art`). The envelope and the cash box open and close with the amounts. Related things sit in a warm grey `Box`. Main buttons are black, so they do not compete with the orange card. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and totals. Public Sans sets everything else.

## On a phone

- `.page` in `src/index.css` leaves room for the phone's own parts through `env(safe-area-inset-*)`: the time, signal and battery on top, the home bar below, the camera at the side when the phone lies flat. On an iPhone 16 that is 59 px on top and 34 px below. A browser with its own bar on top reports no room there, so the page then starts 8 px lower instead.
- What scrolls fades out under the time and battery (`.status-bar`) and behind the home bar (`.home-bar`).
- The orange card opens the page, right under the title or the view switch. Unlock, notes and checks go below it. The whole card then fits above the pay button in Safari on an iPhone 16, about 393 by 659 px.
- Tablets get the same single column with a larger card. Two columns start at 64rem.

## Motion

| Move | When it plays | Where it lives |
|---|---|---|
| Crash zoom | The picture falls into the corner of its card, once per visit. When a payment goes through, the envelope closes, flies out over "Payment sent", and the next one lands | `Art` in `src/ui/art.tsx` |
| Whip pan | Between tabs, in the direction of the bar | `src/ui/motion.ts` |
| Match cut | The orange card or date tile of a payroll turns into the card of the page it opens, and back. Same from Account to Payroll funds | `src/ui/motion.ts` |
| Shape morph | Locked strokes turn into figures on unlock, and back on lock. The envelope or cash box opens and shuts with them | `src/ui/morph.ts`, `useLid` in `src/ui/art.tsx` |
| Falling strokes | The payslip on an empty screen, once per visit | `PayslipArt` in `src/ui/art.tsx` |

- Timing and keyframes sit in `src/index.css`. Move between pages with `useGo()`. Parts that two pages share carry the same `data-part`.
- A tap ends a running move, and a tap on the bar still changes the tab. The last tap always wins. A keyboard and the browser's back button change the page at once.
- People who ask for less motion get short fades. Browsers without view transitions change the page at once.
- "Payment sent" plays only after the chain confirms the payment.
- A film is one sheet of frames, read like a page: 25 frames, or 16 for a lid. Its last frame is the still picture of the same name. If a film takes longer than 900 ms to load, the still shows instead.
- After a font update, run `python3 scripts/glyphs.py`, so the strokes still turn into the right figures.

## Not built yet

Sharing a payslip, vendor bills, people directory, sign-in with the backend.

The run list reads events straight from the RPC, 9,999 blocks at a time. It gets slower as the chain grows. Replace `readRuns` in `src/lib/runs.ts` with the backend's run list when that endpoint exists.
