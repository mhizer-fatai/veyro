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
| `/` | The public page. It loads no wallet or encryption code. "Get started" fetches that first, then moves |
| `/app/start` | The way in: Business or Employee, then the wallet and one signature, then a new business (the wallet also creates its payroll vault and bills vault in one confirmation) or a username to claim. `?as=employee&claim=ada#invite=<token>` opens the claim with username and private invite code filled in (token in the URL fragment, not sent to the web host) |
| `/app` | For a business with vaults: four figures (available, open to pay, after payment, tax withheld), each split by account, what was paid by month, the active payroll, pending claims, the business username, and one table of payrolls and bills with the owner's next action. The table is always last, so nothing uneven hangs below it. A business without vaults yet sees "Create your vaults". For an employee: their payslips |
| `/app/payroll` | Every payroll, newest first, by state |
| `/app/new` | Sets the first budget cap, then creates a payroll with pay encrypted in the browser. Only employees who claimed their username can be paid |
| `/app/run/:id` | Public view, and a private view for the owner and each paid person. The owner confirms, checks the budget, pays or cancels here. Links each step to its transaction. Open to anyone, without an account |
| `/app/bills` | The owner ticks confirmed bills and pays up to 10 in one transaction |
| `/app/bills/new` | Creates a bill from a business partner, with its total encrypted in the browser |
| `/app/bills/:id` | Public and private view. The owner confirms, pays or cancels here, and the business partner reads the amounts. Open to anyone, without an account |
| `/app/get-paid` | The bills other businesses pay to this one, and the username they need for it |
| `/app/employees` | Adds people by username and name, never by wallet. Copies a fresh private single-use invite (reissuing revokes earlier unused links), and releases a claim |
| `/app/suppliers` | Adds other businesses by their username |
| `/app/funds` | The owner gets test USDC, converts it to cUSDC (public) and sends it to payroll or to bills (encrypted). The two contracts keep separate money |
| `/app/settings` | Business profile and username, wallet, network, network fees (sponsored for the passkey wallet; the fallback browser-wallet build shows its test BNB balance with a "Claim from faucet" link), contracts and sign out |

The host must answer every path with `index.html`.

## The server

The app needs `packages/backend`. Set `VITE_API_URL` to its address, or leave it empty when it answers on the same host.

Wallet sign-in and network fees: with `VITE_PRIVY_APP_ID` set, sign-in is passkey-first through Privy, with an existing external browser wallet as a secondary path (no email or socials). The passkey creates a Privy embedded wallet on BNB testnet (key held by Privy); its writes go through `src/lib/gasless.tsx` as EIP-7702 user operations that Pimlico's paymaster sponsors only when both `VITE_PIMLICO_API_KEY` and `VITE_PIMLICO_SPONSORSHIP_POLICY_ID` are set — a key without a policy never sponsors uncapped, and the app shows the config error while the wallet pays its own test BNB. External wallets keep their address/account, get no embedded wallet, and pay their own test BNB. A sponsored send declined before submission falls back to self-pay when the wallet can cover the fee; an ambiguous submission is never resent. Without `VITE_PRIVY_APP_ID` the app falls back to connecting browser wallets directly.

- `src/lib/api.ts` sends the calls. `src/lib/account.tsx` holds sign-in, both kinds of account, people, business partners and records. Never send it an amount.
- Sign-in is one free signature. The token stays in this tab (`sessionStorage`) and only works for the wallet that signed.
- One wallet can own a business and be an employee of another. `useAccount` says which one is on screen, and the foot of the navigation switches.
- **Every business has its own payroll vault and bills vault, issued by `VeyroVaults`.** Creating a business asks the wallet for one confirmation that creates both (`createBusinessVaults`), then saves their addresses on the business's record. Only the owner of a vault can create, check and pay on it. A business without vaults yet sees **Create your vaults** on the dashboard (and in Settings); it can still set up people and business partners, and get paid.
- `src/lib/vaults.tsx` picks the contracts for whatever is on screen: a business's own vaults, an employee's employer payroll vault, or the vaults a shared link names (`?vault=0x…` for a payroll, `?bills=0x…` for a bill). Links to runs and bills carry those parameters, so an owner, a paid person or a business partner can open them.
- After a payroll or a bill is created, the app reads its encrypted references back from the contract and records them. If that fails, its page offers it again.
- The owner confirms every payroll before the budget check and every bill before the payment. **The contracts do not know about this step**, so an owner who calls them directly can skip it.
- The chain is ahead of the records after every step. The app compares the two and sends what is missing (`missingPosts` in `src/lib/records.ts`, `missingInvoicePosts` in `src/lib/invoices.ts`), so a closed tab does no harm.

