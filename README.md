# SolReactor — Gamified Anti-Drain Solana Bonding-Curve Miner

A full-stack Solana replication and evolution of **Banana Miner**, preserving its dynamic hyperbolic TVL bonding-curve math (`PSN = 10,000`, `PSNH = 5,000`, `8.00%` base daily output, SOL-only vault with no inflationary token) while solving the classic ROI miner pool-drain problem through on-chain game theory.

## What's Inside

* **`programs/sol_reactor/src/lib.rs`** — Complete Solana **Anchor (Rust)** smart contract (`initialize`, `ignite_reactor`, `deploy_cores`, `overclock_reactor`, `extract_plasma`, `upgrade_reactor`, `settle_jackpot`).
* **`src/idl/sol_reactor.json` & `src/lib/solanaClient.ts`** — Anchor IDL, PDA derivation (`global_config`, `vault`, `user_miner`), and Web3 transaction builders.
* **`src/lib/reactorEngine.ts` & `tests/reactorEngine.test.ts`** — Exact BigInt fixed-point mirror of the Rust smart contract + automated Vitest economic test suite.
* **`src/app/page.tsx`** — Next.js + Tailwind + Solana Wallet Adapter dApp featuring an animated Tokamak/Dyson Fusion Core visualizer, **Interactive Sandbox Time-Warp Simulator** (`25 SOL` test balance + `+1h` / `+4h` / `+12h` / `Expire Jackpot` controls), and **Live Solana Devnet Mode** (Phantom & Solflare).
* **`src/app/docs/page.tsx` & `docs/`** — Built-in GitBook-style documentation portal (`/docs`) plus Markdown files ready for GitBook import.

## Quick Start

```powershell
npm.cmd install
npm.cmd test
npm.cmd run dev
```

Open `http://localhost:3000` for the Reactor Dashboard and `http://localhost:3000/docs` for the GitBook Documentation Portal.
