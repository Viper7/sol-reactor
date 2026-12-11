# Bonding Curve & Anti-Drain Mechanics

## 1. Hyperbolic Market-Maker Formula

SolReactor preserves the classic hyperbolic pricing curve (`PSN = 10,000`, `PSNH = 5,000`) used in Banana Miner so neither early whales nor late entrants gain a static price advantage:

```rust
calculate_trade(rt, rs, bs) =
    (PSN * bs) / (PSNH + ((PSN * rs + PSNH * rt) / rt))
```

* **Buying Plasma (`deploy_cores`)**: `rt = deposit_lamports`, `rs = tvl_lamports`, `bs = market_plasma`
* **Selling Plasma (`extract_plasma`)**: `rt = user_plasma`, `rs = market_plasma`, `bs = tvl_lamports`

## 2. Dynamic Anti-Drain Containment Tax

```rust
base_tax = match compound_streak {
    5..=10 => 5.0%,
    3..=4  => 10.0%,
    _      => 15.0%,
};
effective_tax = clamp(base_tax + (consecutive_claims * 10.0%) - tier_discount, 3.0%, 50.0%);
```

* **100% Recycled to TVL:** Unlike dev-extracted exit fees, the Containment Tax is never withdrawn from the Vault PDA — it remains in `tvl_lamports`, increasing SOL backing per Core for every remaining player.
* **Reduced Market Inflation:** Selling Plasma inflates `market_plasma` by only `80%` (versus `100%` in legacy miners), while Overclocking inflates `market_plasma` by `20%`.

## 3. Reactor Tiers

| Tier | Codename | Min Cores | Upgrade Burn Cost | Output Multiplier | Offline Tank Cap | Tax Discount |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Tier 1 | Mk.I Spark | 0 | 0 | `1.00x` | 12h | `0%` |
| Tier 2 | Mk.II Pulse | 500 | 54M Plasma | `1.06x` | 24h | `0%` |
| Tier 3 | Mk.III Tokamak | 2,500 | 270M Plasma | `1.14x` | 36h | `-3%` |
| Tier 4 | Mk.IV Dyson | 10,000 | 1.08B Plasma | `1.25x` | 48h | `-6%` |
