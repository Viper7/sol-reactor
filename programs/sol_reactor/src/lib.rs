use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};

declare_id!("ReacTor111111111111111111111111111111111111");

/// Base seconds of Plasma needed to deploy 1 Fusion Core (12.5 days => 8.00% base daily yield).
pub const PLASMA_PER_CORE: u64 = 1_080_000;
/// Initial virtual market liquidity (108 billion Plasma).
pub const INITIAL_MARKET_PLASMA: u128 = 108_000_000_000;
/// Hyperbolic AMM curve constants (classic Baked Beans / Banana Miner PSN & PSNH).
pub const PSN: u128 = 10_000;
pub const PSNH: u128 = 5_000;

/// Fee & game parameters in basis points (10_000 = 100%).
pub const PROTOCOL_FEE_BPS: u64 = 300; // 3.0% protocol fee
pub const JACKPOT_FEE_BPS: u64 = 200; // 2.0% FOMO jackpot contribution on deposits
pub const REFERRER_BONUS_BPS: u64 = 1_000; // 10.0% Plasma bonus to referrer
pub const REFEREE_BONUS_BPS: u64 = 200; // +2.0% welcome Plasma bonus to referred player

/// Minimum deposit (0.01 SOL) & minimum deposit to reset FOMO Jackpot clock (0.1 SOL).
pub const MIN_DEPOSIT_LAMPORTS: u64 = 10_000_000;
pub const JACKPOT_QUALIFYING_LAMPORTS: u64 = 100_000_000;
pub const JACKPOT_MAX_DURATION_SECS: i64 = 21_600; // 6 hours max timer
pub const JACKPOT_EXTENSION_SECS: i64 = 1_800; // +30 minutes per >= 0.1 SOL deposit
pub const JACKPOT_WINNER_SHARE_BPS: u64 = 7_000; // 70% to last depositor, 30% rolls over

/// Streak parameters
pub const MAX_COMPOUND_STREAK: u8 = 10;
pub const STREAK_BONUS_PER_STACK_BPS: u64 = 250; // +2.5% Cores per stack (up to +25%)
pub const STREAK_COOLDOWN_SECS: i64 = 14_400; // 4 hours between streak-eligible overclocks

/// Reactor Tiers: [Mk.I Spark, Mk.II Pulse, Mk.III Tokamak, Mk.IV Dyson]
pub const TIER_CORE_REQUIREMENTS: [u64; 4] = [0, 500, 2_500, 10_000];
pub const TIER_UPGRADE_PLASMA_COST: [u64; 4] = [0, 54_000_000, 270_000_000, 1_080_000_000];
pub const TIER_OUTPUT_MULTIPLIER_BPS: [u64; 4] = [10_000, 10_600, 11_400, 12_500];
pub const TIER_STORAGE_CAP_SECS: [i64; 4] = [43_200, 86_400, 129_600, 172_800];
pub const TIER_TAX_DISCOUNT_BPS: [u64; 4] = [0, 0, 300, 600];

#[program]
pub mod sol_reactor {
    use super::*;

