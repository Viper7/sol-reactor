# Master Agent Handoff — SolReactor (v1 Built -> v2 "Meteora Reactor Rings" Pivot)

## 1. Repository, Quick Setup & Environment Notes
* **GitHub Repository:** `https://github.com/Viper7/sol-reactor` (`https://github.com/Viper7/sol-reactor.git`)
* **Original Reference Inspiration:** `https://banana-miner-organization.gitbook.io/banana-miner`
* **Clone & Run on Any Machine:**
  ```bash
  git clone https://github.com/Viper7/sol-reactor.git
  cd sol-reactor
  npm install
  npm test
  npm run dev
  ```
* **Original Author Local Path:** `C:\Users\Tanay\.gemini\antigravity\scratch\sol-reactor`
* **Platform / Dependency Notes:**
  * On Windows PowerShell 5.1, execution policy may block `npm.ps1` — use `npm.cmd` instead. (On macOS/Linux, standard `npm` works.)
  * Node.js `v24+` recommended.
  * **Important dependency warning:** Do **not** install `@solana/wallet-adapter-wallets` (its transitive `@stellar/stellar-sdk` postinstall fails on Windows `cmd.exe`). Moreover, the v2 pivot removes browser wallet-connect completely!
  * Rust/Anchor CLI is optional; if modifying `programs/sol_reactor/src/lib.rs` without local Anchor CLI, use Solana Playground (`https://beta.solpg.io`) or WSL2.

---

## 2. What Is Currently Built & Verified (v1 — SOL-Only Bonding Curve)
Everything currently in the repo implements **v1 (SolReactor SOL-only miner)** and passes both `npm.cmd test` (5/5 tests) and `npm.cmd run build`:

* **Website Routes (`http://localhost:3000` & `http://localhost:3000/docs`):**
  * `src/app/page.tsx` — Redesigned Next.js 15 dashboard with `Practice` (fake SOL simulator + Time-Warp controls) vs. `Devnet` mode switcher, `Guide` link to `/docs`, `Game totals`, `Your reactor`, `Deposit`, `Reactor levels`, interactive `StrategyChart`, `Invite friends`, `Top players`, and `Recent activity`.
  * `src/app/docs/page.tsx` — Built-in 6-section GitBook-style documentation portal (`/docs`).
  * `src/components/ReactorVisual.tsx` — Animated SVG fusion core HUD.
  * `src/components/StrategyChart.tsx` — Visual strategy comparison chart (`Weekly 6:1`, `Every two weeks 13:1`, `Every day`).
  * `src/components/SolanaWalletProvider.tsx` — Current v1 Solana Devnet Wallet Standard provider (to be removed/replaced in v2 zero-connect auth).
  * `src/app/layout.tsx`, `src/app/globals.css`, `tailwind.config.ts`.
* **v1 Protocol Math & Smart Contract:**
  * `programs/sol_reactor/src/lib.rs` — Anchor `0.30.1` Rust contract (hyperbolic `PSN/PSNH` bonding curve, Overclock Streaks, recycled Containment Tax, 4-stage Reactor Tiers, FOMO Jackpot).
  * `src/idl/sol_reactor.json`, `Anchor.toml`, `Cargo.toml`, `programs/sol_reactor/Cargo.toml`.
  * `src/lib/reactorEngine.ts` — Exact 1:1 TypeScript `BigInt` mirror of `lib.rs`.
  * `src/lib/solanaClient.ts` — PDA derivation & Anchor raw instruction builders.
  * `tests/reactorEngine.test.ts` — Vitest suite verifying v1 economics (5/5 passing).
  * `docs/README.md`, `docs/mechanics.md`, `docs/SUMMARY.md` — Exportable GitBook Markdown docs.

---

## 3. Target Architecture to Build Next (v2 — "Meteora Reactor Rings")
**Status:** Fully designed & approved conceptually with the user; **not yet coded**.

The user wants to pivot **SolReactor** from a SOL-deposit miner to a **novel, trust-minimized SPL token ecosystem on Meteora** with **NO wallet connect** and **NO sending tokens to any dev wallet**:

### A. Zero-Connect Wallet Verification ("Send-to-Yourself Dust Ping")
* Remove the **Connect Wallet** button entirely to eliminate wallet-drainer fear.
* **Read-Only Access:** User pastes any public Solana wallet address to view live Reactor Power, Meteora LP Rings, Streak, Tier, and Claimable `$SOL`.
* **Ownership Login:** Backend issues a 1-time 6-decimal challenge amount (e.g., `0.000142 SOL`) expiring in 10 minutes. User sends `0.000142 SOL` **from their own wallet to their own wallet** (`Address A -> Address A`). Backend detects the confirmed self-transfer via Helius/RPC and issues a signed HTTP-only session cookie.

### B. "Reactor Rings" — Gamified Meteora DLMM Defense-Mining (Zero Dev Custody)
Instead of sending tokens to a staking contract (which thins DEX liquidity), players keep tokens in their own wallet or open LP positions directly on **Meteora's official UI (`app.meteora.ag`)**. Our backend reads their live on-chain token balances & Meteora DLMM bin positions (`@meteora-ag/dlmm` read-only / RPC) and assigns Reactor Power multipliers:

