"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

interface DocSection {
  id: string;
  title: string;
  content: React.ReactNode;
}

function H1({ children }: { children: React.ReactNode }) {
  return (
    <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.01em] text-fg">
      {children}
    </h1>
  );
}

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="pt-4 text-[20px] font-medium leading-7 text-fg">{children}</h2>;
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-[15px] leading-6 text-fg-2">{children}</p>;
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-card p-4 text-[15px] leading-6 text-fg-2">
      {children}
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-surface-raised px-1 py-0.5 font-mono text-[13px] text-fg">
      {children}
    </code>
  );
}

const strong = "font-medium text-fg";

const GLOSSARY: [string, string][] = [
  ["Pool", "All the SOL held by the game contract. Every payout comes out of it, and every deposit and withdrawal fee goes into it"],
  ["Cores", "Your share of the pool. You get them by depositing SOL or reinvesting. They don't expire"],
  ["Plasma", "What your Cores produce, every second. It's worth SOL and you can reinvest it, withdraw it or spend it on upgrades"],
  ["Daily output", "How much Plasma your Cores produce in a day, as a share of your Cores. It starts at 8% and rises with your level and streak"],
  ["Reinvest", "Turn your Plasma into more Cores. There's no fee and it builds your streak"],
  ["Withdraw", "Turn your Plasma into SOL and send it to your wallet. You pay the withdrawal fee and your streak resets"],
  ["Withdrawal fee", "A cut of each withdrawal, between 3% and 50%, that stays in the pool for everyone still playing"],
  ["Streak", "How many times in a row you've reinvested, at least 4 hours apart, up to 10. Each level gives 2.5% bonus Cores when you reinvest and lowers your fee"],
  ["Storage", "How long Plasma can pile up before your reactor stops producing more. 12 hours at level 1, up to 48 hours at level 4"],
  ["Level", "Your reactor's upgrade stage, 1 to 4. Higher levels earn more, store longer and pay lower fees"],
  ["Last-deposit prize", "2% of every deposit goes into a prize. Whoever made the last deposit of 0.10 SOL or more when the timer runs out wins 70% of it"],
  ["Practice mode", "A copy of the game that runs in your browser with fake SOL. Nothing you do there is real"],
  ["Devnet", "Solana's free test network. It uses real wallets but test SOL with no value"],
];

