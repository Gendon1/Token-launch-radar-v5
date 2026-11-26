# Launch Radar v5

Launch Radar v5 ranks 178 pre-token protocols by implied future token value. It uses only on-chain fundamentals (TVL, category, age, 7d change) and historical token-launch rates from peer cohorts — no hype, no insider signals.

## Model formula

```
implied = TVL × ratio_c × growth × maturity

ratio_c  = exp((n_c × ln(median_c) + 5 × ln(global_median)) / (n_c + 5))   [shrinkage k=5]
growth   = 1 + 0.10 × clamp(change_7d, -50, +100) / 100
maturity = min(1 + 0.20 × age_years, 1.60)   [age_years = (as_of - listed_at)/365.25; null → 1.5]
```

Value range: low = TVL × p25_c × growth × maturity, high = TVL × p75_c × growth × maturity (global p25/p75 when n_c < 3).

Token odds (Wilson 95% interval): peer cohort = (category, age-band) with bands 0–1y, 1–2y, 2–3y, 3+y, unknown. If n ≥ 5 use cohort share p; else fallback to (category, all ages), then (age-band, all categories), then global. odds_mid = p, range = Wilson interval clamped to [0.02, 0.95].

Farm verdict $/hour:
```
expected = implied × odds_mid × 0.10 × (1/5000)
net      = expected − total_farm_cost_usd
usd_per_hour = net / total_farm_hours
```
Haircut = 0.10 (share of implied value ever allocated to farmers) × 1/5000 (one farmer's share of the pool) = 0.00002.

## Held-out tests (computed at runtime on 128 comps with mcap > 0)

### Walk-forward (train: listed_at ≤ 2024-01-01, n=44; test: listed_at > 2024-01-01, n=51)

| Variant         | median \|log err\| | mean \|log err\| | Spearman |
|-----------------|-------------------:|-----------------:|---------:|
| Baseline (TVL × global median) | 1.6495 | 1.7968 | 0.3482 |
| ratio-only      | 1.6414 | 1.8339 | 0.3290 |
| ratio+growth    | 1.6413 | 1.8350 | 0.3265 |
| ratio+maturity  | 1.4372 | 1.8228 | 0.3046 |
| **FULL**        | **1.4432** | **1.8231** | **0.3043** |

Lift (median): **1.14×** (1.6495 / 1.4432). Lift (mean): **0.99×** (mean does NOT improve).

### Leave-one-out (n=128)

| Variant         | median \|log err\| | mean \|log err\| | Spearman |
|-----------------|-------------------:|-----------------:|---------:|
| Baseline        | 1.6277 | 1.8070 | 0.4161 |
| **FULL**        | **1.4623** | **1.8707** | **0.4017** |

Lift (median): **1.11×** (1.6277 / 1.4623). Lift (mean): **0.97×** (mean does NOT improve).

**Honest assessment:** Mean \|log err\| and Spearman do NOT improve over baseline in either test — the ratio distribution is extremely heavy-tailed, so the mean is dominated by a few giant outliers. Growth at weight 0.10 is neutral (delta < 0.01 on median); weights 0.3–0.5 FAILED walk-forward and were dropped. Maturity is the term that earns its keep (walk-forward median 1.65 → 1.44).

## Coverage — all 758 protocols classified

| Bucket | Count | Notes |
|--------|------:|-------|
| Watchlist (ranked) | 40 | |
| Below-floor authentic pre-token (ranked) | 138 | Pass authenticity filter |
| Below-floor excluded | 72 | 58 category (Bridge/Canonical Bridge/Liquid Staking/Liquid Restaking/Restaked BTC/CEX), 9 versioned-name, 5 wrapped/staked-name |
| Above-floor non-watchlist (excluded by house rule) | 92 | 20 pass every visible check but off watchlist due to DefiLlama parentProtocol (not in snapshot) |
| Token-bearing (set aside) | 416 | Already trades |
| **Total** | **758** | |

Board = 40 + 138 = **178 rows**. The board ranks ONLY protocols that record no token — "records no token", never "has no token".

## How to run

```bash
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /home/hatch/workspace/makefun-radar/token-radar-01-kit/input/snapshot.json
```

Outputs: `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/`, `out/dossier.json` (fails on empty screenshots — expected).

## make.fun badges

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Gendon1/Token-launch-radar-v5/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Gendon1/Token-launch-radar-v5/reward.svg)](https://make.fun/bounty/token-radar-01)

Bounty page: https://make.fun/bounty/token-radar-01