/**
 * Exact BigInt mirror of programs/sol_reactor/src/lib.rs
 * Used both for deterministic protocol verification tests and the interactive Sandbox mode,
 * as well as live transaction quotes before signing on Solana.
 */

export const LAMPORTS_PER_SOL_BI = 1_000_000_000n;
export const PLASMA_PER_CORE = 1_080_000n; // 12.5 days => 8.00% base daily ROI
export const INITIAL_MARKET_PLASMA = 108_000_000_000n;
export const PSN = 10_000n;
export const PSNH = 5_000n;

export const PROTOCOL_FEE_BPS = 300n; // 3.0%
export const JACKPOT_FEE_BPS = 200n; // 2.0%
export const REFERRER_BONUS_BPS = 1_000n; // 10.0%
export const REFEREE_BONUS_BPS = 200n; // +2.0%

export const MIN_DEPOSIT_LAMPORTS = 10_000_000n; // 0.01 SOL
export const JACKPOT_QUALIFYING_LAMPORTS = 100_000_000n; // 0.10 SOL
export const JACKPOT_MAX_DURATION_SECS = 21_600; // 6 hours
export const JACKPOT_EXTENSION_SECS = 1_800; // +30 mins
export const JACKPOT_WINNER_SHARE_BPS = 7_000n; // 70%

export const MAX_COMPOUND_STREAK = 10;
export const STREAK_BONUS_PER_STACK_BPS = 250n; // +2.5% per stack (max +25%)
export const STREAK_COOLDOWN_SECS = 14_400; // 4 hours

export interface TierMeta {
  tier: number;
  name: string;
  codename: string;
  minCores: bigint;
  upgradePlasmaCost: bigint;
  outputMultiplierBps: bigint;
  storageCapSecs: number;
  taxDiscountBps: bigint;
  accent: string;
}

export const REACTOR_TIERS: TierMeta[] = [
  {
    tier: 0,
    name: "Mk.I Spark Core",
    codename: "SPARK",
    minCores: 0n,
    upgradePlasmaCost: 0n,
    outputMultiplierBps: 10_000n,
    storageCapSecs: 43_200, // 12h
    taxDiscountBps: 0n,
    accent: "from-cyan-400 to-teal-500",
  },
  {
    tier: 1,
    name: "Mk.II Pulse Array",
    codename: "PULSE",
    minCores: 500n,
    upgradePlasmaCost: 54_000_000n,
    outputMultiplierBps: 10_600n,
    storageCapSecs: 86_400, // 24h
    taxDiscountBps: 0n,
    accent: "from-emerald-400 to-cyan-500",
  },
  {
    tier: 2,
    name: "Mk.III Tokamak Chamber",
    codename: "TOKAMAK",
    minCores: 2_500n,
    upgradePlasmaCost: 270_000_000n,
    outputMultiplierBps: 11_400n,
    storageCapSecs: 129_600, // 36h
    taxDiscountBps: 300n,
    accent: "from-amber-400 to-orange-500",
  },
  {
    tier: 3,
    name: "Mk.IV Dyson Sphere",
    codename: "DYSON",
    minCores: 10_000n,
    upgradePlasmaCost: 1_080_000_000n,
    outputMultiplierBps: 12_500n,
    storageCapSecs: 172_800, // 48h
    taxDiscountBps: 600n,
    accent: "from-fuchsia-400 to-amber-400",
  },
];

export interface GlobalState {
  marketPlasma: bigint;
  tvlLamports: bigint;
  jackpotLamports: bigint;
  totalCores: bigint;
  totalParticipants: number;
  totalVolumeLamports: bigint;
  totalRecycledTaxLamports: bigint;
  lastDepositor: string;
  jackpotEndsAt: number;
  jackpotRound: number;
  started: boolean;
}

export interface UserReactorState {
  owner: string;
  referrer: string | null;
  cores: bigint;
  claimedPlasma: bigint;
  lastHarvestTs: number;
  lastCompoundTs: number;
  compoundStreak: number;
  consecutiveClaims: number;
  tier: number;
  totalDepositedLamports: bigint;
  totalClaimedLamports: bigint;
  totalCompounds: number;
  referralPlasmaEarned: bigint;
  referralCount: number;
}