    /// Initializes the GlobalConfig and Vault PDA.
    pub fn initialize(ctx: Context<Initialize>, treasury: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        config.authority = ctx.accounts.authority.key();
        config.treasury = treasury;
        config.market_plasma = INITIAL_MARKET_PLASMA;
        config.tvl_lamports = 0;
        config.jackpot_lamports = 0;
        config.total_cores = 0;
        config.total_participants = 0;
        config.total_volume_lamports = 0;
        config.total_recycled_tax_lamports = 0;
        config.last_depositor = Pubkey::default();
        config.jackpot_ends_at = 0;
        config.jackpot_round = 1;
        config.started = false;
        config.config_bump = ctx.bumps.global_config;
        config.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Starts the reactor market and seeds initial TVL if sent alongside activation.
    pub fn ignite_reactor(ctx: Context<IgniteReactor>, seed_lamports: u64) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        require_keys_eq!(
            ctx.accounts.authority.key(),
            config.authority,
            ReactorError::Unauthorized
        );
        require!(!config.started, ReactorError::AlreadyStarted);

        let now = Clock::get()?.unix_timestamp;
        if seed_lamports > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.authority.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                seed_lamports,
            )?;
            config.tvl_lamports = config
                .tvl_lamports
                .checked_add(seed_lamports)
                .ok_or(ReactorError::MathOverflow)?;
        }

        config.started = true;
        config.jackpot_ends_at = now + JACKPOT_MAX_DURATION_SECS;
        Ok(())
    }

    /// Deposits SOL into the bonding curve to purchase Plasma and immediately deploy Fusion Cores.
    pub fn deploy_cores(ctx: Context<DeployCores>, lamports: u64) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        require!(config.started, ReactorError::NotStarted);
        require!(
            lamports >= MIN_DEPOSIT_LAMPORTS,
            ReactorError::DepositTooSmall
        );

        let now = Clock::get()?.unix_timestamp;

        // Calculate Plasma bought BEFORE adding deposit to TVL (identical to Banana Miner buyEggs)
        let mut plasma_bought = calculate_plasma_buy(
            lamports,
            config.tvl_lamports,
            config.market_plasma,
        )?;

        // Deduct protocol fee (3%) and jackpot fee (2%) from Plasma & SOL routing
        let protocol_fee_lamports = bps_mul(lamports, PROTOCOL_FEE_BPS)?;
        let jackpot_fee_lamports = bps_mul(lamports, JACKPOT_FEE_BPS)?;
        let net_tvl_addition = lamports
            .checked_sub(protocol_fee_lamports)
            .ok_or(ReactorError::MathOverflow)?
            .checked_sub(jackpot_fee_lamports)
            .ok_or(ReactorError::MathOverflow)?;

        let total_fee_plasma = bps_mul(plasma_bought, PROTOCOL_FEE_BPS + JACKPOT_FEE_BPS)?;
        plasma_bought = plasma_bought
            .checked_sub(total_fee_plasma)
            .ok_or(ReactorError::MathOverflow)?;

        // Route SOL: protocol fee -> treasury, net TVL + jackpot -> vault PDA
        if protocol_fee_lamports > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.user.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                ),
                protocol_fee_lamports,
            )?;
        }

        let vault_deposit = net_tvl_addition
            .checked_add(jackpot_fee_lamports)
            .ok_or(ReactorError::MathOverflow)?;
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            vault_deposit,
        )?;

        config.tvl_lamports = config
            .tvl_lamports
            .checked_add(net_tvl_addition)
            .ok_or(ReactorError::MathOverflow)?;
        config.jackpot_lamports = config
            .jackpot_lamports
            .checked_add(jackpot_fee_lamports)
            .ok_or(ReactorError::MathOverflow)?;
        config.total_volume_lamports = config
            .total_volume_lamports
            .checked_add(lamports)
            .ok_or(ReactorError::MathOverflow)?;

        // Initialize user state if first interaction
        let user_miner = &mut ctx.accounts.user_miner;
        if user_miner.owner == Pubkey::default() {
            user_miner.owner = ctx.accounts.user.key();
            user_miner.last_harvest_ts = now;
            user_miner.bump = ctx.bumps.user_miner;
            config.total_participants = config.total_participants.saturating_add(1);
        }

        // Bind referrer if valid & apply +2% welcome bonus to new depositor + 10% to referrer
        if let Some(referrer_miner) = &mut ctx.accounts.referrer_miner {
            if user_miner.referrer == Pubkey::default()
                && referrer_miner.owner != Pubkey::default()
                && referrer_miner.owner != ctx.accounts.user.key()
            {
                user_miner.referrer = referrer_miner.owner;
            }
            if user_miner.referrer == referrer_miner.owner {
                let ref_bonus = bps_mul(plasma_bought, REFERRER_BONUS_BPS)?;
                let welcome_bonus = bps_mul(plasma_bought, REFEREE_BONUS_BPS)?;
                referrer_miner.claimed_plasma = referrer_miner
                    .claimed_plasma
                    .checked_add(ref_bonus)
                    .ok_or(ReactorError::MathOverflow)?;
                referrer_miner.referral_plasma_earned = referrer_miner
                    .referral_plasma_earned
                    .checked_add(ref_bonus)
                    .ok_or(ReactorError::MathOverflow)?;
                referrer_miner.referral_count = referrer_miner.referral_count.saturating_add(1);
                plasma_bought = plasma_bought
                    .checked_add(welcome_bonus)
                    .ok_or(ReactorError::MathOverflow)?;
            }
        }

        user_miner.total_deposited_lamports = user_miner
            .total_deposited_lamports
            .checked_add(lamports)
            .ok_or(ReactorError::MathOverflow)?;

        // Update Critical Mass FOMO Jackpot clock if deposit >= 0.1 SOL (and round still live)
        if lamports >= JACKPOT_QUALIFYING_LAMPORTS {
            if config.jackpot_ends_at == 0 || now < config.jackpot_ends_at {
                let base_end = if config.jackpot_ends_at > now {
                    config.jackpot_ends_at
                } else {
                    now
                };
                config.jackpot_ends_at =
                    (base_end + JACKPOT_EXTENSION_SECS).min(now + JACKPOT_MAX_DURATION_SECS);
                config.last_depositor = ctx.accounts.user.key();
            }
        }

        // Convert bought + accrued Plasma into Fusion Cores
        let accrued = get_user_plasma(user_miner, now)?;
        let total_plasma = plasma_bought
            .checked_add(accrued)
            .ok_or(ReactorError::MathOverflow)?;
        let new_cores = total_plasma / PLASMA_PER_CORE;
        require!(new_cores > 0, ReactorError::InsufficientPlasma);

        user_miner.cores = user_miner
            .cores
            .checked_add(new_cores)
            .ok_or(ReactorError::MathOverflow)?;
        user_miner.claimed_plasma = 0;
        user_miner.last_harvest_ts = now;

        config.total_cores = config
            .total_cores
            .checked_add(new_cores)
            .ok_or(ReactorError::MathOverflow)?;
        // Classic 20% market_plasma dampening addition on hatch/compound
        config.market_plasma = config
            .market_plasma
            .checked_add((total_plasma as u128) / 5)
            .ok_or(ReactorError::MathOverflow)?;

        Ok(())
    }

    /// Overclocks (compounds) accrued Plasma into new Fusion Cores with Streak Multiplier bonus.
    pub fn overclock_reactor(ctx: Context<ModifyReactor>) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        let user_miner = &mut ctx.accounts.user_miner;
        require!(config.started, ReactorError::NotStarted);

        let now = Clock::get()?.unix_timestamp;
        let plasma_used = get_user_plasma(user_miner, now)?;
        require!(
            plasma_used >= PLASMA_PER_CORE,
            ReactorError::InsufficientPlasma
        );

        // Update Overclock Streak if cooldown has elapsed
        if now - user_miner.last_compound_ts >= STREAK_COOLDOWN_SECS {
            if user_miner.compound_streak < MAX_COMPOUND_STREAK {
                user_miner.compound_streak += 1;
            }
            user_miner.last_compound_ts = now;
        }
        // Reset consecutive drain counter whenever user compounds
        user_miner.consecutive_claims = 0;

        let base_cores = plasma_used / PLASMA_PER_CORE;
        let streak_bonus_bps =
            (user_miner.compound_streak as u64) * STREAK_BONUS_PER_STACK_BPS;
        let bonus_cores = bps_mul(base_cores, streak_bonus_bps)?;
        let total_new_cores = base_cores
            .checked_add(bonus_cores)
            .ok_or(ReactorError::MathOverflow)?;

        user_miner.cores = user_miner
            .cores
            .checked_add(total_new_cores)
            .ok_or(ReactorError::MathOverflow)?;
        user_miner.claimed_plasma = 0;
        user_miner.last_harvest_ts = now;
        user_miner.total_compounds = user_miner.total_compounds.saturating_add(1);

        config.total_cores = config
            .total_cores
            .checked_add(total_new_cores)
            .ok_or(ReactorError::MathOverflow)?;
        config.market_plasma = config
            .market_plasma
            .checked_add((plasma_used as u128) / 5)
            .ok_or(ReactorError::MathOverflow)?;

        Ok(())
    }

    /// Extracts (claims) SOL by selling accrued Plasma into the bonding curve, applying the
    /// dynamic Anti-Drain Containment Tax (which stays 100% inside Vault TVL for holders).
    pub fn extract_plasma(ctx: Context<ExtractPlasma>) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        let user_miner = &mut ctx.accounts.user_miner;
        require!(config.started, ReactorError::NotStarted);

        let now = Clock::get()?.unix_timestamp;
        let has_plasma = get_user_plasma(user_miner, now)?;
        require!(has_plasma > 0, ReactorError::InsufficientPlasma);

        let gross_lamports = calculate_plasma_sell(
            has_plasma,
            config.tvl_lamports,
            config.market_plasma,
        )?;
        require!(gross_lamports > 0, ReactorError::InsufficientPlasma);

        // Compute dynamic Anti-Drain Containment Tax (stays in TVL!)
        let containment_tax_bps = compute_containment_tax_bps(
            user_miner.compound_streak,
            user_miner.consecutive_claims,
            user_miner.tier,
        );
        let containment_tax_lamports = bps_mul(gross_lamports, containment_tax_bps)?;
        let after_tax_lamports = gross_lamports
            .checked_sub(containment_tax_lamports)
            .ok_or(ReactorError::MathOverflow)?;

        let protocol_fee_lamports = bps_mul(after_tax_lamports, PROTOCOL_FEE_BPS)?;
        let user_payout_lamports = after_tax_lamports
            .checked_sub(protocol_fee_lamports)
            .ok_or(ReactorError::MathOverflow)?;

        let total_leaving_tvl = after_tax_lamports;
        require!(
            config.tvl_lamports >= total_leaving_tvl,
            ReactorError::InsufficientVaultLiquidity
        );

        // Update state BEFORE CPI transfers
        user_miner.claimed_plasma = 0;
        user_miner.last_harvest_ts = now;
        user_miner.compound_streak = 0;
        user_miner.consecutive_claims = user_miner.consecutive_claims.saturating_add(1);
        user_miner.total_claimed_lamports = user_miner
            .total_claimed_lamports
            .checked_add(user_payout_lamports)
            .ok_or(ReactorError::MathOverflow)?;

        // Containment tax remains in config.tvl_lamports! And market_plasma inflates by only 80%
        // instead of 100% of sold Plasma, rewarding loyal Core holders.
        config.tvl_lamports = config
            .tvl_lamports
            .checked_sub(total_leaving_tvl)
            .ok_or(ReactorError::MathOverflow)?;
        config.total_recycled_tax_lamports = config
            .total_recycled_tax_lamports
            .checked_add(containment_tax_lamports)
            .ok_or(ReactorError::MathOverflow)?;
        config.market_plasma = config
            .market_plasma
            .checked_add(((has_plasma as u128) * 4) / 5)
            .ok_or(ReactorError::MathOverflow)?;

        // Sign transfer from Vault PDA
        let vault_seeds: &[&[u8]] = &[b"vault", &[config.vault_bump]];
        let signer_seeds = &[vault_seeds];

        if protocol_fee_lamports > 0 {
            transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                    signer_seeds,
                ),
                protocol_fee_lamports,
            )?;
        }

        transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.user.to_account_info(),
                },
                signer_seeds,
            ),
            user_payout_lamports,
        )?;

        Ok(())
    }

    /// Upgrades the user's Reactor Tier (Mk.I -> Mk.II -> Mk.III -> Mk.IV) by burning accrued Plasma
    /// once they meet the Core capacity requirement.
    pub fn upgrade_reactor(ctx: Context<ModifyReactor>) -> Result<()> {
        let config = &ctx.accounts.global_config;
        let user_miner = &mut ctx.accounts.user_miner;
        require!(config.started, ReactorError::NotStarted);
        require!(user_miner.tier < 3, ReactorError::MaxTierReached);

        let next_tier = (user_miner.tier + 1) as usize;
        require!(
            user_miner.cores >= TIER_CORE_REQUIREMENTS[next_tier],
            ReactorError::InsufficientCoresForTier
        );

        let now = Clock::get()?.unix_timestamp;
        let available_plasma = get_user_plasma(user_miner, now)?;
        let cost = TIER_UPGRADE_PLASMA_COST[next_tier];
        require!(
            available_plasma >= cost,
            ReactorError::InsufficientPlasmaForUpgrade
        );

        user_miner.claimed_plasma = available_plasma - cost;
        user_miner.last_harvest_ts = now;
        user_miner.tier += 1;

        Ok(())
    }

    /// Permissionless crank to settle the Critical Mass FOMO Jackpot once the timer reaches zero.
    /// Pays 70% of jackpot_lamports to last_depositor and rolls 30% into the next round.
    pub fn settle_jackpot(ctx: Context<SettleJackpot>) -> Result<()> {
        let config = &mut ctx.accounts.global_config;
        require!(config.started, ReactorError::NotStarted);

        let now = Clock::get()?.unix_timestamp;
        require!(
            config.jackpot_ends_at > 0 && now >= config.jackpot_ends_at,
            ReactorError::JackpotStillActive
        );
        require!(
            config.last_depositor != Pubkey::default(),
            ReactorError::NoJackpotWinner
        );
        require_keys_eq!(
            ctx.accounts.winner.key(),
            config.last_depositor,
            ReactorError::InvalidJackpotWinner
        );

        let prize = bps_mul(config.jackpot_lamports, JACKPOT_WINNER_SHARE_BPS)?;
        config.jackpot_lamports = config
            .jackpot_lamports
            .checked_sub(prize)
            .ok_or(ReactorError::MathOverflow)?;
        config.last_depositor = Pubkey::default();
        config.jackpot_ends_at = now + JACKPOT_MAX_DURATION_SECS;
        config.jackpot_round = config.jackpot_round.saturating_add(1);

        if prize > 0 {
            let vault_seeds: &[&[u8]] = &[b"vault", &[config.vault_bump]];
            let signer_seeds = &[vault_seeds];
            transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.winner.to_account_info(),
                    },
                    signer_seeds,
                ),
                prize,
            )?;
        }

        Ok(())
    }
}

