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
| `/app` | The newest payroll, the company's cards, then every earlier payroll from chain events |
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
- There is no withdraw function. Money sent to payroll only leaves as pay.
- The app asks Zama's access list which amounts a wallet can read before it offers to unlock them.

Navigation is one centered glass bar, `.dock` in `src/index.css`, on phones and desktop. Only add a tab when its page works. Pages are white. Veyro's logo stands top right, level with the title or the way back. Each screen has at most one orange card (`Hero`) for its main figure. Its words keep to the left. A photo of a real payday from around 1940 is printed over the whole card in the slanted strokes of the logo (see Pictures). An empty screen (`Blank`) prints the same kind of picture on paper. Steps are strokes too: solid is done. Related things sit in a warm grey `Box`. Main buttons are black, so they do not compete with the orange card. `WalletMark` draws the same strokes for the same address. Icons come from `lucide-react`. Geist sets headings and totals. Inter sets everything else.

## On a phone

- `.page` in `src/index.css` leaves room for the phone's own parts through `env(safe-area-inset-*)`: the time, signal and battery on top, the home bar below, the camera at the side when the phone lies flat. On an iPhone 16 that is 59 px on top and 34 px below. A browser with its own bar on top reports no room there, so the page then starts 8 px lower instead.
- What scrolls fades out under the time and battery (`.status-bar`) and behind the home bar (`.home-bar`).
- The orange card opens the page, right under the title or the view switch. Unlock, notes and checks go below it. The whole card then fits above the pay button in Safari on an iPhone 16, about 393 by 659 px.
- Tablets get the same single column with a larger card. From 64rem most pages have two columns, and the newest payroll on `/app` gets one card across the page.

## Motion

| Move | When it plays | Where it lives |
|---|---|---|
| Crash zoom | The card opens on giant strokes, and the camera pulls back until they form the picture, once per visit. When a payment goes through, the camera rushes in, "Payment sent" stands on plain orange, and the next picture comes back out | `press` in `src/ui/art.tsx` |
| Whip pan | Between tabs, in the direction of the bar | `src/ui/motion.ts` |
| Match cut | The orange card or date tile of a payroll turns into the card of the page it opens, and back. Same from a company card to its page | `src/ui/motion.ts` |
| Poster | On the public page the words land one by one, then the logo's strokes cover "salary". "Open the app" rushes the camera into the picture, and the app opens out of the orange | `src/pages/Landing.tsx`, `src/index.css` |
| Cards that grow | The steps on the public page grow in place. A company card grows into the page it opens | `How` in `Landing.tsx`, `src/ui/Deck.tsx` |
| Shape morph | Locked strokes turn into figures on unlock, and back on lock. The light ink of the picture comes and goes with them, and the vault wheel makes one turn | `src/ui/morph.ts`, `src/ui/art.tsx` |

- Timing and keyframes sit in `src/index.css`. Move between pages with `useGo()`. Parts that two pages share carry the same `data-part`.
- A tap ends a running move, and a tap on the bar still changes the tab. The last tap always wins. A keyboard and the browser's back button change the page at once.
- People who ask for less motion get short fades. Browsers without view transitions change the page at once.
- "Payment sent" plays only after the chain confirms the payment.
- If a picture takes longer than 900 ms to load, it fades in instead of zooming. Without it the card keeps its plain lines.
- After a font update, run `python3 scripts/glyphs.py`, so the strokes still turn into the right figures.

## Pictures

`src/ui/engrave.ts` prints a grey map from `public/art` as strokes on a canvas. A stroke swells in the shadows. Light parts get a second, light ink. While amounts are locked, the card prints in dark ink only. Waiting men mean a payroll is not paid yet. A man with his payslip means it is.

To add a picture, save a grey WebP of 480 by 320 px, or 960 by 300 for a card across the page. Tone 158 is empty paper, darker is shadow, lighter is light. Keep the left side empty for the words. Then add its name to `pictures` in `src/ui/art.tsx`.

The photos come from the Farm Security Administration / Office of War Information collection, Library of Congress, Prints & Photographs Division. Each is cropped and cut out from its background.

| Files | Photo | Rights field of its record |
|---|---|---|
| `queue`, `queue-wide` | [Decatur, Alabama. Ingalls Shipbuilding Company. Waiting in line for paychecks](https://www.loc.gov/pictures/item/2017826490/), Jack Delano, July 1942 | Empty, check before launch |
| `slip`, `slip-wide` | [Decatur, Alabama. Ingalls Shipbuilding Company. Payday](https://www.loc.gov/pictures/item/2017833743/), Jack Delano, July 1942 | No known restrictions |
| `typewriter` | [Typewriter](https://www.loc.gov/pictures/item/2017698702/), Howard Liberman, September 1942 | Not read yet, check before launch |
| `badge` | [Workman at the naval air base. Corpus Christi, Texas](https://www.loc.gov/pictures/item/2017788451/), Russell Lee, December 1940 | No known restrictions |
| `vault` | [Postage stamp storage vault, Bureau of Engraving and Printing](https://www.loc.gov/pictures/item/2017764876/), Arthur Rothstein, 1938 | Not read yet, check before launch |
| `ledger` | [Bookkeeper of insurance company. Chicago, Illinois](https://www.loc.gov/pictures/item/2017788867/), Russell Lee, April 1941 | No known restrictions |

The photos show real people. These records cover copyright, not the right to use a person's likeness in trade. Check that too before a commercial launch.

## Not built yet

Sharing a payslip, vendor bills, the audit log.

The run list reads events straight from the RPC, 9,999 blocks at a time. It gets slower as the chain grows.