export interface ActivityEvent {
  id: string;
  ts: number;
  actor: string;
  action: "DEPLOY" | "OVERCLOCK" | "EXTRACT" | "UPGRADE" | "JACKPOT";
  detail: string;
  solAmount?: number;
}

export function bpsMul(amount: bigint, bps: bigint): bigint {
  return (amount * bps) / 10_000n;
}

/**
 * Exact hyperbolic bonding-curve formula from Banana Miner / Baked Beans:
 * (PSN * bs) / (PSNH + ((PSN * rs + PSNH * rt) / rt))
 */
export function calculateTrade(rt: bigint, rs: bigint, bs: bigint): bigint {
  if (rt <= 0n || bs <= 0n) return 0n;
  const inner = (PSN * rs + PSNH * rt) / rt;
  return (PSN * bs) / (PSNH + inner);
}

export function calculatePlasmaBuy(
  lamports: bigint,
  tvlLamports: bigint,
  marketPlasma: bigint
): bigint {
  return calculateTrade(lamports, tvlLamports, marketPlasma);
}

export function calculatePlasmaSell(
  plasma: bigint,
  tvlLamports: bigint,
  marketPlasma: bigint
): bigint {
  return calculateTrade(plasma, marketPlasma, tvlLamports);
}

export function getUserPlasma(user: UserReactorState, nowSecs: number): bigint {
  const tierMeta = REACTOR_TIERS[Math.min(Math.max(user.tier, 0), 3)];
  const rawElapsed = Math.max(0, Math.floor(nowSecs - user.lastHarvestTs));
  const cappedElapsed = BigInt(Math.min(rawElapsed, tierMeta.storageCapSecs));
  const generated =
    (cappedElapsed * user.cores * tierMeta.outputMultiplierBps) / 10_000n;
  return user.claimedPlasma + generated;
}

export function getStorageFillRatio(user: UserReactorState, nowSecs: number): number {
  if (user.cores === 0n) return 0;
  const tierMeta = REACTOR_TIERS[Math.min(Math.max(user.tier, 0), 3)];
  const rawElapsed = Math.max(0, nowSecs - user.lastHarvestTs);
  return Math.min(1, rawElapsed / tierMeta.storageCapSecs);
}

export function computeContainmentTaxBps(
  streak: number,
  consecutiveClaims: number,
  tier: number
): bigint {
  const base = streak >= 5 ? 500n : streak >= 3 ? 1_000n : 1_500n;
  const penalty = BigInt(consecutiveClaims) * 1_000n;
  const discount = REACTOR_TIERS[Math.min(Math.max(tier, 0), 3)].taxDiscountBps;
  const raw = base + penalty > discount ? base + penalty - discount : 0n;
  if (raw < 300n) return 300n;
  if (raw > 5_000n) return 5_000n;
  return raw;
}

/**
 * Estimates effective daily ROI % for a user given current curve + tier + streak multiplier.
 */
export function estimateEffectiveDailyYieldPct(
  user: UserReactorState
): number {
  const baseDailyPct = 8.0; // 86,400 / 1,080,000 = 8.00%
  const tierMult =
    Number(REACTOR_TIERS[Math.min(Math.max(user.tier, 0), 3)].outputMultiplierBps) /
    10_000;
  const streakMult = 1 + user.compoundStreak * 0.025;
  return Number((baseDailyPct * tierMult * streakMult).toFixed(2));
}

