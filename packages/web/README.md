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
| `/app` | The dashboard. The owner sees four figures (available, open to pay, after payment, tax withheld), each split by account, then one line that unfolds what was paid by month, the active payroll, and one table of payrolls and invoices with the next action for this person. A row unfolds who is paid and the tax kept back. The table is always last, so nothing uneven hangs below it. Approvers and makers see the same without amounts. Auditors see what was shared with them, paid people their payslips, and everyone else the public list |
| `/app/payroll` | Every payroll, newest first. The owner can unlock the net pay |
| `/app/run/:id` | Public view, and a private view for the owner, approved auditors and each paid person. The company approves here, and the owner checks the budget, pays or cancels. Links each step to its transaction |
| `/app/new` | Sets the first budget cap, then creates a run with pay encrypted in the browser. People from the company's list are filled in |
| `/app/invoices` | The owner ticks approved invoices and pays up to 10 in one transaction. A vendor sees their own invoices, others see what was shared with them, and everyone else the public list |
| `/app/invoices/new` | Creates an invoice with its total encrypted in the browser, then asks for approval |
| `/app/invoices/:id` | Public and private view. The company approves, pays or cancels here. After the payment the vendor can show it to a lender or a tax office |
| `/app/vendors` | Names, wallets and tax rates of the businesses the company buys from. Needs the server |
| `/app/activity` | Who did what, day by day |
| `/app/people` | Names, wallets and tax rates of the people the company pays. Needs the server |
| `/app/team` | Who approves, and who makes payroll and invoices. A maker also gets the permission of both contracts. Needs the server |
| `/app/payslips` | Runs that paid the connected wallet |
| `/app/auditors` | The owner approves auditors and shares payrolls and invoices. An auditor sees what was shared with them. Anyone sees who is approved |
| `/app/funds` | The owner gets test USDC, converts it to cUSDC (public) and sends it to payroll or to invoices (encrypted). The two contracts keep separate money |
| `/app/account` | Wallet, company, sign-in, test BNB, network and contract |

The host must answer every path with `index.html`.

## The server

Set `VITE_API_URL` to use `packages/backend`. Without it the app works from the chain alone, and leaves out everything that needs the server.

- `src/lib/api.ts` sends the calls. `src/lib/company.tsx` holds sign-in, the company, people, team, records and approvals. Never send it an amount.
- Sign-in is one free signature. The token stays in this tab (`sessionStorage`) and only works for the wallet that signed.
- Anyone can create a company on the server and add any wallet to it. The app only trusts the company created by the wallet that owns the payroll contract.
- After a payroll is created, the app reads its encrypted references back from the contract, records them and asks for approval. If that fails, the payroll's page offers it again.
- The person who made a payroll cannot approve it. With a server set, the app asks for approval before the budget check. **The contract does not know about approvals**, so an owner who calls it directly can skip them.
- The chain is ahead of the records after every step. The app compares the two and sends what is missing (`missingPosts` in `src/lib/records.ts`, `missingInvoicePosts` in `src/lib/invoices.ts`), so a closed tab does no harm.

- Addresses come from `packages/contracts/deployments/97.json`, ABIs from `packages/contracts/abis`.
- One signature unlocks amounts. The app clears the keys after 15 minutes, on wallet change, and when the tab closes. They are kept in memory only.
- The contract lets nobody read its balance. `useFunds` adds up the owner's deposits and takes off paid runs. The owner cannot pay a run until this shows enough, because the token sends zero without an error when payroll is short.
- `src/lib/dashboard.ts` decides what waits for a person. Keep it in step with the next step on a payroll's own page (`Next` in `src/pages/Run.tsx` and `src/pages/Invoice.tsx`).
- `/app/activity` takes chain steps from chain events, and only approvals, people, vendors and team changes from the server's log. The log names whoever reported a chain step, not whoever made it.
- The invoice contract reports no deposits. The app reads them from the token's transfers to it. That contract checks no budget and knows no approval.
- An invoice's id and reference on the chain are random. Its number and due date stay on the server, because a plain number could be guessed from its hash. The vendor's wallet and the tax rate are public.
- Sharing is for good, for auditors and for whoever a vendor shows an invoice to. The end date the contract asks for does not take access back, so the app does not promise it.
- There is no withdraw function. Money sent to payroll only leaves as pay, and money sent to invoices only as payments to vendors.
- The app asks Zama's access list which amounts a wallet can read before it offers to unlock them.