export default function GuidePage() {
  const [activeId, setActiveId] = useState<string>("overview");

  const sections: DocSection[] = [
    {
      id: "overview",
      title: "Start here",
      content: (
        <div className="space-y-4">
          <H1>What SolReactor is</H1>
          <P>
            SolReactor is a game on Solana. You put SOL into a shared pool and get Cores, your share
            of it. Your Cores produce Plasma every second, and you decide what to do with it: reinvest
            it for more Cores, or withdraw it as SOL.
          </P>
          <Note>
            <span className={strong}>SOL only.</span> There is no SolReactor token. Everything you
            deposit and earn is SOL, held by the game contract.
          </Note>

          <H2>How it works</H2>
          <ol className="list-inside list-decimal space-y-2 text-[15px] leading-6 text-fg-2">
            <li>
              <span className={strong}>Deposit SOL.</span> You get Cores. Your deposit stays in the
              pool and can&apos;t be pulled out directly. You earn SOL back over time instead.
            </li>
            <li>
              <span className={strong}>Earn every second.</span> Cores produce Plasma at 8% a day to
              start, up to about 12.5% with upgrades and a full streak.
            </li>
            <li>
              <span className={strong}>Reinvest or withdraw.</span> Reinvesting has no fee and builds
              your streak. Withdrawing pays you SOL minus a fee of 3% to 50%, and that fee stays in
              the pool.
            </li>
            <li>
              <span className={strong}>Go for the prize.</span> 2% of every deposit funds a prize. A
              deposit of 0.10 SOL or more puts you in the lead and adds 30 minutes to the timer. If
              you&apos;re still leading when it ends, you win 70% of the prize.
            </li>
          </ol>

          <H2>The risk, plainly</H2>
          <P>
            Payouts come from the pool, which is filled by other players&apos; deposits. If new
            deposits slow down, what your Plasma is worth in SOL goes down too. Nothing guarantees you
            get back what you put in. Try Practice mode first, and only use SOL you can afford to
            lose.
          </P>
        </div>
      ),
    },
    {
      id: "glossary",
      title: "Words you'll see",
      content: (
        <div className="space-y-4">
          <H1>Words you&apos;ll see</H1>
          <P>Every game term on the dashboard, in one line each.</P>
          <dl className="divide-y divide-line border-y border-line">
            {GLOSSARY.map(([term, def]) => (
              <div key={term} className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-[10rem_1fr] sm:gap-6">
                <dt className="text-[15px] font-medium text-fg">{term}</dt>
                <dd className="text-[15px] leading-6 text-fg-2">{def}</dd>
              </div>
            ))}
          </dl>
        </div>
      ),
    },
    {
      id: "bonding-curve",
      title: "How prices work",
      content: (
        <div className="space-y-4">
          <H1>How prices work</H1>
          <P>
            Cores don&apos;t have a fixed price. The game works out how much SOL a deposit buys, and
            how much SOL your Plasma is worth, from two things: how much SOL is in the pool and how
            much Plasma exists across all players. More SOL in the pool means Plasma is worth more.
          </P>
          <P>
            It uses the same formula as Banana Miner, the game SolReactor is based on (
            <Code>PSN = 10,000</Code>, <Code>PSNH = 5,000</Code>):
          </P>
          <pre className="overflow-x-auto rounded-xl border border-line bg-surface-deep p-4 font-mono text-[13px] leading-5 text-fg-2">
{`calculate_trade(rt, rs, bs) =
    (PSN * bs) / (PSNH + ((PSN * rs + PSNH * rt) / rt))

Buying Plasma:  rt = deposit_lamports, rs = tvl_lamports, bs = market_plasma
Selling Plasma: rt = user_plasma,      rs = market_plasma, bs = tvl_lamports
1 Core = 1,080,000 Plasma, so a Core produces 8% of itself per day`}
          </pre>

          <H2>What this means for you</H2>
          <ul className="list-inside list-disc space-y-2 text-[15px] leading-6 text-fg-2">
            <li>
              <span className={strong}>Very large trades get a worse rate.</span> Buying or selling
              a big slice of the pool at once costs more, so one player can&apos;t take it over in a
              single move.
            </li>
            <li>
              <span className={strong}>Reinvesting helps everyone a little.</span> When you reinvest,
              only 20% of that Plasma is added to the shared supply. When you withdraw, 80% is. Less
              new supply keeps each Core worth more.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: "anti-drain",
      title: "Fees and streaks",
      content: (
        <div className="space-y-4">
          <H1>Fees and streaks</H1>
          <P>
            Games like this tend to fail when players withdraw every day and the pool empties faster
            than it fills. SolReactor rewards reinvesting and charges for draining, in two ways.
          </P>

          <H2>Reinvest streak</H2>
          <P>
            Each reinvest at least 4 hours after the last one adds a streak level, up to 10. Each
            level gives you 2.5% bonus Cores when you reinvest, so a full streak means 25% more.
            Withdrawing resets the streak to 0.
          </P>

          <H2>Withdrawal fee</H2>
          <P>
            The fee starts at <span className={strong}>15%</span>. It drops to{" "}
            <span className={strong}>10%</span> at streak 3 and <span className={strong}>5%</span> at
            streak 5. Levels 3 and 4 take another 3% or 6% off, down to a floor of 3%. Withdrawing
            again without reinvesting in between adds 10% each time, up to 50%. All of the fee stays
            in the pool.
          </P>
        </div>
      ),
    },
    {
      id: "tiers-jackpot",
      title: "Levels and the prize",
      content: (
        <div className="space-y-4">
          <H1>Levels and the prize</H1>
          <P>
            To move up a level you need a minimum number of Cores, and you spend Plasma to upgrade.
            Each level earns more and stores longer, and levels 3 and 4 also lower your withdrawal
            fee.
          </P>

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead className="bg-surface-card text-[12px] text-fg-3">
                <tr>
                  <th className="h-9 px-4 font-normal">Level</th>
                  <th className="px-4 text-right font-normal">Cores needed</th>
                  <th className="px-4 text-right font-normal">Upgrade cost</th>
                  <th className="px-4 text-right font-normal">Output</th>
                  <th className="px-4 text-right font-normal">Storage</th>
                  <th className="px-4 text-right font-normal">Fee discount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line font-mono tabular-nums text-fg-2">
                {[
                  ["1 · Mk.I Spark", "0", "Free", "1.00×", "12 h", "None"],
                  ["2 · Mk.II Pulse", "500", "54M Plasma", "1.06×", "24 h", "None"],
                  ["3 · Mk.III Tokamak", "2,500", "270M Plasma", "1.14×", "36 h", "−3%"],
                  ["4 · Mk.IV Dyson", "10,000", "1.08B Plasma", "1.25×", "48 h", "−6%"],
                ].map(([name, ...cells]) => (
                  <tr key={name}>
                    <td className="h-11 px-4 font-sans text-fg">{name}</td>
                    {cells.map((c, i) => (
                      <td key={i} className="px-4 text-right">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <H2>Last-deposit prize</H2>
          <P>
            2% of every deposit goes into the prize. Any deposit of 0.10 SOL or more makes you the
            leader and adds 30 minutes to the timer, which never runs longer than 6 hours. When it
            runs out, the leader gets 70% of the prize and the other 30% starts the next round.
          </P>
        </div>
      ),
    },
    {
      id: "referrals-strategy",
      title: "Invites and rhythm",
      content: (
        <div className="space-y-4">
          <H1>Invites and a steady rhythm</H1>
          <P>Your invite link pays both sides when a friend deposits through it.</P>
          <ul className="list-inside list-disc space-y-2 text-[15px] leading-6 text-fg-2">
            <li>
              <span className={strong}>You</span> get Plasma worth 10% of their deposit, right away.
            </li>
            <li>
              <span className={strong}>Your friend</span> gets 2% extra Cores on that deposit.
            </li>
          </ul>

          <H2>A rhythm the game rewards</H2>
          <Note>
            Reinvest once or twice a day for six days to build your streak past 5, then withdraw on
            day seven at the lowest fee. The calculator on the dashboard compares this with
            withdrawing every day. This is how the rules work, not financial advice.
          </Note>
        </div>
      ),
    },
    {
      id: "smart-contract",
      title: "For developers",
      content: (
        <div className="space-y-4">
          <H1>For developers</H1>
          <P>
            The Anchor 0.30.1 contract lives in <Code>programs/sol_reactor/src/lib.rs</Code>.
          </P>

          <dl className="divide-y divide-line rounded-xl border border-line font-mono text-[13px]">
            {[
              ["GlobalConfig PDA", 'seeds = [b"global_config"]'],
              ["Vault PDA", 'seeds = [b"vault"], holds the pool and prize SOL'],
              ["UserMiner PDA", 'seeds = [b"user_miner", user.key().as_ref()]'],
              ["Fees", "3.0% platform fee + 2.0% to the prize"],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-[11rem_1fr]">
                <dt className="text-fg-3">{k}</dt>
                <dd className="text-fg-2">{v}</dd>
              </div>
            ))}
          </dl>

          <H2>Deploy with Anchor or Solana Playground</H2>
          <pre className="overflow-x-auto rounded-xl border border-line bg-surface-deep p-4 font-mono text-[13px] leading-5 text-fg-2">
{`# Option A: Anchor CLI (Linux, macOS or WSL2)
anchor build
anchor deploy --provider.cluster devnet

# Option B: Solana Playground in the browser (https://beta.solpg.io)
# 1. Create an Anchor project and paste programs/sol_reactor/src/lib.rs
# 2. Build, then deploy to Devnet
# 3. Call initialize(treasuryPubkey), then igniteReactor(seedLamports)
# 4. Paste the program ID under Devnet > Contract on the dashboard`}
          </pre>
        </div>
      ),
    },
  ];

  const current = sections.find((s) => s.id === activeId) ?? sections[0];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-surface-page/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-8">
          <Link href="/" className="flex items-center gap-2" aria-label="SolReactor home">
            <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden>
              <circle cx="10" cy="10" r="8.25" fill="none" stroke="#ededed" strokeWidth="1.5" />
              <circle cx="10" cy="10" r="3.5" fill="#5aa7ff" />
            </svg>
            <span className="text-[16px] font-medium leading-none text-fg">SolReactor</span>
            <span className="ml-2 text-body text-fg-3">Guide</span>
          </Link>
          <Link
            href="/"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface-raised px-3 text-body text-fg transition-colors duration-150 ease-out hover:bg-[#2a2a2d]"
          >
            <ArrowLeft className="h-4 w-4 text-fg-2" strokeWidth={1.5} />
            Back to the game
          </Link>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-12 px-4 py-12 sm:px-8 md:grid-cols-[240px_1fr]">
        <nav aria-label="Guide sections">
          <ol className="space-y-0.5 md:sticky md:top-24">
            {sections.map((sec, i) => {
              const active = sec.id === current.id;
              return (
                <li key={sec.id}>
                  <button
                    onClick={() => setActiveId(sec.id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-body transition-colors duration-150 ease-out ${
                      active
                        ? "bg-surface-raised text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                        : "text-fg-2 hover:bg-surface-card hover:text-fg"
                    }`}
                  >
                    <span className="w-4 font-mono text-meta text-fg-3">{i + 1}</span>
                    {sec.title}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <article key={current.id} className="max-w-[44rem] animate-rise">
          {current.content}
        </article>
      </div>
    </div>
  );
}