export function quoteDeployCores(
  lamports: bigint,
  global: GlobalState,
  user: UserReactorState,
  hasReferrer: boolean,
  nowSecs: number
) {
  let plasmaBought = calculatePlasmaBuy(
    lamports,
    global.tvlLamports,
    global.marketPlasma
  );
  const feePlasma = bpsMul(plasmaBought, PROTOCOL_FEE_BPS + JACKPOT_FEE_BPS);
  plasmaBought -= feePlasma;
  if (hasReferrer || user.referrer) {
    plasmaBought += bpsMul(plasmaBought, REFEREE_BONUS_BPS);
  }
  const accrued = getUserPlasma(user, nowSecs);
  const totalPlasma = plasmaBought + accrued;
  const newCores = totalPlasma / PLASMA_PER_CORE;
  const extendsJackpot = lamports >= JACKPOT_QUALIFYING_LAMPORTS;
  return {
    plasmaBought,
    newCores,
    extendsJackpot,
    protocolFeeLamports: bpsMul(lamports, PROTOCOL_FEE_BPS),
    jackpotFeeLamports: bpsMul(lamports, JACKPOT_FEE_BPS),
  };
}

export function quoteExtractPlasma(
  global: GlobalState,
  user: UserReactorState,
  nowSecs: number
) {
  const plasma = getUserPlasma(user, nowSecs);
  const grossLamports = calculatePlasmaSell(
    plasma,
    global.tvlLamports,
    global.marketPlasma
  );
  const taxBps = computeContainmentTaxBps(
    user.compoundStreak,
    user.consecutiveClaims,
    user.tier
  );
  const containmentTaxLamports = bpsMul(grossLamports, taxBps);
  const afterTaxLamports = grossLamports - containmentTaxLamports;
  const protocolFeeLamports = bpsMul(afterTaxLamports, PROTOCOL_FEE_BPS);
  const netPayoutLamports = afterTaxLamports - protocolFeeLamports;
  return {
    plasma,
    grossLamports,
    taxBps,
    containmentTaxLamports,
    protocolFeeLamports,
    netPayoutLamports,
  };
}

// ============================================================================
// Deterministic State Transitions (matching Anchor instructions 1:1)
// ============================================================================

export function createInitialProtocolState(nowSecs: number): GlobalState {
  return {
    marketPlasma: INITIAL_MARKET_PLASMA,
    tvlLamports: 145_000_000_000n, // 145 SOL active TVL in demo sandbox
    jackpotLamports: 4_850_000_000n, // 4.85 SOL jackpot pool
    totalCores: 142_600n,
    totalParticipants: 318,
    totalVolumeLamports: 284_500_000_000n,
    totalRecycledTaxLamports: 11_420_000_000n,
    lastDepositor: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    jackpotEndsAt: nowSecs + 7_420,
    jackpotRound: 14,
    started: true,
  };
}

export function createBlankUserState(owner: string, nowSecs: number): UserReactorState {
  return {
    owner,
    referrer: null,
    cores: 0n,
    claimedPlasma: 0n,
    lastHarvestTs: nowSecs,
    lastCompoundTs: 0,
    compoundStreak: 0,
    consecutiveClaims: 0,
    tier: 0,
    totalDepositedLamports: 0n,
    totalClaimedLamports: 0n,
    totalCompounds: 0,
    referralPlasmaEarned: 0n,
    referralCount: 0,
  };
}