- Addresses of `VeyroVaults`, cUSDC and the test USDC come from `packages/contracts/deployments/97.json`; each business's vault addresses come from its server record. ABIs come from `packages/contracts/abis`.
- One signature unlocks amounts. The app clears the keys after 15 minutes, on wallet change, and when the tab closes. They are kept in memory only.
- The contract lets nobody read its balance. `useFunds` adds up the owner's deposits and takes off the **gross** of paid obligations (net paid out + tax reserved in the vault) as a UX pre-check, but the authority is on-chain: before paying, `lib/solvency.ts` drives the vault's solvency certificate (request the 1-bit check, public-decrypt yes/no, certify on-chain to reserve the gross amount), and the contract blocks execution/payment without a passing reservation. A known-short vault still asks for funds first; unread deposits from other wallets are decided by the certificate, not by a "pay anyway" prompt. Legacy vaults (probed via `solvencyEpoch()`, read with a legacy ABI) have no certificate: paying from one needs an explicit warned confirmation, and the UI recommends creating new vaults.
- `src/lib/dashboard.ts` and `invoiceTasks` in `src/lib/invoices.ts` decide what waits for the owner. Keep them in step with the next step on the page itself (`Next` in `src/pages/Run.tsx` and `src/pages/Bill.tsx`).
- In the code and on the contract a bill is an invoice. On screen it is always a bill.
- The bill contract reports no deposits. The app reads them from the token's transfers to it. That contract checks no budget and knows no confirmation.
- A bill's id is random and its on-chain reference is a salted commitment to partner wallet + bill number + due date. The random salt stays in the private server record (never returned by invoice APIs), because a plain number could be guessed from an unsalted hash. The business partner's wallet and the tax rate are public.
- There is no withdraw function. Money sent to payroll only leaves as pay, and money sent to bills only as payments to business partners.
- The app asks Zama's access list which amounts a wallet can read before it offers to unlock them.

## Caching & offline

Three caches, each holding only what it is allowed to:

