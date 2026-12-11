"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Lock,
  RefreshCw,
  X,
} from "lucide-react";
import {
  ActivityEvent,
  GlobalState,
  JACKPOT_WINNER_SHARE_BPS,
  LAMPORTS_PER_SOL_BI,
  MAX_COMPOUND_STREAK,
  PLASMA_PER_CORE,
  REACTOR_TIERS,
  STREAK_COOLDOWN_SECS,
  UserReactorState,
  bpsMul,
  computeContainmentTaxBps,
  createBlankUserState,
  createInitialProtocolState,
  estimateEffectiveDailyYieldPct,
  executeDeployCores,
  executeExtractPlasma,
  executeOverclockReactor,
  executeSettleJackpot,
  executeUpgradeReactor,
  formatCompactNumber,
  getStorageFillRatio,
  getUserPlasma,
  quoteDeployCores,
  quoteExtractPlasma,
} from "@/lib/reactorEngine";
import {
  SOL_REACTOR_PROGRAM_ID_PLACEHOLDER,
  buildDeployCoresTx,
  buildSimpleUserActionTx,
} from "@/lib/solanaClient";
import { ReactorVisual } from "@/components/ReactorVisual";
import { STRATEGY_SWATCH, StrategyChart } from "@/components/StrategyChart";

const WalletMultiButtonDynamic = dynamic(
  async () =>
    (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false }
);

const DEMO_WALLET_ADDRESS = "Reac9xQf8mK3pVz71sL4nJ2wYb6cTd5uHqA8vXp9SOL";
const DEMO_REFERRER_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

interface LeaderboardEntry {
  address: string;
  cores: number;
  tier: number;
  streak: number;
  depositedSol: number;
  isUser?: boolean;
}

const SEEDED_OPERATORS: LeaderboardEntry[] = [
  { address: "7xKXtg…gAsU", cores: 18_420, tier: 3, streak: 10, depositedSol: 24.5 },
  { address: "9pLmN2…kR4W", cores: 11_950, tier: 3, streak: 8, depositedSol: 16.0 },
  { address: "3vQt8H…mP9Z", cores: 6_310, tier: 2, streak: 7, depositedSol: 9.2 },
  { address: "5dWz1B…xT6Q", cores: 2_840, tier: 2, streak: 5, depositedSol: 4.5 },
];

type Pattern = "6-1" | "13-1" | "daily-drain";

const STRATEGIES: { id: Pattern; label: string; hint: string }[] = [
  { id: "6-1", label: "Weekly", hint: "Reinvest 6 days, withdraw on day 7" },
  { id: "13-1", label: "Every two weeks", hint: "Reinvest 13 days, withdraw on day 14" },
  { id: "daily-drain", label: "Every day", hint: "Withdraw daily, never reinvest" },
];

const EVENT_LABEL: Record<ActivityEvent["action"], string> = {
  DEPLOY: "Deposit",
  OVERCLOCK: "Reinvest",
  EXTRACT: "Withdraw",
  UPGRADE: "Upgrade",
  JACKPOT: "Prize",
};

/* ---------- formatting ---------- */