export function executeDeployCores(
  global: GlobalState,
  user: UserReactorState,
  lamports: bigint,
  referrerState: UserReactorState | null,
  nowSecs: number
): { global: GlobalState; user: UserReactorState; referrer: UserReactorState | null; newCores: bigint } {
  if (!global.started) throw new Error("Reactor market has not been ignited yet.");
  if (lamports < MIN_DEPOSIT_LAMPORTS) throw new Error("Deposit must be at least 0.01 SOL.");

  let plasmaBought = calculatePlasmaBuy(
    lamports,
    global.tvlLamports,
    global.marketPlasma
  );

  const protocolFee = bpsMul(lamports, PROTOCOL_FEE_BPS);
  const jackpotFee = bpsMul(lamports, JACKPOT_FEE_BPS);
  const netTvlAdd = lamports - protocolFee - jackpotFee;

  plasmaBought -= bpsMul(plasmaBought, PROTOCOL_FEE_BPS + JACKPOT_FEE_BPS);

  const nextGlobal: GlobalState = {
    ...global,
    tvlLamports: global.tvlLamports + netTvlAdd,
    jackpotLamports: global.jackpotLamports + jackpotFee,
    totalVolumeLamports: global.totalVolumeLamports + lamports,
    totalParticipants:
      user.totalDepositedLamports === 0n && user.cores === 0n
        ? global.totalParticipants + 1
        : global.totalParticipants,
  };

  const nextUser: UserReactorState = { ...user };
  let nextRef = referrerState ? { ...referrerState } : null;

  if (nextRef && nextRef.owner !== nextUser.owner) {
    if (!nextUser.referrer) {
      nextUser.referrer = nextRef.owner;
    }
    if (nextUser.referrer === nextRef.owner) {
      const refBonus = bpsMul(plasmaBought, REFERRER_BONUS_BPS);
      const welcomeBonus = bpsMul(plasmaBought, REFEREE_BONUS_BPS);
      nextRef.claimedPlasma += refBonus;
      nextRef.referralPlasmaEarned += refBonus;
      nextRef.referralCount += 1;
      plasmaBought += welcomeBonus;
    }
  }

  if (lamports >= JACKPOT_QUALIFYING_LAMPORTS) {
    if (nextGlobal.jackpotEndsAt === 0 || nowSecs < nextGlobal.jackpotEndsAt) {
      const baseEnd = Math.max(nextGlobal.jackpotEndsAt, nowSecs);
      nextGlobal.jackpotEndsAt = Math.min(
        baseEnd + JACKPOT_EXTENSION_SECS,
        nowSecs + JACKPOT_MAX_DURATION_SECS
      );
      nextGlobal.lastDepositor = nextUser.owner;
    }
  }

  const accrued = getUserPlasma(nextUser, nowSecs);
  const totalPlasma = plasmaBought + accrued;
  const newCores = totalPlasma / PLASMA_PER_CORE;
  if (newCores <= 0n) throw new Error("Insufficient Plasma to deploy a Fusion Core.");

  nextUser.cores += newCores;
  nextUser.claimedPlasma = 0n;
  nextUser.lastHarvestTs = nowSecs;
  nextUser.totalDepositedLamports += lamports;

  nextGlobal.totalCores += newCores;
  nextGlobal.marketPlasma += totalPlasma / 5n;

  return { global: nextGlobal, user: nextUser, referrer: nextRef, newCores };
}

export function executeOverclockReactor(
  global: GlobalState,
  user: UserReactorState,
  nowSecs: number
): { global: GlobalState; user: UserReactorState; totalNewCores: bigint; bonusCores: bigint } {
  if (!global.started) throw new Error("Reactor market has not been ignited yet.");
  const plasmaUsed = getUserPlasma(user, nowSecs);
  if (plasmaUsed < PLASMA_PER_CORE) {
    throw new Error("Need at least 1.08M Plasma (1 Core equivalent) to Overclock.");
  }

  const nextUser: UserReactorState = { ...user };
  if (nowSecs - nextUser.lastCompoundTs >= STREAK_COOLDOWN_SECS) {
    if (nextUser.compoundStreak < MAX_COMPOUND_STREAK) {
      nextUser.compoundStreak += 1;
    }
    nextUser.lastCompoundTs = nowSecs;
  }
  nextUser.consecutiveClaims = 0;

  const baseCores = plasmaUsed / PLASMA_PER_CORE;
  const streakBonusBps = BigInt(nextUser.compoundStreak) * STREAK_BONUS_PER_STACK_BPS;
  const bonusCores = bpsMul(baseCores, streakBonusBps);
  const totalNewCores = baseCores + bonusCores;

  nextUser.cores += totalNewCores;
  nextUser.claimedPlasma = 0n;
  nextUser.lastHarvestTs = nowSecs;
  nextUser.totalCompounds += 1;

  const nextGlobal: GlobalState = {
    ...global,
    totalCores: global.totalCores + totalNewCores,
    marketPlasma: global.marketPlasma + plasmaUsed / 5n,
  };

  return { global: nextGlobal, user: nextUser, totalNewCores, bonusCores };
}