| What | Where | Rule |
|---|---|---|
| **Query cache** (TanStack Query, persisted) | `src/lib/cache.ts`, wired in `src/App.tsx` with `PersistQueryClientProvider` | `localStorage` key `veyro.query-cache`. Only `isPersistedQuery` keys are saved: wagmi plain contract reads (`readContract`, `readContracts`, `balance`). `company` profile/directory/records queries contain PII/metadata and are memory-only; sign-out and wallet change clear the persisted cache and saved activity scans. Restored up to 24 h (`maxAge`), fresh for 30 s (`staleTime`), `gcTime` = 24 h, saves throttled to 0.8 s. `bigint` and `Map` are serialized explicitly. A confirmed transaction calls `invalidateQueries()` (see `lib/tx.ts`), and every write invalidates `["company"]`. Bump `CACHE_VERSION` when a persisted query's shape changes |
| **Never saved** | — | `zama.*` queries (`zama.decryption`, `zama.confidentialBalance`, `zama.hasPermit`, …), `activity` scans (they contain `Map`s and keep their own cursor), the catch-up queries, the SIWE token (`sessionStorage`, tab only), and anything not in the allow-list |
| **Vault log scans** | `src/lib/runs.ts` | `localStorage` keys `veyro.activity.v1:payroll:<vault>` and `…:bills:<vault>`: the next block to read plus the runs, deposits and transaction hashes found so far. Starts at the vault's creation block + 1 when the backend knows it, so a fresh vault scans one chunk and a reload reads only new blocks. When the public RPC reports pruned history, the app asks the backend for the blocks where the indexer saw this vault's events (`GET /api/v1/public/vaults/:address/blocks`) and reads only those blocks (`logsOfHintBlocks` in `runs.ts`) — no searching. Only if that hint is unavailable does the range get split into 8 pieces per round (`readRange`); an isolated block's logs are then asked on `VITE_ALCHEMY_RPC_URL` when set (Alchemy's free tier allows 10-block `getLogs` ranges, so single blocks only) or decoded from `eth_getBlockReceipts` on the official BNB Chain RPC (`logsFromBlockReceipts`). When `VITE_ALCHEMY_RPC_URL` is set, `chain.ts` uses it as the primary RPC (so scans, reads and the Zama permit network skip the throttled public RPC) and keeps the public RPC as the first fallback. Token-deposit blocks (cUSDC transfers to a bills vault) have no indexer hint and always use that slower path |
| **Decrypted figures** (memory only) | `src/lib/decrypted.ts`, used by `useAmounts`, `useTotals`, `useFunds` in `src/lib/runs.ts`; cleared in `session.tsx` on lock | `rememberAmount(contract, handle, value)` keeps what each handle decrypted to, `lastFigure(slot, fresh)` keeps the last number a place on screen showed when a new handle (new deposit, paid run, new cap) is still being decrypted. Never written to storage. While unlocked on a balance screen, the app re-checks active log scans and contract reads every 15 s (`LIVE_REFRESH_MS`); decryption runs again only when a handle changed. `inWallet` (the send form's `max`) and `refreshing` (the pay button's gate) stay strict: they only use fresh values; `inWalletSeen` is what the form prints meanwhile |
| **App shell** (service worker) | `public/sw.js`, registered in `src/main.tsx` when `import.meta.env.PROD` | `veyro-shell-v1`: `/` and `/index.html`, refreshed on each successful navigation. `veyro-assets-v1`: `/assets/*` cache-first (hashed names never change), other same-origin static files stale-while-revalidate. Pages are network-first with the cached `index.html` as the offline fallback. Cross-origin requests (API, chain RPC) and `/api/*` are never intercepted |

To reset a user's caches: clear site data, or bump `CACHE_VERSION` (query cache) and the two cache names in `public/sw.js` (app shell).

The app's navigation is one white panel, `src/ui/SideNav.tsx`, in groups: money and business. From 80rem it stands beside the page, and a white bar on top names the business, the page and the kind of account. On anything narrower the button at the top left opens the same panel over the page, in a native `<dialog>`, and Veyro's logo stands at the top right. Only add an entry when its page works. The public page has a plain white bar that comes in once its first screen is gone. App pages are pale, and everything that holds something is a white sheet with one thin edge. The public page is white. Each screen has at most one photo card for its main figure: a pane of frosted glass (`.glass`) over the sand, with dark text. On the dashboard the four figures stand on four such panes. Nothing else is glass. An empty screen (`Blank`) puts its words over the dunes (see Pictures). The logo's slanted strokes mean one thing: a locked amount. The start stands on the dunes, with its cards in the same glass. A list is a `Group`: its name on top, its rows below. Forms sit in a `Box`. Main buttons are orange, and an orange line marks the open page in the navigation. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and lead figures, Inter everything you read. A question before something final is `useAsk()` from `src/ui/Ask.tsx`. What unfolds uses `src/ui/Unfold.tsx`: one quick step, uncovered by an edge with the slant of the mark.

Colors say something, and always the same thing. `toneOf` in `src/lib/payroll.ts` picks them, and the word is always there too: orange waits for a person, blue is ready to go on, green is done, red is a problem or cannot be undone, sand is closed or not started. In the bars by month orange is people, blue is business partners and gold is tax. While amounts are locked those bars have no parts and the same length. "After payment" turns red when an account is short.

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
| Match cut | The photo card or date tile of a payroll turns into the card of the page it opens, and back. A bill's row turns into its page the same way | `src/ui/motion.ts` |
| Opening | On the public page the words land one by one, then the logo's strokes cover "amount". "Get started" rushes the camera into the dunes, and the app opens out of them | `src/pages/Landing.tsx`, `src/index.css` |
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

Sharing a payslip, attaching the bill itself, exporting records.

Each vault's run list, bill list and deposits are read from its own events, starting at the block `VeyroVaults` was deployed, 9,999 blocks at a time. It gets slower as the chain grows.