// ============================================================================
// Pure Protocol Math Helpers
// ============================================================================

/// Classic hyperbolic bonding-curve trade formula:
/// (PSN * bs) / (PSNH + ((PSN * rs + PSNH * rt) / rt))
pub fn calculate_trade(rt: u128, rs: u128, bs: u128) -> Result<u64> {
    if rt == 0 || bs == 0 {
        return Ok(0);
    }
    let numerator = PSN.checked_mul(bs).ok_or(ReactorError::MathOverflow)?;
    let inner_num = PSN
        .checked_mul(rs)
        .ok_or(ReactorError::MathOverflow)?
        .checked_add(PSNH.checked_mul(rt).ok_or(ReactorError::MathOverflow)?)
        .ok_or(ReactorError::MathOverflow)?;
    let inner_quot = inner_num.checked_div(rt).ok_or(ReactorError::MathOverflow)?;
    let denominator = PSNH
        .checked_add(inner_quot)
        .ok_or(ReactorError::MathOverflow)?;
    let result = numerator
        .checked_div(denominator)
        .ok_or(ReactorError::MathOverflow)?;
    u64::try_from(result).map_err(|_| error!(ReactorError::MathOverflow))
}

pub fn calculate_plasma_buy(lamports: u64, tvl_lamports: u64, market_plasma: u128) -> Result<u64> {
    calculate_trade(lamports as u128, tvl_lamports as u128, market_plasma)
}

