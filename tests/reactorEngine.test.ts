import { describe, expect, it } from "vitest";
import {
  INITIAL_MARKET_PLASMA,
  LAMPORTS_PER_SOL_BI,
  PLASMA_PER_CORE,
  STREAK_COOLDOWN_SECS,
  calculatePlasmaBuy,
  computeContainmentTaxBps,
  createBlankUserState,
  createInitialProtocolState,
  executeDeployCores,
  executeExtractPlasma,
  executeOverclockReactor,
  executeSettleJackpot,
  executeUpgradeReactor,
  getUserPlasma,
} from "../src/lib/reactorEngine";

describe("SolReactor Protocol Math & Anti-Drain Game Theory", () => {
  const T0 = 1_700_000_000;

  it("matches dynamic hyperbolic bonding-curve anti-whale pricing as TVL scales", () => {
    const oneSol = LAMPORTS_PER_SOL_BI;
    const lowTvlPlasma = calculatePlasmaBuy(
      oneSol,
      10n * LAMPORTS_PER_SOL_BI,
      INITIAL_MARKET_PLASMA
    );
    const highTvlPlasma = calculatePlasmaBuy(
      oneSol,
      200n * LAMPORTS_PER_SOL_BI,
      INITIAL_MARKET_PLASMA
    );

    // Higher TVL yields fewer raw units per SOL (dynamic pricing matching Banana Miner)
    expect(lowTvlPlasma).toBeGreaterThan(highTvlPlasma);

    // Buying 50% of TVL in one whale tx suffers hyperbolic slippage vs 2x 1 SOL
    const smallBuy = calculatePlasmaBuy(
      oneSol,
      100n * LAMPORTS_PER_SOL_BI,
      INITIAL_MARKET_PLASMA
    );
    const whaleBuy = calculatePlasmaBuy(
      50n * oneSol,
      100n * LAMPORTS_PER_SOL_BI,
      INITIAL_MARKET_PLASMA
    );
    expect(whaleBuy).toBeLessThan(smallBuy * 50n);
  });

  it("rewards compound streaks with up to +25% bonus Cores and lowers Containment Tax", () => {
    let global = createInitialProtocolState(T0);
    let alice = createBlankUserState("AlicePubkey111", T0);

    const dep = executeDeployCores(
      global,
      alice,
      5n * LAMPORTS_PER_SOL_BI,
      null,
      T0
    );
    global = dep.global;
    alice = dep.user;
    expect(alice.cores).toBeGreaterThan(1_000n);

    // Advance 12h and overclock 5 times to reach streak = 5
    let now = T0;
    for (let i = 1; i <= 5; i++) {
      now += STREAK_COOLDOWN_SECS + 3600;
      const oc = executeOverclockReactor(global, alice, now);
      global = oc.global;
      alice = oc.user;
      expect(alice.compoundStreak).toBe(i);
      expect(oc.bonusCores).toBeGreaterThan(0n);
    }

    // Streak >= 5 drops base Containment Tax from 15% (1500 bps) down to 5% (500 bps)
    expect(
      computeContainmentTaxBps(alice.compoundStreak, alice.consecutiveClaims, alice.tier)
    ).toBe(500n);
  });

  it("penalizes rapid consecutive drains and recycles 100% of Containment Tax inside Vault TVL", () => {
    let global = createInitialProtocolState(T0);
    let drainer = createBlankUserState("DrainerPubkey", T0);

    const dep = executeDeployCores(
      global,
      drainer,
      10n * LAMPORTS_PER_SOL_BI,
      null,
      T0
    );
    global = dep.global;
    drainer = dep.user;

    // 1st claim at 0 streak => 15% tax
    let now = T0 + 21_600;
    const tvlBefore = global.tvlLamports;
    const c1 = executeExtractPlasma(global, drainer, now);
    expect(c1.taxBps).toBe(1_500n);
    // TVL only decreases by afterTaxLamports, meaning containmentTaxLamports stayed inside TVL!
    expect(tvlBefore - c1.global.tvlLamports).toBeLessThan(
      c1.netPayoutLamports + c1.containmentTaxLamports
    );

    // 2nd consecutive claim without compounding => 25% tax
    global = c1.global;
    drainer = c1.user;
    now += 21_600;
    const c2 = executeExtractPlasma(global, drainer, now);
    expect(c2.taxBps).toBe(2_500n);

    // 3rd consecutive claim => 35% tax
    global = c2.global;
    drainer = c2.user;
    now += 21_600;
    const c3 = executeExtractPlasma(global, drainer, now);
    expect(c3.taxBps).toBe(3_500n);
  });

  it("unlocks Reactor Tiers, increases output multiplier & storage cap, and settles FOMO Jackpot", () => {
    let global = createInitialProtocolState(T0);
    let user = createBlankUserState("OperatorPubkey", T0);

    // Deposit 3 SOL -> extends Jackpot timer and sets lastDepositor
    const dep = executeDeployCores(
      global,
      user,
      3n * LAMPORTS_PER_SOL_BI,
      null,
      T0 + 100
    );
    global = dep.global;
    user = dep.user;
    expect(global.lastDepositor).toBe("OperatorPubkey");
    expect(user.cores).toBeGreaterThanOrEqual(500n);

    // Wait 12h so user accrues enough Plasma to upgrade to Mk.II Pulse Array (54M Plasma cost)
    const tUpgrade = T0 + 100 + 43_200;
    const accrued = getUserPlasma(user, tUpgrade);
    expect(accrued).toBeGreaterThanOrEqual(54_000_000n);
    expect(accrued / PLASMA_PER_CORE).toBeGreaterThan(0n);

    const upg = executeUpgradeReactor(global, user, tUpgrade);
    user = upg.user;
    expect(user.tier).toBe(1);
    expect(upg.newTier.codename).toBe("PULSE");

    // Expire Jackpot timer and settle round -> pays 70% to lastDepositor, rolls 30% over
    const poolBefore = global.jackpotLamports;
    const settled = executeSettleJackpot(global, global.jackpotEndsAt + 1);
    expect(settled.winner).toBe("OperatorPubkey");
    expect(settled.prizeLamports).toBe((poolBefore * 7_000n) / 10_000n);
    expect(settled.global.jackpotLamports).toBe(poolBefore - settled.prizeLamports);
    expect(settled.global.jackpotRound).toBe(global.jackpotRound + 1);
  });

  it("credits dual-sided referral rewards (10% to referrer + 2% welcome bonus to referee)", () => {
    const global = createInitialProtocolState(T0);
    const referrer = createBlankUserState("RefAlice", T0);
    const refereeNoRef = createBlankUserState("BobNoRef", T0);
    const refereeWithRef = createBlankUserState("BobWithRef", T0);

    const plain = executeDeployCores(
      global,
      refereeNoRef,
      2n * LAMPORTS_PER_SOL_BI,
      null,
      T0
    );
    const referred = executeDeployCores(
      global,
      refereeWithRef,
      2n * LAMPORTS_PER_SOL_BI,
      referrer,
      T0
    );

    expect(referred.user.cores).toBeGreaterThan(plain.user.cores);
    expect(referred.referrer?.referralCount).toBe(1);
    expect(referred.referrer?.claimedPlasma).toBeGreaterThan(0n);
  });
});