The app's navigation is one white panel, `src/ui/SideNav.tsx`, in groups: money, company, records. From 80rem it stands beside the page, and a white bar on top names the company, the page and your role. On anything narrower the button at the top left opens the same panel over the page, in a native `<dialog>`, and Veyro's logo stands at the top right. Only add an entry when its page works. The public page has a plain white bar that comes in once its first screen is gone. App pages are pale, and everything that holds something is a white sheet with one thin edge. The public page is white. Each screen has at most one photo card for its main figure: a pane of frosted glass (`.glass`) over the sand, with dark text. On the dashboard the four figures stand on four such panes. Nothing else is glass. An empty screen (`Blank`) puts its words over the dunes (see Pictures). The logo's slanted strokes mean one thing: a locked amount. A list is a `Group`: its name on top, its rows below. Forms sit in a `Box`. Main buttons are orange, and an orange line marks the open page in the navigation. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and lead figures, Inter everything you read. What unfolds uses `src/ui/Unfold.tsx`: one quick step, uncovered by an edge with the slant of the mark.

Headings and leading figures are Geist, everything you read is Inter.

Colors say something, and always the same thing. `toneOf` in `src/lib/payroll.ts` picks them, and the word is always there too: orange waits for a person, blue is ready to go on, green is done, red is a problem or cannot be undone, sand is closed or not started. In the bars by month orange is people, blue is vendors and gold is tax. While amounts are locked those bars have no parts and the same length. "After payment" turns red when an account is short.

## On a phone

- The top bar, the menu and the pay button leave room for the phone's own parts through `env(safe-area-inset-*)`: the time, signal and battery on top, the home bar below, the camera at the side when the phone lies flat. On an iPhone 16 that is 59 px on top and 34 px below.
- The top bar stays in reach while the page scrolls under it. A line shows under it once the page has moved.
- The photo card opens the page, right under the title or the view switch. Unlock, notes and checks go below it. The whole card then fits above the pay button in Safari on an iPhone 16, about 393 by 659 px.
- Tablets get the same single column with a larger card. From 64rem most pages have two columns, and the payables table on `/app` gets its columns.

## Motion

| Move | When it plays | Where it lives |
|---|---|---|
| Crash zoom | The camera pulls back from the sand the first time a card shows. When a payment goes through, the camera rushes in, "Payment sent" stands on the photo, and the camera comes back | `Hero` in `src/ui/index.tsx`, `src/index.css` |
| Whip pan | Between pages, up and down in the order of the navigation. An open menu slides away while the page swings | `src/ui/motion.ts` |
| Match cut | The photo card or date tile of a payroll turns into the card of the page it opens, and back. An invoice's row turns into its page the same way | `src/ui/motion.ts` |
| Opening | On the public page the words land one by one, then the logo's strokes cover "salary". "Open the app" rushes the camera into the dunes, and the app opens out of them | `src/pages/Landing.tsx`, `src/index.css` |
| Shape morph | Locked strokes turn into figures on unlock, and back on lock | `src/ui/morph.ts` |

- Timing and keyframes sit in `src/index.css`. Move between pages with `useGo()`. Parts that two pages share carry the same `data-part`.
- A tap ends a running move, and a tap on the navigation still works. The last tap always wins. A keyboard and the browser's back button change the page at once.
- People who ask for less motion get short fades. Browsers without view transitions change the page at once.
- "Payment sent" plays only after the chain confirms the payment.
- After a font update, run `python3 scripts/glyphs.py`, so the strokes still turn into the right figures.

## Pictures

One landscape runs through the public page, the empty screens and the photo cards. It is a photo by Carol M. Highsmith, graded to Veyro's orange. In the dunes the blue sky became a fade to white.

| Files in `public/photo` | Photo | Rights field of its record |
|---|---|---|
| `dunes`, `dunes-tall`, `sand` | [Imperial Sand Dunes, Southeastern California](https://www.loc.gov/item/2013630449/), Library of Congress | No known restrictions on publication |

`public/shots` holds screenshots of this app with test data, for the public page. Take them again when these screens change: `run` at 1280 px wide, the others at 393 px.

## Not built yet

Sharing a payslip, attaching the invoice file, exporting records.

The run list reads events straight from the RPC, 9,999 blocks at a time. It gets slower as the chain grows.
