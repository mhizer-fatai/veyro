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
| `/` | The public page. It loads no wallet or encryption code. "Open the app" fetches that first, then moves |
| `/app` | The dashboard. The owner sees the money, what waits for them, every payroll and recent activity. Approvers and payroll makers see the same without amounts. Auditors see what was shared with them, paid people their payslips, and everyone else the public list |
| `/app/run/:id` | Public view, and a private view for the owner, approved auditors and each paid person. The company approves here, and the owner checks the budget, pays or cancels. Links each step to its transaction |
| `/app/new` | Sets the first budget cap, then creates a run with pay encrypted in the browser. People from the company's list are filled in |
| `/app/people` | Names, wallets and tax rates of the people the company pays. Needs the server |
| `/app/team` | Who approves and who makes payroll. A payroll maker also gets the contract's permission. Needs the server |
| `/app/payslips` | Runs that paid the connected wallet |
| `/app/auditors` | The owner approves auditors and shares runs. An auditor sees the runs shared with them. Anyone sees who is approved |
| `/app/funds` | The owner gets test USDC, converts it to cUSDC (public) and sends it to payroll (encrypted) |
| `/app/account` | Wallet, company, sign-in, test BNB, network and contract |

The host must answer every path with `index.html`.

## The server

Set `VITE_API_URL` to use `packages/backend`. Without it the app works from the chain alone, and leaves out everything that needs the server.

- `src/lib/api.ts` sends the calls. `src/lib/company.tsx` holds sign-in, the company, people, team, records and approvals. Never send it an amount.
- Sign-in is one free signature. The token stays in this tab (`sessionStorage`) and only works for the wallet that signed.
- Anyone can create a company on the server and add any wallet to it. The app only trusts the company created by the wallet that owns the payroll contract.
- After a payroll is created, the app reads its encrypted references back from the contract, records them and asks for approval. If that fails, the payroll's page offers it again.
- The person who made a payroll cannot approve it. With a server set, the app asks for approval before the budget check. **The contract does not know about approvals**, so an owner who calls it directly can skip them.
- The chain is ahead of the records after every step. The payroll's page compares the two and sends what is missing (`missingPosts` in `src/lib/records.ts`), so a closed tab does no harm.

- Addresses come from `packages/contracts/deployments/97.json`, ABIs from `packages/contracts/abis`.
- One signature unlocks amounts. The app clears the keys after 15 minutes, on wallet change, and when the tab closes. They are kept in memory only.
- The contract lets nobody read its balance. `useFunds` adds up the owner's deposits and takes off paid runs. The owner cannot pay a run until this shows enough, because the token sends zero without an error when payroll is short.
- `src/lib/dashboard.ts` decides what waits for a person. Keep it in step with the next step on a payroll's own page (`NextStep` in `src/pages/Run.tsx`).
- Recent activity takes chain steps from chain events, and only approvals, people and team changes from the server's log. The log names whoever reported a chain step, not whoever made it.
- There is no withdraw function. Money sent to payroll only leaves as pay.
- The app asks Zama's access list which amounts a wallet can read before it offers to unlock them.

The app's navigation is one plain panel, `src/ui/SideNav.tsx`: new payroll, the newest runs, and the company's pages for the people who run payroll. From 80rem it stands beside the page. On anything narrower the button at the top left opens the same panel over the page, in a native `<dialog>`, and Veyro's logo stands at the top right. Only add an entry when its page works. The public page has a plain white bar that comes in once its first screen is gone. Pages are white. Nothing in the app is see-through or blurred at rest. Each screen has at most one photo card (`Hero`) for its main figure. An empty screen (`Blank`) puts its words over the dunes (see Pictures). The logo's slanted strokes mean one thing: a locked amount. Related things sit in a warm grey `Box`. Main buttons are black, so they do not compete with the photo card. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and totals. Inter sets everything else.

## On a phone

- The top bar, the menu and the pay button leave room for the phone's own parts through `env(safe-area-inset-*)`: the time, signal and battery on top, the home bar below, the camera at the side when the phone lies flat. On an iPhone 16 that is 59 px on top and 34 px below.
- The top bar stays in reach while the page scrolls under it. A line shows under it once the page has moved.
- The photo card opens the page, right under the title or the view switch. Unlock, notes and checks go below it. The whole card then fits above the pay button in Safari on an iPhone 16, about 393 by 659 px.
- Tablets get the same single column with a larger card. From 64rem most pages have two columns, and on `/app` what waits for you stands beside the money.

## Motion

| Move | When it plays | Where it lives |
|---|---|---|
| Crash zoom | The camera pulls back from the rock the first time a card shows. When a payment goes through, the camera rushes in, "Payment sent" stands on the photo, and the camera comes back | `Hero` in `src/ui/index.tsx`, `src/index.css` |
| Whip pan | Between pages, up and down in the order of the navigation. An open menu slides away while the page swings | `src/ui/motion.ts` |
| Match cut | The photo card or date tile of a payroll turns into the card of the page it opens, and back. Same from the funds card on the dashboard to Payroll funds | `src/ui/motion.ts` |
| Opening | On the public page the words land one by one, then the logo's strokes cover "salary". "Open the app" rushes the camera into the dunes, and the app opens out of them | `src/pages/Landing.tsx`, `src/index.css` |
| Shape morph | Locked strokes turn into figures on unlock, and back on lock | `src/ui/morph.ts` |

- Timing and keyframes sit in `src/index.css`. Move between pages with `useGo()`. Parts that two pages share carry the same `data-part`.
- A tap ends a running move, and a tap on the navigation still works. The last tap always wins. A keyboard and the browser's back button change the page at once.
- People who ask for less motion get short fades. Browsers without view transitions change the page at once.
- "Payment sent" plays only after the chain confirms the payment.
- After a font update, run `python3 scripts/glyphs.py`, so the strokes still turn into the right figures.

## Pictures

One landscape runs through the public page and the empty screens, and one rock face stands on every photo card. Both are photos by Carol M. Highsmith, graded to Veyro's orange. In the dunes the blue sky became a fade to white.

| Files in `public/photo` | Photo | Rights field of its record |
|---|---|---|
| `dunes`, `dunes-tall` | [Imperial Sand Dunes, Southeastern California](https://www.loc.gov/item/2013630449/), Library of Congress | No known restrictions on publication |
| `canyon` | [Slot canyons, Page, Arizona](https://www.loc.gov/item/2010630230/), Library of Congress | No known restrictions on publication |

`public/shots` holds screenshots of this app with test data, for the public page. Take them again when these screens change: `run` at 1280 px wide, the others at 393 px.

## Not built yet

Sharing a payslip, vendor bills, the full audit log (the dashboard shows the newest entries).

The run list reads events straight from the RPC, 9,999 blocks at a time. It gets slower as the chain grows.