function fmtSol(lamports: bigint, decimals = 4): string {
  return (Number(lamports) / 1e9).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtClock(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

function fmtSpan(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${Math.max(1, m)} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function fmtAgo(secs: number): string {
  if (secs < 60) return "now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86_400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86_400)}d ago`;
}

function shortAddr(addr: string): string {
  if (!addr) return "None";
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/* ---------- strategy projection (same rules as before, now per day) ---------- */

function simulateStrategy(sol: number, days: number, pattern: Pattern, tier: number) {
  let coresValueSol = sol * 0.95; // after 3% platform fee + 2% prize pool
  let totalClaimedSol = 0;
  let streak = 0;
  let consecClaims = 0;
  const values = [0];

  for (let d = 1; d <= days; d++) {
    const dailyRate = 0.08 * (1 + streak * 0.025);
    const generatedSol = coresValueSol * dailyRate;
    const isClaimDay =
      pattern === "daily-drain" ||
      (pattern === "6-1" && d % 7 === 0) ||
      (pattern === "13-1" && d % 14 === 0);

    if (isClaimDay) {
      const taxPct = Number(computeContainmentTaxBps(streak, consecClaims, tier)) / 10_000;
      totalClaimedSol += generatedSol * (1 - taxPct) * 0.97;
      streak = 0;
      consecClaims += 1;
    } else {
      streak = Math.min(MAX_COMPOUND_STREAK, streak + 1);
      consecClaims = 0;
      coresValueSol += generatedSol * (1 + streak * 0.025 * 0.25);
    }
    values.push(totalClaimedSol);
  }
  return { values, backingSol: coresValueSol, claimedSol: totalClaimedSol };
}

/* ---------- small pieces ---------- */

/** Ten-segment instrument meter: the reactor's signature gauge. */
function Meter10({
  value,
  tone = "accent",
}: {
  value: number;
  tone?: "accent" | "neutral" | "warn";
}) {
  return (
    <div className="flex gap-1" aria-hidden>
      {Array.from({ length: 10 }).map((_, i) => {
        const f = Math.max(0, Math.min(1, value - i));
        return (
          <div key={i} className="h-2 flex-1 overflow-hidden rounded-[2px] bg-surface-raised">
            <div
              className={`h-full origin-left transition-transform duration-300 ease-out ${
                tone === "warn" ? "bg-warn" : tone === "neutral" ? "bg-fg-2" : "bg-accent"
              }`}
              style={{ transform: `scaleX(${f})` }}
            />
          </div>
        );
      })}
    </div>
  );
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl border border-line bg-surface-card ${className}`}>
      {children}
    </div>
  );
}

function QuoteRow({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-fg-2">{label}</span>
      <span className="font-mono tabular-nums text-fg">{value}</span>
    </div>
  );
}

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40";
const btnPrimary = `${btnBase} bg-fg text-surface-page hover:bg-white`;
const btnSecondary = `${btnBase} border border-line bg-surface-raised text-fg hover:border-[rgba(237,237,237,0.16)] hover:bg-[#2a2a2d]`;
const btnQuiet = `${btnBase} text-fg-2 hover:bg-surface-raised hover:text-fg`;

export default function SolReactorDashboard() {
  const { connection } = useConnection();
  const wallet = useWallet();

  // "sandbox" = Practice mode (fake SOL, runs in the browser); "devnet" = Solana test network
  const [mode, setMode] = useState<"sandbox" | "devnet">("sandbox");
  const [customProgramId, setCustomProgramId] = useState<string>(
    SOL_REACTOR_PROGRAM_ID_PLACEHOLDER
  );
  const [showDeployModal, setShowDeployModal] = useState(false);

  // Simulated clock offset so practice users can skip ahead
  const [timeOffsetSecs, setTimeOffsetSecs] = useState<number>(0);
  const [nowWallSecs, setNowWallSecs] = useState<number>(() =>
    Math.floor(Date.now() / 1000)
  );
  const effectiveNow = nowWallSecs + timeOffsetSecs;

  const [sandboxBalanceLamports, setSandboxBalanceLamports] = useState<bigint>(
    25n * LAMPORTS_PER_SOL_BI
  );
  const [devnetBalanceLamports, setDevnetBalanceLamports] = useState<bigint>(0n);

  const [globalState, setGlobalState] = useState<GlobalState>(() =>
    createInitialProtocolState(Math.floor(Date.now() / 1000))
  );
  const [userState, setUserState] = useState<UserReactorState>(() =>
    createBlankUserState(DEMO_WALLET_ADDRESS, Math.floor(Date.now() / 1000))
  );
  const [demoReferrerState, setDemoReferrerState] = useState<UserReactorState>(() =>
    createBlankUserState(DEMO_REFERRER_ADDRESS, Math.floor(Date.now() / 1000))
  );

  const [depositSolInput, setDepositSolInput] = useState<string>("1.0");
  const [useReferralBonus, setUseReferralBonus] = useState<boolean>(true);
  const [copiedRef, setCopiedRef] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    type: "success" | "error" | "info";
    msg: string;
  } | null>(null);

  const [calcSol, setCalcSol] = useState<number>(5);
  const [calcDays, setCalcDays] = useState<number>(14);
  const [calcPattern, setCalcPattern] = useState<Pattern>("6-1");

  const [events, setEvents] = useState<ActivityEvent[]>(() => {
    const t = Math.floor(Date.now() / 1000);
    return [
      {
        id: "ev-1",
        ts: t - 120,
        actor: "7xKXtg…gAsU",
        action: "DEPLOY",
        detail: "2.50 SOL in, 2,140 Cores, prize timer +30 min",
        solAmount: 2.5,
      },
      {
        id: "ev-2",
        ts: t - 340,
        actor: "9pLmN2…kR4W",
        action: "OVERCLOCK",
        detail: "+910 Cores, streak 8",
      },
      {
        id: "ev-3",
        ts: t - 690,
        actor: "4bKp9R…zW1M",
        action: "EXTRACT",
        detail: "0.82 SOL out, 0.15 SOL fee kept in pool",
        solAmount: 0.82,
      },
    ];
  });

  useEffect(() => {
    const timer = setInterval(() => setNowWallSecs(Math.floor(Date.now() / 1000)), 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (mode !== "devnet" || !wallet.publicKey) return;
    let cancelled = false;
    connection
      .getBalance(wallet.publicKey)
      .then((bal) => {
        if (!cancelled) setDevnetBalanceLamports(BigInt(bal));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mode, wallet.publicKey, connection]);

  const notify = (type: "success" | "error" | "info", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 5000);
  };

  const pushEvent = (action: ActivityEvent["action"], detail: string, solAmount?: number) => {
    const actor =
      mode === "devnet" && wallet.publicKey ? shortAddr(wallet.publicKey.toBase58()) : "You";
    setEvents((prev) => [
      { id: `${Date.now()}-${Math.random()}`, ts: effectiveNow, actor, action, detail, solAmount },
      ...prev.slice(0, 9),
    ]);
  };

  /* ---------- derived ---------- */

  const parsedDepositLamports = useMemo(() => {
    const val = parseFloat(depositSolInput);
    if (Number.isNaN(val) || val <= 0) return 0n;
    return BigInt(Math.floor(val * 1_000_000_000));
  }, [depositSolInput]);

  const livePlasma = useMemo(() => getUserPlasma(userState, effectiveNow), [userState, effectiveNow]);
  const fillRatio = useMemo(
    () => getStorageFillRatio(userState, effectiveNow),
    [userState, effectiveNow]
  );
  const currentTierMeta = REACTOR_TIERS[userState.tier];
  const nextTierMeta = userState.tier < 3 ? REACTOR_TIERS[userState.tier + 1] : null;
  const storageHours = currentTierMeta.storageCapSecs / 3600;

  const deployQuote = useMemo(
    () =>
      quoteDeployCores(parsedDepositLamports, globalState, userState, useReferralBonus, effectiveNow),
    [parsedDepositLamports, globalState, userState, useReferralBonus, effectiveNow]
  );
  const extractQuote = useMemo(
    () => quoteExtractPlasma(globalState, userState, effectiveNow),
    [globalState, userState, effectiveNow]
  );
  const currentTaxBps = useMemo(
    () =>
      computeContainmentTaxBps(userState.compoundStreak, userState.consecutiveClaims, userState.tier),
    [userState.compoundStreak, userState.consecutiveClaims, userState.tier]
  );
  const effectiveDailyYieldPct = useMemo(() => estimateEffectiveDailyYieldPct(userState), [userState]);

  const streakCooldownRemaining = Math.max(
    0,
    userState.lastCompoundTs + STREAK_COOLDOWN_SECS - effectiveNow
  );
  const jackpotRemainingSecs = Math.max(0, globalState.jackpotEndsAt - effectiveNow);
  const jackpotPrizeLamports = bpsMul(globalState.jackpotLamports, JACKPOT_WINNER_SHARE_BPS);
  const activeWalletBalance = mode === "sandbox" ? sandboxBalanceLamports : devnetBalanceLamports;

  const reinvestCores =
    (livePlasma / PLASMA_PER_CORE) *
    (10000n +
      BigInt(
        Math.min(
          MAX_COMPOUND_STREAK,
          userState.compoundStreak + (streakCooldownRemaining === 0 ? 1 : 0)
        )
      ) *
        250n) /
    10000n;

  const hasReactor = userState.cores > 0n;
  const storageFull = fillRatio >= 1;
  const taxPct = Number(currentTaxBps) / 100;

  /* ---------- handlers (unchanged logic) ---------- */

  const requireDevnetReady = (): boolean => {
    if (!wallet.publicKey || !wallet.sendTransaction) {
      notify("error", "Connect a Solana wallet first");
      return false;
    }
    if (customProgramId === SOL_REACTOR_PROGRAM_ID_PLACEHOLDER) {
      setShowDeployModal(true);
      notify("info", "Add your Devnet contract address first, or switch to Practice");
      return false;
    }
    return true;
  };

  const handleDeploy = async () => {
    try {
      if (parsedDepositLamports < 10_000_000n) {
        notify("error", "The smallest deposit is 0.01 SOL");
        return;
      }

      if (mode === "devnet") {
        if (!requireDevnetReady() || !wallet.publicKey) return;
        const tx = await buildDeployCoresTx({
          connection,
          programId: new PublicKey(customProgramId),
          user: wallet.publicKey,
          treasury: wallet.publicKey,
          lamports: parsedDepositLamports,
        });
        const sig = await wallet.sendTransaction(tx, connection);
        notify("success", `Deposit sent, transaction ${shortAddr(sig)}`);
        return;
      }

      if (sandboxBalanceLamports < parsedDepositLamports) {
        notify("error", "Not enough practice SOL. Use +10 SOL in the top bar to add more");
        return;
      }

      const res = executeDeployCores(
        globalState,
        userState,
        parsedDepositLamports,
        useReferralBonus ? demoReferrerState : null,
        effectiveNow
      );
      setSandboxBalanceLamports((b) => b - parsedDepositLamports);
      setGlobalState(res.global);
      setUserState(res.user);
      if (res.referrer) setDemoReferrerState(res.referrer);

      const solNum = Number(parsedDepositLamports) / 1e9;
      pushEvent(
        "DEPLOY",
        `${solNum.toFixed(2)} SOL in, ${res.newCores.toLocaleString()} Cores${
          solNum >= 0.1 ? ", prize timer +30 min" : ""
        }`,
        solNum
      );
      notify(
        "success",
        `Deposited ${solNum.toFixed(2)} SOL and got ${res.newCores.toLocaleString()} Cores${
          useReferralBonus ? ", including the 2% invite bonus" : ""
        }`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Deposit failed");
    }
  };

  const handleOverclock = async () => {
    try {
      if (mode === "devnet") {
        if (!requireDevnetReady() || !wallet.publicKey) return;
        const tx = await buildSimpleUserActionTx({
          connection,
          programId: new PublicKey(customProgramId),
          user: wallet.publicKey,
          action: "overclock_reactor",
        });
        const sig = await wallet.sendTransaction(tx, connection);
        notify("success", `Reinvest sent, transaction ${shortAddr(sig)}`);
        return;
      }

      const res = executeOverclockReactor(globalState, userState, effectiveNow);
      setGlobalState(res.global);
      setUserState(res.user);
      pushEvent(
        "OVERCLOCK",
        `+${res.totalNewCores.toLocaleString()} Cores, streak ${res.user.compoundStreak}`
      );
      notify(
        "success",
        `Reinvested into ${res.totalNewCores.toLocaleString()} Cores. Streak is now ${res.user.compoundStreak} of 10`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Reinvest failed");
    }
  };

  const handleExtract = async () => {
    try {
      if (mode === "devnet") {
        if (!requireDevnetReady() || !wallet.publicKey) return;
        const tx = await buildSimpleUserActionTx({
          connection,
          programId: new PublicKey(customProgramId),
          user: wallet.publicKey,
          treasury: wallet.publicKey,
          action: "extract_plasma",
        });
        const sig = await wallet.sendTransaction(tx, connection);
        notify("success", `Withdrawal sent, transaction ${shortAddr(sig)}`);
        return;
      }

      const res = executeExtractPlasma(globalState, userState, effectiveNow);
      setGlobalState(res.global);
      setUserState(res.user);
      setSandboxBalanceLamports((b) => b + res.netPayoutLamports);

      const netSol = Number(res.netPayoutLamports) / 1e9;
      const taxSol = Number(res.containmentTaxLamports) / 1e9;
      pushEvent(
        "EXTRACT",
        `${netSol.toFixed(4)} SOL out, ${taxSol.toFixed(4)} SOL fee kept in pool`,
        netSol
      );
      notify(
        "info",
        `Withdrew ${netSol.toFixed(4)} SOL. The ${(Number(res.taxBps) / 100).toFixed(
          1
        )}% fee stayed in the pool and your streak reset`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Withdrawal failed");
    }
  };

  const handleUpgrade = async () => {
    try {
      if (mode === "devnet") {
        if (!requireDevnetReady() || !wallet.publicKey) return;
        const tx = await buildSimpleUserActionTx({
          connection,
          programId: new PublicKey(customProgramId),
          user: wallet.publicKey,
          action: "upgrade_reactor",
        });
        const sig = await wallet.sendTransaction(tx, connection);
        notify("success", `Upgrade sent, transaction ${shortAddr(sig)}`);
        return;
      }

      const res = executeUpgradeReactor(globalState, userState, effectiveNow);
      setUserState(res.user);
      pushEvent("UPGRADE", `Reached level ${res.newTier.tier + 1}, ${res.newTier.name}`);
      notify(
        "success",
        `Upgraded to ${res.newTier.name}. Output is now ${(
          Number(res.newTier.outputMultiplierBps) / 10000
        ).toFixed(2)}×`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Upgrade failed");
    }
  };

  const handleSettleJackpot = () => {
    try {
      const res = executeSettleJackpot(globalState, effectiveNow);
      setGlobalState(res.global);
      if (res.winner === userState.owner) {
        setSandboxBalanceLamports((b) => b + res.prizeLamports);
      }
      const prizeSol = Number(res.prizeLamports) / 1e9;
      const who = res.winner === userState.owner ? "You" : shortAddr(res.winner);
      pushEvent(
        "JACKPOT",
        `Round ${globalState.jackpotRound}: ${who} won ${prizeSol.toFixed(4)} SOL`,
        prizeSol
      );
      notify(
        "success",
        `Round ${globalState.jackpotRound} paid out. ${who} won ${prizeSol.toFixed(4)} SOL`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "This round hasn't ended yet");
    }
  };

  /* ---------- strategy projection ---------- */

  const strategyRuns = useMemo(
    () =>
      STRATEGIES.map((s) => ({
        ...s,
        ...simulateStrategy(calcSol, calcDays, s.id, userState.tier),
      })),
    [calcSol, calcDays, userState.tier]
  );
  const unselectedIds = strategyRuns.filter((r) => r.id !== calcPattern).map((r) => r.id);

  const leaderboard = useMemo(() => {
    const list: LeaderboardEntry[] = [...SEEDED_OPERATORS];
    if (userState.cores > 0n) {
      list.push({
        address: "You",
        cores: Number(userState.cores),
        tier: userState.tier,
        streak: userState.compoundStreak,
        depositedSol: Number(userState.totalDepositedLamports) / 1e9,
        isUser: true,
      });
    }
    return list.sort((a, b) => b.cores - a.cores).slice(0, 5);
  }, [userState]);

  const referralAddr =
    mode === "devnet" && wallet.publicKey ? wallet.publicKey.toBase58() : DEMO_WALLET_ADDRESS;

  const copyReferralLink = () => {
    navigator.clipboard?.writeText(
      `${typeof window !== "undefined" ? window.location.origin : "https://solreactor.app"}?ref=${referralAddr}`
    );
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 2500);
  };

  /* ---------- copy helpers ---------- */

  const storageCaption = !hasReactor
    ? `Holds up to ${storageHours} hours of earnings`
    : storageFull
    ? "Full. Your reactor has stopped earning until you reinvest or withdraw"
    : `Earning pauses when full. Reinvest or withdraw within ${fmtSpan(
        (1 - fillRatio) * currentTierMeta.storageCapSecs
      )}`;

  const streakCaption =
    userState.compoundStreak >= MAX_COMPOUND_STREAK
      ? "Maximum streak. Withdrawing resets it to 0"
      : streakCooldownRemaining > 0
      ? `Next level available in ${fmtSpan(streakCooldownRemaining)}`
      : hasReactor
      ? "Your next reinvest adds a level"
      : "Each reinvest, at least 4 hours apart, adds a level";

  const feeCaption =
    userState.consecutiveClaims > 0
      ? `Includes +${userState.consecutiveClaims * 10}% for withdrawing again without reinvesting`
      : userState.compoundStreak >= 5
      ? "Lowest streak rate reached"
      : userState.compoundStreak >= 3
      ? "Drops to 5% at streak 5"
      : "Drops to 10% at streak 3 and 5% at streak 5";

  const unitCls = "text-fg-3";

  return (
    <div className="flex min-h-screen flex-col">
      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-50 flex max-w-md animate-rise items-start gap-3 rounded-xl border border-line bg-surface-raised px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.4)]"
        >
          {toast.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-neg" strokeWidth={1.5} />
          ) : toast.type === "info" ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-fg-2" strokeWidth={1.5} />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-pos" strokeWidth={1.5} />
          )}
          <div className="text-body text-fg">{toast.msg}</div>
        </div>
      )}

      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b border-line bg-surface-page/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
          <Link href="/" className="flex items-center gap-2" aria-label="SolReactor home">
            <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden>
              <circle cx="10" cy="10" r="8.25" fill="none" stroke="#ededed" strokeWidth="1.5" />
              <circle cx="10" cy="10" r="3.5" fill="#5aa7ff" />
            </svg>
            <span className="text-[16px] font-medium leading-none text-fg">SolReactor</span>
          </Link>

          <div className="flex items-center gap-2">
            <Link href="/docs" className={`${btnQuiet} hidden h-9 px-3 text-body sm:inline-flex`}>
              Guide
            </Link>

            <div
              className="inline-flex rounded-lg border border-line bg-surface-deep p-0.5"
              role="tablist"
              aria-label="Mode"
            >
              {(
                [
                  ["sandbox", "Practice", "Fake SOL in your browser. Nothing is real"],
                  ["devnet", "Devnet", "Solana's test network, with free test SOL"],
                ] as const
              ).map(([id, label, title]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={mode === id}
                  title={title}
                  onClick={() => setMode(id)}
                  className={`h-8 rounded-md px-3 text-body transition-colors duration-150 ease-out ${
                    mode === id
                      ? "bg-surface-raised text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : "text-fg-3 hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === "sandbox" ? (
              <div className="hidden h-9 items-center gap-2 whitespace-nowrap rounded-lg border border-line bg-surface-card pl-3 pr-1 sm:flex">
                <span className="font-mono text-body tabular-nums text-fg">
                  {fmtSol(sandboxBalanceLamports, 2)}
                  <span className={unitCls}> SOL</span>
                </span>
                <button
                  onClick={() => {
                    setSandboxBalanceLamports((b) => b + 10n * LAMPORTS_PER_SOL_BI);
                    notify("info", "Added 10 practice SOL");
                  }}
                  className={`${btnQuiet} h-7 px-2 text-meta`}
                  title="Add 10 practice SOL"
                >
                  +10 SOL
                </button>
              </div>
            ) : (
              <>
                <button
                  onClick={() => setShowDeployModal(true)}
                  className={`${btnQuiet} hidden h-9 px-3 text-body sm:inline-flex`}
                >
                  Contract
                </button>
                <WalletMultiButtonDynamic />
              </>
            )}
          </div>
        </div>

        {mode === "sandbox" && (
          <div className="border-t border-line bg-surface-deep">
            <div className="mx-auto flex min-h-10 max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:px-8">
              <p className="text-cap text-fg-2">
                <span className="text-fg">Practice mode.</span> Fake SOL, nothing here is real.
                Skip ahead to see what time does to your reactor
                {timeOffsetSecs > 0 && (
                  <span className="font-mono text-fg-3"> · skipped {fmtSpan(timeOffsetSecs)}</span>
                )}
              </p>
              <div className="flex w-full items-center justify-between gap-2 sm:hidden">
                <span className="font-mono text-body tabular-nums text-fg">
                  {fmtSol(sandboxBalanceLamports, 2)}
                  <span className={unitCls}> SOL</span>
                </span>
                <button
                  onClick={() => {
                    setSandboxBalanceLamports((b) => b + 10n * LAMPORTS_PER_SOL_BI);
                    notify("info", "Added 10 practice SOL");
                  }}
                  className={`${btnSecondary} h-7 px-2 text-meta`}
                >
                  +10 SOL
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-meta text-fg-3">Skip ahead</span>
                {(
                  [
                    [3600, "1h", "Skip 1 hour"],
                    [14_400, "4h", "Skip 4 hours, enough for the next streak level"],
                    [43_200, "12h", "Skip 12 hours, enough to fill level 1 storage"],
                  ] as const
                ).map(([secs, label, title]) => (
                  <button
                    key={secs}
                    title={title}
                    onClick={() => setTimeOffsetSecs((t) => t + secs)}
                    className={`${btnSecondary} h-7 px-2 font-mono text-meta`}
                  >
                    +{label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    if (jackpotRemainingSecs > 0) setTimeOffsetSecs((t) => t + jackpotRemainingSecs + 5);
                  }}
                  className={`${btnSecondary} h-7 px-2 text-meta`}
                  title="Skip to the end of the prize round"
                >
                  End prize round
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 px-4 pb-16 pt-8 sm:px-8">
        {/* Intro + how it works */}
        <section className="grid animate-rise grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-4">
            <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.01em] text-fg">
              Grow a reactor with SOL
            </h1>
            <p className="mt-2 max-w-[36rem] text-[15px] leading-[22px] text-fg-2">
              Deposit SOL, earn every second, then choose to reinvest or withdraw.
              {mode === "sandbox" && " You're in Practice mode, so try anything."}
            </p>
            <Link
              href="/docs"
              className="mt-3 inline-flex items-center gap-1 text-body text-accent transition-colors duration-150 ease-out hover:text-fg"
            >
              Read the guide
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} />
            </Link>
          </div>
          <ol className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-3 lg:col-span-8">
            {[
              [
                "Deposit SOL",
                "You get Cores, your share of the pool. A deposit can't be pulled out directly. You earn SOL back over time",
              ],
              [
                "Earn every second",
                `Cores produce Plasma, which is worth SOL. Storage holds ${storageHours} hours of it, then earning pauses until you act`,
              ],
              [
                "Reinvest or withdraw",
                "Reinvest Plasma into more Cores with no fee, or withdraw it as SOL and pay a fee that stays in the pool",
              ],
            ].map(([title, body], i) => (
              <li key={title} className="bg-surface-card p-5">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-meta text-accent">{i + 1}</span>
                  <span className="text-body font-medium text-fg">{title}</span>
                </div>
                <p className="mt-2 text-cap text-fg-2">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Game-wide numbers */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Game totals">
          <Card className="p-5">
            <div className="text-cap text-fg-2">Pool size</div>
            <div className="mt-2 font-mono text-[28px] font-medium leading-none tabular-nums text-fg">
              {fmtSol(globalState.tvlLamports, 2)}
              <span className="ml-1 text-body text-fg-3">SOL</span>
            </div>
            <div className="mt-2 text-meta text-fg-3">All SOL held by the game. Payouts come from here</div>
          </Card>

          <Card className="p-5">
            <div className="text-cap text-fg-2">Fees kept in the pool</div>
            <div className="mt-2 font-mono text-[28px] font-medium leading-none tabular-nums text-fg">
              {fmtSol(globalState.totalRecycledTaxLamports, 2)}
              <span className="ml-1 text-body text-fg-3">SOL</span>
            </div>
            <div className="mt-2 text-meta text-fg-3">Withdrawal fees stay for players still in</div>
          </Card>

          <Card className="p-5">
            <div className="text-cap text-fg-2">Cores in play</div>
            <div className="mt-2 font-mono text-[28px] font-medium leading-none tabular-nums text-fg">
              {formatCompactNumber(globalState.totalCores)}
            </div>
            <div className="mt-2 text-meta text-fg-3">
              Held by {globalState.totalParticipants.toLocaleString("en-US")} players
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-cap text-fg-2">Last-deposit prize</span>
              <span className="font-mono text-meta text-fg-3">Round {globalState.jackpotRound}</span>
            </div>
            <div className="mt-2 flex items-end justify-between gap-2">
              <div className="font-mono text-[28px] font-medium leading-none tabular-nums text-fg">
                {fmtSol(jackpotPrizeLamports, 2)}
                <span className="ml-1 text-body text-fg-3">SOL</span>
              </div>
              {jackpotRemainingSecs === 0 && globalState.lastDepositor ? (
                <button onClick={handleSettleJackpot} className={`${btnPrimary} h-8 px-3 text-cap`}>
                  Pay out winner
                </button>
              ) : (
                <span className="font-mono text-body tabular-nums text-fg-2" title="Time left in this round">
                  {fmtClock(jackpotRemainingSecs)}
                </span>
              )}
            </div>
            <div className="mt-2 truncate text-meta text-fg-3">
              Leader{" "}
              <span className="font-mono text-fg-2">
                {globalState.lastDepositor === userState.owner
                  ? "You"
                  : shortAddr(globalState.lastDepositor)}
              </span>
              . Deposit 0.10 SOL or more to lead and add 30 min
            </div>
          </Card>
        </section>

        {/* Reactor + actions */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="flex flex-col lg:col-span-7">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-6 py-4">
              <h2 className="text-[18px] font-medium text-fg">Your reactor</h2>
              <span className="font-mono text-meta text-fg-3">
                Level {userState.tier + 1} of 4 · {currentTierMeta.name}
              </span>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-8 p-6 md:grid-cols-12 md:items-center">
              <div className="flex flex-col items-center md:col-span-5">
                <ReactorVisual
                  tier={userState.tier}
                  cores={userState.cores}
                  streak={userState.compoundStreak}
                  fillRatio={fillRatio}
                />
                <div className="mt-4 text-center">
                  <div className="font-mono text-[28px] font-medium leading-none tabular-nums text-fg">
                    {effectiveDailyYieldPct.toFixed(2)}%
                  </div>
                  <div className="mt-2 text-cap text-fg-2">Daily output</div>
                  <p className="mx-auto mt-1 max-w-[16rem] text-meta text-fg-3">
                    Each day your Cores produce this much of themselves again, as Plasma
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2 text-cap text-fg-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      !hasReactor ? "bg-fg-3" : storageFull ? "bg-warn" : "bg-pos"
                    }`}
                  />
                  {!hasReactor ? "Off. Deposit SOL to start" : storageFull ? "Paused, storage full" : "Running"}
                </div>
              </div>

              <dl className="divide-y divide-line md:col-span-7">
                <div className="grid grid-cols-2 gap-4 pb-5">
                  <div>
                    <dt className="text-cap text-fg-2">Cores</dt>
                    <dd className="mt-1 font-mono text-[24px] font-medium leading-8 tabular-nums text-fg">
                      {userState.cores.toLocaleString("en-US")}
                    </dd>
                    <dd className="text-meta text-fg-3">
                      Your share of the pool ·{" "}
                      {(Number(currentTierMeta.outputMultiplierBps) / 10000).toFixed(2)}× output
                    </dd>
                  </div>
                  <div>
                    <dt className="text-cap text-fg-2">Ready to collect</dt>
                    <dd className="mt-1 font-mono text-[24px] font-medium leading-8 tabular-nums text-fg">
                      {fmtSol(extractQuote.grossLamports)}
                      <span className="ml-1 text-body text-fg-3">SOL</span>
                    </dd>
                    <dd className="font-mono text-meta tabular-nums text-fg-3">
                      {formatCompactNumber(livePlasma)} Plasma, before fees
                    </dd>
                  </div>
                </div>

                <div className="space-y-2 py-5">
                  <div className="flex items-baseline justify-between">
                    <dt className="text-cap text-fg-2">Storage</dt>
                    <dd className="font-mono text-meta tabular-nums text-fg-2">
                      {(fillRatio * 100).toFixed(0)}% of {storageHours} h
                    </dd>
                  </div>
                  <Meter10 value={fillRatio * 10} tone={fillRatio >= 0.95 ? "warn" : "neutral"} />
                  <dd className="text-meta text-fg-3">{storageCaption}</dd>
                </div>

                <div className="space-y-2 py-5">
                  <div className="flex items-baseline justify-between">
                    <dt className="text-cap text-fg-2">Reinvest streak</dt>
                    <dd className="font-mono text-meta tabular-nums text-fg-2">
                      {userState.compoundStreak} of {MAX_COMPOUND_STREAK} · +
                      {(userState.compoundStreak * 2.5).toFixed(1)}% bonus Cores
                    </dd>
                  </div>
                  <Meter10 value={userState.compoundStreak} />
                  <dd className="text-meta text-fg-3">{streakCaption}</dd>
                </div>

                <div className="flex items-baseline justify-between gap-4 pt-5">
                  <div>
                    <dt className="text-cap text-fg-2">Withdrawal fee</dt>
                    <dd className="mt-1 text-meta text-fg-3">{feeCaption}</dd>
                  </div>
                  <dd className="font-mono text-[20px] font-medium tabular-nums text-fg">
                    {taxPct.toFixed(1)}%
                  </dd>
                </div>
              </dl>
            </div>

            <div className="grid grid-cols-3 gap-4 border-t border-line px-6 py-4 text-meta">
              <div>
                <div className="text-fg-3">Deposited</div>
                <div className="mt-1 font-mono tabular-nums text-fg-2">
                  {fmtSol(userState.totalDepositedLamports)} SOL
                </div>
              </div>
              <div>
                <div className="text-fg-3">Withdrawn</div>
                <div className="mt-1 font-mono tabular-nums text-fg-2">
                  {fmtSol(userState.totalClaimedLamports)} SOL
                </div>
              </div>
              <div>
                <div className="text-fg-3">Reinvests</div>
                <div className="mt-1 font-mono tabular-nums text-fg-2">{userState.totalCompounds}</div>
              </div>
            </div>
          </Card>

          <Card className="flex flex-col lg:col-span-5">
            <div className="p-6">
              <div className="flex items-baseline justify-between">
                <h2 className="text-[18px] font-medium text-fg">Deposit</h2>
                <span className="font-mono text-meta tabular-nums text-fg-3">
                  Balance {fmtSol(activeWalletBalance, 2)} SOL
                </span>
              </div>

              <label className="mt-4 block rounded-xl border border-line bg-surface-deep p-4 transition-colors duration-150 focus-within:border-accent/60">
                <span className="sr-only">Amount in SOL</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.1"
                    value={depositSolInput}
                    onChange={(e) => setDepositSolInput(e.target.value)}
                    className="w-full bg-transparent font-mono text-[28px] font-medium leading-9 tabular-nums text-fg focus:outline-none"
                    placeholder="1.0"
                  />
                  <span className="font-mono text-body text-fg-3">SOL</span>
                </div>
                <div className="mt-3 grid grid-cols-5 gap-1">
                  {["0.25", "1.0", "2.5", "5.0", "10.0"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDepositSolInput(preset)}
                      className={`h-8 rounded-md font-mono text-meta tabular-nums transition-colors duration-150 ease-out ${
                        depositSolInput === preset
                          ? "bg-surface-raised text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                          : "text-fg-3 hover:bg-surface-raised hover:text-fg"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </label>

              <label className="mt-4 flex cursor-pointer select-none items-start gap-3">
                <input
                  type="checkbox"
                  checked={useReferralBonus}
                  onChange={(e) => setUseReferralBonus(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-line bg-surface-deep accent-accent"
                />
                <span>
                  <span className="block text-body text-fg">Use invite bonus</span>
                  <span className="block text-meta text-fg-3">
                    2% extra Cores on this deposit, from the friend who invited you
                  </span>
                </span>
              </label>

              <div className="mt-4 space-y-2 border-t border-line pt-4 text-cap">
                <QuoteRow
                  label="You get about"
                  value={`${deployQuote.newCores.toLocaleString("en-US")} Cores`}
                />
                <QuoteRow
                  label="Goes to the prize pool (2%)"
                  value={`${fmtSol(deployQuote.jackpotFeeLamports)} SOL`}
                />
                <QuoteRow
                  label="Platform fee (3%)"
                  value={`${fmtSol(deployQuote.protocolFeeLamports)} SOL`}
                />
                {deployQuote.extendsJackpot && (
                  <QuoteRow label="Prize" value="You take the lead, +30 min" />
                )}
              </div>

              <button onClick={handleDeploy} className={`${btnPrimary} mt-6 h-12 w-full text-[15px]`}>
                Deposit {parsedDepositLamports > 0n ? `${depositSolInput} SOL` : "SOL"}
              </button>
            </div>

            <div className="mt-auto border-t border-line p-6">
              <div className="flex items-baseline justify-between">
                <h3 className="text-body font-medium text-fg">Your earnings</h3>
                <span className="font-mono text-meta tabular-nums text-fg-3">
                  {fmtSol(extractQuote.grossLamports)} SOL ready
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  onClick={handleOverclock}
                  disabled={livePlasma < PLASMA_PER_CORE}
                  className={`${btnSecondary} h-auto flex-col items-start gap-1 px-4 py-3 text-left`}
                >
                  <span className="flex items-center gap-2 text-body">
                    <RefreshCw className="h-4 w-4 text-fg-2" strokeWidth={1.5} />
                    Reinvest
                  </span>
                  <span className="font-mono text-meta tabular-nums text-fg-3">
                    +{reinvestCores.toLocaleString("en-US")} Cores, no fee
                  </span>
                </button>
                <button
                  onClick={handleExtract}
                  disabled={extractQuote.netPayoutLamports <= 0n}
                  className={`${btnSecondary} h-auto flex-col items-start gap-1 px-4 py-3 text-left`}
                >
                  <span className="flex items-center gap-2 text-body">
                    <ArrowUpRight className="h-4 w-4 text-fg-2" strokeWidth={1.5} />
                    Withdraw
                  </span>
                  <span className="font-mono text-meta tabular-nums text-fg-3">
                    {fmtSol(extractQuote.netPayoutLamports)} SOL after fee
                  </span>
                </button>
              </div>

              <p className="mt-3 text-meta text-fg-3">
                Withdrawing costs a {taxPct.toFixed(1)}% fee (
                <span className="font-mono tabular-nums">
                  {fmtSol(extractQuote.containmentTaxLamports)} SOL
                </span>
                ) that stays in the pool, and resets your streak to 0
              </p>
            </div>
          </Card>
        </section>

        {/* Reactor levels */}
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-6">
            <div>
              <h2 className="text-[18px] font-medium text-fg">Reactor levels</h2>
              <p className="mt-1 max-w-[40rem] text-cap text-fg-2">
                Higher levels earn more, store earnings for longer and pay lower withdrawal fees.
                Upgrading spends Plasma, and each level needs a minimum number of Cores
              </p>
            </div>
            {nextTierMeta ? (
              <div className="flex flex-col items-end gap-1">
                <button
                  onClick={handleUpgrade}
                  disabled={
                    userState.cores < nextTierMeta.minCores ||
                    livePlasma < nextTierMeta.upgradePlasmaCost
                  }
                  className={`${btnSecondary} h-9 px-4 text-body`}
                >
                  Upgrade to level {nextTierMeta.tier + 1}
                </button>
                <span className="font-mono text-meta tabular-nums text-fg-3">
                  You have {userState.cores.toLocaleString("en-US")} of{" "}
                  {nextTierMeta.minCores.toLocaleString("en-US")} Cores ·{" "}
                  {formatCompactNumber(livePlasma)} of{" "}
                  {formatCompactNumber(nextTierMeta.upgradePlasmaCost)} Plasma
                </span>
              </div>
            ) : (
              <span className="text-cap text-fg-2">Top level reached</span>
            )}
          </div>

          <div className="overflow-x-auto px-2 pb-2">
            <table className="w-full min-w-[640px] text-cap">
              <thead>
                <tr className="text-left text-meta text-fg-3">
                  <th className="h-9 px-4 font-normal">Level</th>
                  <th className="px-4 text-right font-normal">Output</th>
                  <th className="px-4 text-right font-normal">Storage</th>
                  <th className="px-4 text-right font-normal">Fee discount</th>
                  <th className="px-4 text-right font-normal">To unlock</th>
                </tr>
              </thead>
              <tbody>
                {REACTOR_TIERS.map((t) => {
                  const isCurrent = userState.tier === t.tier;
                  const isUnlocked = userState.tier >= t.tier;
                  return (
                    <tr
                      key={t.tier}
                      className={`border-t border-line ${
                        isCurrent ? "bg-surface-raised/60" : ""
                      }`}
                    >
                      <td className="h-12 px-4">
                        <div className="flex items-center gap-3">
                          <span className="flex w-4 justify-center">
                            {isUnlocked ? (
                              <Check
                                className={`h-4 w-4 ${isCurrent ? "text-accent" : "text-fg-3"}`}
                                strokeWidth={1.5}
                              />
                            ) : (
                              <Lock className="h-4 w-4 text-fg-3" strokeWidth={1.5} />
                            )}
                          </span>
                          <span className="font-mono text-fg-3">{t.tier + 1}</span>
                          <span className={isUnlocked ? "text-fg" : "text-fg-2"}>{t.name}</span>
                          {isCurrent && <span className="text-meta text-fg-3">Current</span>}
                        </div>
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums text-fg">
                        {(Number(t.outputMultiplierBps) / 10000).toFixed(2)}×
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums text-fg">
                        {t.storageCapSecs / 3600} h
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums text-fg">
                        {Number(t.taxDiscountBps) === 0 ? "None" : `−${Number(t.taxDiscountBps) / 100}%`}
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums text-fg-2">
                        {t.minCores === 0n
                          ? "Where everyone starts"
                          : `${t.minCores.toLocaleString("en-US")} Cores + ${formatCompactNumber(
                              t.upgradePlasmaCost
                            )} Plasma`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Strategy | Invite + players | Activity */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="p-6 lg:col-span-5">
            <h2 className="text-[18px] font-medium text-fg">Reinvest or withdraw: what pays more</h2>
            <p className="mt-1 text-cap text-fg-2">
              SOL you&apos;d withdraw over time with each habit, using the game&apos;s own rules
            </p>

            <div className="mt-6 grid grid-cols-2 gap-6 text-cap">
              <label className="block">
                <span className="flex items-baseline justify-between">
                  <span className="text-fg-2">Starting deposit</span>
                  <span className="font-mono tabular-nums text-fg">{calcSol} SOL</span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={50}
                  value={calcSol}
                  onChange={(e) => setCalcSol(Number(e.target.value))}
                  className="mt-2 w-full"
                />
              </label>
              <label className="block">
                <span className="flex items-baseline justify-between">
                  <span className="text-fg-2">Days</span>
                  <span className="font-mono tabular-nums text-fg">{calcDays}</span>
                </span>
                <input
                  type="range"
                  min={7}
                  max={30}
                  value={calcDays}
                  onChange={(e) => setCalcDays(Number(e.target.value))}
                  className="mt-2 w-full"
                />
              </label>
            </div>

            <div className="mt-6">
              <StrategyChart
                series={strategyRuns.map((r) => ({ id: r.id, values: r.values }))}
                selectedId={calcPattern}
                days={calcDays}
              />
            </div>

            <div className="mt-4 flex items-baseline gap-3 px-3 text-meta text-fg-3">
              <span className="w-4 shrink-0" />
              <span className="flex-1">Habit</span>
              <span className="w-20 text-right">Withdrawn</span>
              <span className="w-20 text-right">Still working</span>
            </div>
            <div className="mt-1 space-y-1" role="radiogroup" aria-label="Strategy">
              {strategyRuns.map((r) => {
                const sel = r.id === calcPattern;
                const swatch = sel
                  ? STRATEGY_SWATCH.selected
                  : STRATEGY_SWATCH.neutrals[unselectedIds.indexOf(r.id)];
                return (
                  <button
                    key={r.id}
                    role="radio"
                    aria-checked={sel}
                    onClick={() => setCalcPattern(r.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-150 ease-out ${
                      sel ? "bg-surface-raised" : "hover:bg-surface-raised/60"
                    }`}
                  >
                    <span className="h-0.5 w-4 shrink-0 rounded-full" style={{ background: swatch }} />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-body ${sel ? "text-fg" : "text-fg-2"}`}>
                        {r.label}
                      </span>
                      <span className="block text-meta text-fg-3">{r.hint}</span>
                    </span>
                    <span className="w-20 text-right font-mono text-body tabular-nums text-fg">
                      {r.claimedSol.toFixed(2)}
                    </span>
                    <span className="w-20 text-right font-mono text-body tabular-nums text-fg-2">
                      {r.backingSol.toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="mt-4 border-t border-line pt-4 text-meta text-fg-3">
              Amounts in SOL by day {calcDays}. &ldquo;Still working&rdquo; is the rough value of the
              Cores you keep, which go on earning. This assumes the pool stays the same size. Real
              payouts rise and fall with it
            </p>
          </Card>

          <Card className="flex flex-col p-6 lg:col-span-4">
            <h2 className="text-[18px] font-medium text-fg">Invite friends</h2>
            <p className="mt-1 text-cap text-fg-2">
              When someone deposits through your link, you get Plasma worth 10% of their deposit and
              they get 2% extra Cores
            </p>
            <div className="mt-4 flex items-center gap-2">
              <div className="h-9 min-w-0 flex-1 truncate rounded-lg border border-line bg-surface-deep px-3 font-mono text-meta leading-9 text-fg-2">
                ?ref={shortAddr(referralAddr)}
              </div>
              <button onClick={copyReferralLink} className={`${btnSecondary} h-9 px-3 text-body`}>
                {copiedRef ? (
                  <>
                    <Check className="h-4 w-4" strokeWidth={1.5} /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" strokeWidth={1.5} /> Copy
                  </>
                )}
              </button>
            </div>

            <h3 className="mb-2 mt-8 text-cap text-fg-2">Top players</h3>
            <ol className="space-y-0.5">
              {leaderboard.map((op, i) => (
                <li
                  key={op.address}
                  className={`flex h-9 items-center gap-3 rounded-lg px-3 text-cap ${
                    op.isUser ? "bg-surface-raised" : ""
                  }`}
                >
                  <span className="w-4 font-mono text-meta text-fg-3">{i + 1}</span>
                  <span className={`flex-1 font-mono ${op.isUser ? "text-fg" : "text-fg-2"}`}>
                    {op.address}
                  </span>
                  <span className="font-mono text-meta text-fg-3">Lv {op.tier + 1}</span>
                  <span className="w-16 text-right font-mono tabular-nums text-fg">
                    {op.cores.toLocaleString("en-US")}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-2 px-3 text-meta text-fg-3">Ranked by Cores</p>
          </Card>

          <Card className="flex flex-col p-6 lg:col-span-3">
            <h2 className="text-[18px] font-medium text-fg">Recent activity</h2>
            <ul className="mt-4 max-h-80 flex-1 divide-y divide-line overflow-y-auto">
              {events.map((ev) => (
                <li key={ev.id} className="py-3 first:pt-0">
                  <div className="flex items-baseline justify-between gap-2 text-cap">
                    <span className="text-fg">{EVENT_LABEL[ev.action]}</span>
                    <span className="font-mono text-meta text-fg-3">
                      {fmtAgo(effectiveNow - ev.ts)}
                    </span>
                  </div>
                  <div className="mt-1 text-meta text-fg-2">{ev.detail}</div>
                  <div className="mt-0.5 font-mono text-meta text-fg-3">{ev.actor}</div>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      </main>

      {/* Devnet contract dialog */}
      {showDeployModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="devnet-title"
        >
          <div className="w-full max-w-lg animate-rise rounded-2xl border border-line bg-surface-card p-6">
            <div className="flex items-start justify-between gap-4">
              <h2 id="devnet-title" className="text-[18px] font-medium text-fg">
                Connect your Devnet contract
              </h2>
              <button
                onClick={() => setShowDeployModal(false)}
                className={`${btnQuiet} h-8 w-8`}
                aria-label="Close"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <p className="mt-2 text-cap text-fg-2">
              Devnet is Solana&apos;s free test network. To play there, the game contract has to be
              deployed first. You can do it in the browser with Solana Playground, no installs
              needed
            </p>
            <ol className="mt-4 list-inside list-decimal space-y-2 rounded-xl border border-line bg-surface-deep p-4 text-cap text-fg-2">
              <li>
                Open <span className="font-mono text-fg">beta.solpg.io</span> and create an Anchor
                (Rust) project
              </li>
              <li>
                Paste <span className="font-mono text-fg">programs/sol_reactor/src/lib.rs</span>{" "}
                into <span className="font-mono text-fg">src/lib.rs</span>
              </li>
              <li>
                Build and deploy to Devnet, then run{" "}
                <span className="font-mono text-fg">initialize</span> and{" "}
                <span className="font-mono text-fg">igniteReactor</span>
              </li>
              <li>Paste the program ID it gives you below</li>
            </ol>
            <label className="mt-4 block">
              <span className="text-meta text-fg-3">Program ID</span>
              <input
                type="text"
                value={customProgramId}
                onChange={(e) => setCustomProgramId(e.target.value.trim())}
                className="mt-1 h-10 w-full rounded-lg border border-line bg-surface-deep px-3 font-mono text-meta text-fg focus:border-accent/60 focus:outline-none"
              />
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => {
                  setMode("sandbox");
                  setShowDeployModal(false);
                }}
                className={`${btnSecondary} h-9 px-4 text-body`}
              >
                Use Practice instead
              </button>
              <button onClick={() => setShowDeployModal(false)} className={`${btnPrimary} h-9 px-4 text-body`}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="border-t border-line">
        <div className="mx-auto max-w-[1440px] px-4 py-6 text-meta text-fg-3 sm:px-8">
          <p className="max-w-[56rem]">
            SolReactor is an experimental game that uses SOL only, with no token of its own. Deposits
            go into a shared pool and can&apos;t be taken back out directly. Payouts depend on how much
            is in the pool and shrink if new deposits slow down. Only use SOL you can afford to lose
          </p>
        </div>
      </footer>
    </div>
  );
}