pub fn calculate_plasma_sell(plasma: u64, tvl_lamports: u64, market_plasma: u128) -> Result<u64> {
    calculate_trade(plasma as u128, market_plasma, tvl_lamports as u128)
}

pub fn bps_mul(amount: u64, bps: u64) -> Result<u64> {
    let val = (amount as u128)
        .checked_mul(bps as u128)
        .ok_or(ReactorError::MathOverflow)?
        / 10_000u128;
    u64::try_from(val).map_err(|_| error!(ReactorError::MathOverflow))
}

/// Computes total accrued Plasma for a user, taking into account their Reactor Tier output
/// multiplier and offline storage cap.
pub fn get_user_plasma(user: &UserMiner, now: i64) -> Result<u64> {
    let tier_idx = (user.tier as usize).min(3);
    let cap_secs = TIER_STORAGE_CAP_SECS[tier_idx];
    let elapsed = (now - user.last_harvest_ts).max(0).min(cap_secs) as u128;
    let mult_bps = TIER_OUTPUT_MULTIPLIER_BPS[tier_idx] as u128;

    let generated = (elapsed
        .checked_mul(user.cores as u128)
        .ok_or(ReactorError::MathOverflow)?
        .checked_mul(mult_bps)
        .ok_or(ReactorError::MathOverflow)?)
        / 10_000u128;

    let generated_u64 = u64::try_from(generated).map_err(|_| error!(ReactorError::MathOverflow))?;
    user.claimed_plasma
        .checked_add(generated_u64)
        .ok_or_else(|| error!(ReactorError::MathOverflow))
}