| Reactor Ring | User Action (100% Own Wallet / Official Meteora UI) | Multiplier | Purpose |
| :--- | :--- | :--- | :--- |
| **1. Shield Wall** *(Floor Defender)* | Single-sided **`$SOL` LP bins below current price** (`-5%` to `-40%`) on Meteora | **`3.0x` Cores** | Pays users highest yield to build a real SOL buy-wall under the chart |
| **2. Containment Core** *(Volatility Absorber)* | Two-sided **`$SOL + $PLASMA` LP** spanning the active price bin | **`2.0x` Cores + Volatility Overclock** | Deepens active liquidity; staying in-range through volatility boosts Streak/IL-rebate |
| **3. High-Orbit Lock** *(Supply Squeeze)* | Single-sided **`$PLASMA` LP far above spot** (`+100%` to `+500%`) | **`1.5x` Cores** | Locks supply visibly on Meteora without creating near-term sell pressure |
| **4. Diamond Hold** *(Soft Lock)* | Holding **`$PLASMA`** untouched in Phantom/Solflare wallet | **`1.0x` Cores** | Zero LP knowledge needed; tokens never leave user's wallet |
| **5. Core Incineration** *(Optional Hard Sink)* | Sending `$PLASMA` to Solana's unspendable burn address (`1nc1nerator11111111111111111111111111111111`) | **`5.0x` Permanent Cores** | Permanently deletes supply; permanent cores never reset even if liquid balance is sold |
| **Anti-Suppressor Rule** | Single-sided **`$PLASMA` sell wall right above spot** (`+1%` to `+30%`) | **`0.0x` (Blocked)** | Prevents bots from farming rewards while suppressing price |

### C. "Break Containment" Soft-Lock Penalty
* Holding/defending uninterrupted builds **Overclock Streak** (`1x -> 10x`) and **Reactor Levels** (`Mk.I -> Mk.IV`).
* The moment the backend indexer detects an outbound `$PLASMA` sell/transfer or early LP pull, the user's **Streak resets to `0`**, **Tier drops to `Mk.I`**, and **unclaimed `$SOL` rewards forfeit back into the pool** for remaining unbroken defenders.
* *(Optional Layer C if user later requests it: a non-custodial 7d/14d/30d self-unlocking Anchor Time-Lock PDA with zero admin withdraw rights.)*

### D. Revenue & Real `$SOL` Payout Flywheel (Meteora Quote-Only Creator Fees)
* Token (`$PLASMA`) launches on **Meteora** (DBC graduating into permanently locked DAMM v2 / DLMM) with **Quote-Only (`SOL`-only) Creator Fee Collection** (e.g., `1.5%–2%` swap fee collected strictly in `$SOL`, zero token dumping).
* Backend Harvester periodically claims `$SOL` creator fees from Meteora and splits them via configurable percentages (example default):
  * **`50%–55%`** -> **Reactor Rings Yield Pool** (distributed in real `$SOL` proportional to `Effective Cores × Streak × Tier`).
  * **`20%`** -> **Critical Mass Jackpot Pool** (real `$SOL`, triggered automatically by live Meteora buys `>= 0.25 SOL` or new Shield Wall LPs `>= 0.50 SOL`; `70%` to last qualifying buyer/defender on countdown expiry, `30%` rollover).
  * **`10%–15%`** -> **Protocol-Owned Rising Floor LP** (deepens permanent bottom-bin SOL support).
  * **`10%–20%`** -> **Team Treasury** (native `$SOL` profit).

---

## 4. Concrete Implementation Roadmap for Next Agent
1. **Confirm Final Parameters with User (Quick Check):** Exact fee split percentages (e.g. `20%` team vs `10%` team), token name/ticker (`$PLASMA` or custom), and whether to start with local SQLite/JSON + mock Helius/Meteora simulator or wire straight to Supabase + Helius env vars.
2. **Backend Engine & API Routes (`src/app/api/*` + `src/lib/reactorRingsEngine.ts`):**
   * `POST /api/auth/challenge` & `GET /api/auth/session` — Self-transfer dust-ping verification (`0.000101–0.000999 SOL` self-transfer detection + signed HTTP-only cookie).
   * `POST /api/webhooks/helius` — Processes self-pings, `$PLASMA` sells/transfers (Break Containment), incinerator burns (`5x`), and Meteora swaps (Jackpot clock extensions).
   * `src/lib/meteoraScanner.ts` — Read-only Meteora DLMM bin classifier (`Shield Wall 3x`, `Containment Core 2x`, `High-Orbit 1.5x`, `Anti-Suppressor 0x`) with a clean mock adapter for **Practice Mode**.
   * `POST /api/reactor/claim` & Payout Worker — Queues/executes direct `$SOL` transfers to verified user addresses from the fee-funded payout wallet.
3. **Frontend Redesign for v2 (`src/app/page.tsx` + interactive Meteora Bin Visualizer component):**
   * Replace Wallet Connect with **"Paste Solana Address" + Self-Ping Verify** UX.
   * Add an interactive **Meteora Price-Bin Liquidity Visualizer** (showing live price bin in the center, Shield Wall SOL bins below, Containment Core bins around spot, High-Orbit `$PLASMA` bins above, and Anti-Suppressor danger zone).
   * Preserve **Practice Mode** with interactive controls to simulate Meteora buys, price dips into the Shield Wall, volatility spikes, self-ping verification, burns, and Break Containment penalties.
4. **Tests & Docs:**
   * Update `tests/` to cover Reactor Rings scoring, Anti-Suppressor `0x` rule, Break Containment forfeiture, self-ping auth verification, and Meteora fee split accounting.
   * Update `src/app/docs/page.tsx` and `docs/*.md` to document the v2 Meteora Reactor Rings architecture.