export function executeExtractPlasma(
  global: GlobalState,
  user: UserReactorState,
  nowSecs: number
): {
  global: GlobalState;
  user: UserReactorState;
  netPayoutLamports: bigint;
  containmentTaxLamports: bigint;
  taxBps: bigint;
} {
  if (!global.started) throw new Error("Reactor market has not been ignited yet.");
  const quote = quoteExtractPlasma(global, user, nowSecs);
  if (quote.plasma <= 0n || quote.grossLamports <= 0n) {
    throw new Error("No accrued Plasma available to extract.");
  }

  const afterTaxLamports = quote.grossLamports - quote.containmentTaxLamports;
  if (global.tvlLamports < afterTaxLamports) {
    throw new Error("Insufficient Vault TVL liquidity.");
  }

  const nextUser: UserReactorState = {
    ...user,
    claimedPlasma: 0n,
    lastHarvestTs: nowSecs,
    compoundStreak: 0,
    consecutiveClaims: Math.min(255, user.consecutiveClaims + 1),
    totalClaimedLamports: user.totalClaimedLamports + quote.netPayoutLamports,
  };

  const nextGlobal: GlobalState = {
    ...global,
    tvlLamports: global.tvlLamports - afterTaxLamports,
    totalRecycledTaxLamports:
      global.totalRecycledTaxLamports + quote.containmentTaxLamports,
    marketPlasma: global.marketPlasma + (quote.plasma * 4n) / 5n,
  };

  return {
    global: nextGlobal,
    user: nextUser,
    netPayoutLamports: quote.netPayoutLamports,
    containmentTaxLamports: quote.containmentTaxLamports,
    taxBps: quote.taxBps,
  };
}

export function executeUpgradeReactor(
  global: GlobalState,
  user: UserReactorState,
  nowSecs: number
): { user: UserReactorState; newTier: TierMeta } {
  if (!global.started) throw new Error("Reactor market has not been ignited yet.");
  if (user.tier >= 3) throw new Error("Already at maximum Tier (Mk.IV Dyson Sphere).");

  const nextTierMeta = REACTOR_TIERS[user.tier + 1];
  if (user.cores < nextTierMeta.minCores) {
    throw new Error(
      `Requires ${nextTierMeta.minCores.toLocaleString()} active Cores to unlock ${nextTierMeta.name}.`
    );
  }

  const available = getUserPlasma(user, nowSecs);
  if (available < nextTierMeta.upgradePlasmaCost) {
    throw new Error(
      `Requires ${(Number(nextTierMeta.upgradePlasmaCost) / 1_000_000).toFixed(1)}M accrued Plasma to upgrade.`
    );
  }

  const nextUser: UserReactorState = {
    ...user,
    claimedPlasma: available - nextTierMeta.upgradePlasmaCost,
    lastHarvestTs: nowSecs,
    tier: user.tier + 1,
  };

  return { user: nextUser, newTier: nextTierMeta };
}

export function executeSettleJackpot(
  global: GlobalState,
  nowSecs: number
): { global: GlobalState; winner: string; prizeLamports: bigint } {
  if (!global.started) throw new Error("Reactor market has not been ignited yet.");
  if (global.jackpotEndsAt === 0 || nowSecs < global.jackpotEndsAt) {
    throw new Error("Critical Mass Jackpot timer has not expired yet.");
  }
  if (!global.lastDepositor) {
    throw new Error("No qualifying depositor in current round.");
  }

  const prizeLamports = bpsMul(global.jackpotLamports, JACKPOT_WINNER_SHARE_BPS);
  const winner = global.lastDepositor;

  const nextGlobal: GlobalState = {
    ...global,
    jackpotLamports: global.jackpotLamports - prizeLamports,
    lastDepositor: "",
    jackpotEndsAt: nowSecs + JACKPOT_MAX_DURATION_SECS,
    jackpotRound: global.jackpotRound + 1,
  };

  return { global: nextGlobal, winner, prizeLamports };
}

export function formatSol(lamports: bigint, decimals = 4): string {
  const num = Number(lamports) / 1_000_000_000;
  return num.toLocaleString(undefined, {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
}

export function formatCompactNumber(val: bigint | number): string {
  const n = typeof val === "bigint" ? Number(val) : val;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}