/// Dynamic Anti-Drain Containment Tax (3% floor to 50% cap):
/// - Base tax drops from 15% -> 10% (streak 3-4) -> 5% (streak >= 5)
/// - Consecutive claims without compounding add +10% each
/// - Mk.III Tokamak (-3%) and Mk.IV Dyson (-6%) reduce tax
pub fn compute_containment_tax_bps(streak: u8, consecutive_claims: u8, tier: u8) -> u64 {
    let base: u64 = if streak >= 5 {
        500
    } else if streak >= 3 {
        1_000
    } else {
        1_500
    };
    let drain_penalty = (consecutive_claims as u64).saturating_mul(1_000);
    let tier_discount = TIER_TAX_DISCOUNT_BPS[(tier as usize).min(3)];
    base.saturating_add(drain_penalty)
        .saturating_sub(tier_discount)
        .clamp(300, 5_000)
}

// ============================================================================
// Account Structs & Contexts
// ============================================================================

#[account]
pub struct GlobalConfig {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub market_plasma: u128,
    pub tvl_lamports: u64,
    pub jackpot_lamports: u64,
    pub total_cores: u64,
    pub total_participants: u64,
    pub total_volume_lamports: u64,
    pub total_recycled_tax_lamports: u64,
    pub last_depositor: Pubkey,
    pub jackpot_ends_at: i64,
    pub jackpot_round: u64,
    pub started: bool,
    pub config_bump: u8,
    pub vault_bump: u8,
}

impl GlobalConfig {
    pub const LEN: usize = 8 + 32 + 32 + 16 + 8 * 5 + 32 + 8 + 8 + 1 + 1 + 1;
}

#[account]
pub struct UserMiner {
    pub owner: Pubkey,
    pub referrer: Pubkey,
    pub cores: u64,
    pub claimed_plasma: u64,
    pub last_harvest_ts: i64,
    pub last_compound_ts: i64,
    pub compound_streak: u8,
    pub consecutive_claims: u8,
    pub tier: u8,
    pub total_deposited_lamports: u64,
    pub total_claimed_lamports: u64,
    pub total_compounds: u64,
    pub referral_plasma_earned: u64,
    pub referral_count: u32,
    pub bump: u8,
}

impl UserMiner {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 8 + 8 + 1 + 1 + 1 + 8 * 4 + 4 + 1;
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = GlobalConfig::LEN,
        seeds = [b"global_config"],
        bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    /// CHECK: System-owned Vault PDA that holds SOL TVL and Jackpot funds.
    #[account(
        mut,
        seeds = [b"vault"],
        bump
    )]
    pub vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct IgniteReactor<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [b"global_config"],
        bump = global_config.config_bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    /// CHECK: System-owned Vault PDA.
    #[account(
        mut,
        seeds = [b"vault"],
        bump = global_config.vault_bump
    )]
    pub vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DeployCores<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"global_config"],
        bump = global_config.config_bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    /// CHECK: System-owned Vault PDA.
    #[account(
        mut,
        seeds = [b"vault"],
        bump = global_config.vault_bump
    )]
    pub vault: SystemAccount<'info>,
    /// CHECK: Validated against global_config.treasury.
    #[account(
        mut,
        address = global_config.treasury @ ReactorError::InvalidTreasury
    )]
    pub treasury: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = user,
        space = UserMiner::LEN,
        seeds = [b"user_miner", user.key().as_ref()],
        bump
    )]
    pub user_miner: Account<'info, UserMiner>,
    #[account(mut)]
    pub referrer_miner: Option<Account<'info, UserMiner>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ModifyReactor<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"global_config"],
        bump = global_config.config_bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    #[account(
        mut,
        seeds = [b"user_miner", user.key().as_ref()],
        bump = user_miner.bump,
        constraint = user_miner.owner == user.key() @ ReactorError::Unauthorized
    )]
    pub user_miner: Account<'info, UserMiner>,
}

#[derive(Accounts)]
pub struct ExtractPlasma<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"global_config"],
        bump = global_config.config_bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    /// CHECK: System-owned Vault PDA.
    #[account(
        mut,
        seeds = [b"vault"],
        bump = global_config.vault_bump
    )]
    pub vault: SystemAccount<'info>,
    /// CHECK: Validated against global_config.treasury.
    #[account(
        mut,
        address = global_config.treasury @ ReactorError::InvalidTreasury
    )]
    pub treasury: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"user_miner", user.key().as_ref()],
        bump = user_miner.bump,
        constraint = user_miner.owner == user.key() @ ReactorError::Unauthorized
    )]
    pub user_miner: Account<'info, UserMiner>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettleJackpot<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(
        mut,
        seeds = [b"global_config"],
        bump = global_config.config_bump
    )]
    pub global_config: Account<'info, GlobalConfig>,
    /// CHECK: System-owned Vault PDA.
    #[account(
        mut,
        seeds = [b"vault"],
        bump = global_config.vault_bump
    )]
    pub vault: SystemAccount<'info>,
    /// CHECK: Validated against global_config.last_depositor.
    #[account(mut)]
    pub winner: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum ReactorError {
    #[msg("Unauthorized caller.")]
    Unauthorized,
    #[msg("Reactor market is already ignited.")]
    AlreadyStarted,
    #[msg("Reactor market has not been ignited yet.")]
    NotStarted,
    #[msg("Deposit must be at least 0.01 SOL.")]
    DepositTooSmall,
    #[msg("Arithmetic overflow in reactor curve.")]
    MathOverflow,
    #[msg("Insufficient Plasma accrued for this action.")]
    InsufficientPlasma,
    #[msg("Vault TVL cannot cover requested extraction.")]
    InsufficientVaultLiquidity,
    #[msg("Invalid treasury account provided.")]
    InvalidTreasury,
    #[msg("Reactor is already at maximum Tier (Mk.IV Dyson).")]
    MaxTierReached,
    #[msg("Not enough active Fusion Cores to unlock the next Reactor Tier.")]
    InsufficientCoresForTier,
    #[msg("Not enough accrued Plasma to pay the Tier upgrade burn cost.")]
    InsufficientPlasmaForUpgrade,
    #[msg("Critical Mass Jackpot countdown is still active.")]
    JackpotStillActive,
    #[msg("No qualifying depositor in the current Jackpot round.")]
    NoJackpotWinner,
    #[msg("Winner account does not match last qualifying depositor.")]
    InvalidJackpotWinner,
}
