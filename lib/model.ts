import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface RatioInfo {
  category: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  shrunk: number;
}

export interface GlobalRatio {
  median: number;
  p25: number;
  p75: number;
  n: number;
}

export interface TestResult {
  med: number;
  mean: number;
  spearman: number;
}

export interface WalkForwardTest {
  train_n: number;
  test_n: number;
  cut: string;
  baseline: TestResult;
  full: TestResult;
  ablation: { name: string; med: number; mean: number; spearman: number }[];
  lift_med: number;
  lift_mean: number;
}

export interface LeaveOneOutTest {
  n: number;
  baseline: TestResult;
  full: TestResult;
  lift_med: number;
  lift_mean: number;
}

export interface Coverage {
  total: number;
  watchlist: number;
  below_floor_authentic: number;
  below_floor_excluded: number;
  above_floor_excluded: number;
  token_bearing: number;
  excluded_reasons: { category: number; versioned: number; wrapped: number };
}

export interface FarmStep {
  description: string;
  cost_usd: number;
  hours: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  tvl_usd: number;
  category: string;
  chains: string[];
  change_7d: number;
  age_years: number;
  growth_mult: number;
  maturity_mult: number;
  ratio_used: number;
  odds_low: number;
  odds_mid: number;
  odds_high: number;
  farm_steps: string[];
  farm_cost_usd: number;
  farm_hours: number;
  usd_per_hour: number;
  watchlist: boolean;
  coverage_note: 'watchlist' | 'below-floor';
}

export interface RadarPayload {
  meta: {
    title: string;
    as_of: string;
    source: string;
    floor_usd: number;
    n_protocols: number;
    n_watchlist: number;
    n_rows: number;
    generated_from: string;
    haircut: number;
    model: {
      formula: string;
      growth_weight: number;
      maturity_slope: number;
      maturity_cap: number;
      shrinkage_k: number;
      default_age_years: number;
    };
  };
  ratios: RatioInfo[];
  global_ratio: GlobalRatio;
  tests: {
    walk_forward: WalkForwardTest;
    leave_one_out: LeaveOneOutTest;
  };
  coverage: Coverage;
  rows: BoardRow[];
}

const AS_OF = '2026-11-14';
const AS_OF_DATE = new Date(AS_OF + 'T00:00:00Z');
const SHRINKAGE_K = 5;
const GROWTH_WEIGHT = 0.10;
const MATURITY_SLOPE = 0.20;
const MATURITY_CAP = 1.60;
const AIRDROP_POOL_SHARE = 0.10;
const FARMER_SHARE = 1 / 5000;
const HAIRCUT = AIRDROP_POOL_SHARE * FARMER_SHARE;
const DEFAULT_AGE_YEARS = 1.5;
const WILSON_Z = 1.96;
const ODDS_CLAMP_LOW = 0.02;
const ODDS_CLAMP_HIGH = 0.95;

const GAS_COST: Record<string, number> = {
  Ethereum: 4,
  Arbitrum: 0.15,
  Optimism: 0.15,
  Base: 0.15,
  Polygon: 0.15,
  Solana: 0.02,
  Binance: 0.30,
  Avalanche: 0.50,
  Tron: 1,
  Bitcoin: 3,
  'Hyperliquid L1': 0.05,
  Monad: 0.05,
};

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

const VERSION_REGEX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_REGEX = /\b(wrapped|staked|staking)\b/i;

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function quantile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = q * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function wilsonInterval(p: number, n: number): [number, number] {
  if (n === 0) return [ODDS_CLAMP_LOW, ODDS_CLAMP_HIGH];
  const z = WILSON_Z;
  const denom = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / denom;
  const margin = (z / denom) * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  let low = center - margin;
  let high = center + margin;
  low = Math.max(ODDS_CLAMP_LOW, Math.min(ODDS_CLAMP_HIGH, low));
  high = Math.max(ODDS_CLAMP_LOW, Math.min(ODDS_CLAMP_HIGH, high));
  return [low, high];
}

function spearmanRankCorrelation(x: number[], y: number[]): number {
  const n = x.length;
  if (n === 0) return 0;
  const rx = rankArray(x);
  const ry = rankArray(y);
  let sumD2 = 0;
  for (let i = 0; i < n; i++) {
    const d = rx[i] - ry[i];
    sumD2 += d * d;
  }
  return 1 - (6 * sumD2) / (n * (n * n - 1));
}

function rankArray(arr: number[]): number[] {
  const indexed = arr.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const n = indexed.length;
  const ranks = new Array(n);
  for (let i = 0; i < n; i++) {
    ranks[indexed[i].i] = i + 1;
  }
  return ranks;
}

function getAgeYears(listedAt: string | null): number {
  if (!listedAt) return DEFAULT_AGE_YEARS;
  const listed = new Date(listedAt + 'T00:00:00Z');
  const diffMs = AS_OF_DATE.getTime() - listed.getTime();
  return diffMs / (1000 * 60 * 60 * 24 * 365.25);
}

function getAgeBand(ageYears: number): string {
  if (ageYears < 1) return '0-1y';
  if (ageYears < 2) return '1-2y';
  if (ageYears < 3) return '2-3y';
  return '3+y';
}

function getGasCost(chain: string): number {
  return GAS_COST[chain] ?? 0.50;
}

function generateFarmSteps(protocol: Protocol, impliedBase: number): FarmStep[] {
  const primaryChain = protocol.chains[0] ?? 'Ethereum';
  const category = (protocol.category ?? '').toLowerCase();
  const tvl = protocol.tvl_usd;
  const steps: FarmStep[] = [];

  const addStep = (desc: string, chain: string, txs: number, hours: number, bridgeNeeded = false) => {
    const gas = getGasCost(chain) * txs;
    const bridgeFee = bridgeNeeded ? 5 : 0;
    const cost = gas + bridgeFee;
    steps.push({
      description: desc.trim(),
      cost_usd: Math.round(cost * 100) / 100,
      hours,
    });
  };

  const isDex = category.includes('dex');
  const isLending = category.includes('lending');
  const isYield = category.includes('yield');
  const isRWA = category.includes('rwa');
  const isCDP = category.includes('cdp');
  const isDerivatives = category.includes('derivative') || category.includes('option') || category.includes('perp');
  const isBasis = category.includes('basis');
  const isAggregator = category.includes('aggregator');
  const isRisk = category.includes('risk');
  const isCapitalAllocator = category.includes('capital allocator') || category.includes('onchain capital');

  let deployAmount: number;
  if (tvl >= 500_000_000) deployAmount = 2000;
  else if (tvl >= 100_000_000) deployAmount = 1000;
  else if (tvl >= 25_000_000) deployAmount = 500;
  else deployAmount = 200;

  const setupBridgeNeeded = false;
  addStep(
    `Setup: buy funds on ${primaryChain} (no bridge needed, funds already on ${primaryChain}), cost $${getGasCost(primaryChain).toFixed(2)} gas`,
    primaryChain,
    2,
    0.5,
    setupBridgeNeeded
  );

  if (isDex) {
    addStep(
      `Core: swap tokens + add liquidity to a pool on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 3).toFixed(2)}`,
      primaryChain,
      3,
      1,
      false
    );
    addStep(
      `Repeat: compound LP rewards weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isLending) {
    addStep(
      `Core: supply collateral + borrow against it on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 3).toFixed(2)}`,
      primaryChain,
      3,
      1,
      false
    );
    addStep(
      `Repeat: manage borrow position weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isYield || isAggregator) {
    addStep(
      `Core: deposit into ${protocol.name} vault on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)}`,
      primaryChain,
      2,
      1,
      false
    );
    addStep(
      `Repeat: compound yields weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isRWA) {
    addStep(
      `Core: mint + hold tokenised RWA asset on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)}`,
      primaryChain,
      2,
      1,
      false
    );
    addStep(
      `Repeat: monitor position + rebalance monthly for 2 months on ${primaryChain}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)} total, ~0.5h/month`,
      primaryChain,
      2,
      1,
      false
    );
  } else if (isCDP) {
    addStep(
      `Core: open CDP + mint stablecoin against collateral on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 3).toFixed(2)}`,
      primaryChain,
      3,
      1,
      false
    );
    addStep(
      `Repeat: manage collateral ratio weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isDerivatives) {
    addStep(
      `Core: open small hedged position on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 3).toFixed(2)}`,
      primaryChain,
      3,
      1,
      false
    );
    addStep(
      `Repeat: adjust hedge weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isBasis) {
    addStep(
      `Core: enter basis trade (long spot + short perp) on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 3).toFixed(2)}`,
      primaryChain,
      3,
      1,
      false
    );
    addStep(
      `Repeat: roll funding leg weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isRisk) {
    addStep(
      `Core: allocate to curated vaults + underwrite risk on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)}`,
      primaryChain,
      2,
      1,
      false
    );
    addStep(
      `Repeat: review vault allocation + rebalance weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else if (isCapitalAllocator) {
    addStep(
      `Core: deposit + allocate across strategies on ${protocol.name} on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)}`,
      primaryChain,
      2,
      1,
      false
    );
    addStep(
      `Repeat: rebalance strategy weights weekly for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  } else {
    addStep(
      `Core: use ${protocol.name} core function on ${primaryChain}, deploy $${deployAmount}, gas $${(getGasCost(primaryChain) * 2).toFixed(2)}`,
      primaryChain,
      2,
      1,
      false
    );
    addStep(
      `Repeat: weekly check-in + interact for 8 weeks on ${primaryChain}, gas $${(getGasCost(primaryChain) * 8).toFixed(2)} total, ~0.5h/week`,
      primaryChain,
      8,
      4,
      false
    );
  }

  if (protocol.chains.length > 1 && steps.length < 5) {
    const secondChain = protocol.chains[1];
    addStep(
      `Second surface: bridge to ${secondChain} (~$5 bridge fee) + repeat core action on ${protocol.name}, deploy $${deployAmount}, gas $${(getGasCost(secondChain) * 3).toFixed(2)}`,
      secondChain,
      3,
      1,
      true
    );
  }

  addStep(
    `Exit: keep receipts, track points/volume, plan exit on ${primaryChain}, gas $${getGasCost(primaryChain).toFixed(2)}`,
    primaryChain,
    1,
    0.5,
    false
  );

  return steps.slice(0, 6);
}

function computeModel(snapshot: Snapshot): RadarPayload {
  const protocols = snapshot.protocols;
  const asOf = snapshot.as_of;
  const floorUsd = snapshot.floor_usd;

  const comps = protocols.filter(p => p.mcap_usd !== null && p.mcap_usd > 0 && p.gecko_id !== null && p.symbol !== null);
  const globalRatios = comps.map(p => p.mcap_usd! / p.tvl_usd).filter(r => r > 0);
  const globalMedian = median(globalRatios);
  const globalP25 = quantile(globalRatios, 0.25);
  const globalP75 = quantile(globalRatios, 0.75);

  const categoryMap = new Map<string, Protocol[]>();
  for (const p of comps) {
    const cat = p.category ?? 'Unknown';
    if (!categoryMap.has(cat)) categoryMap.set(cat, []);
    categoryMap.get(cat)!.push(p);
  }

  const ratioInfos: RatioInfo[] = [];
  const ratioLookup = new Map<string, RatioInfo>();

  for (const [cat, catComps] of categoryMap) {
    const n = catComps.length;
    const catRatios = catComps.map(p => p.mcap_usd! / p.tvl_usd).filter(r => r > 0);
    const catMedian = median(catRatios);
    const catP25 = quantile(catRatios, 0.25);
    const catP75 = quantile(catRatios, 0.75);

    let shrunk: number;
    let p25: number;
    let p75: number;
    if (n >= 3) {
      shrunk = Math.exp((n * Math.log(catMedian) + SHRINKAGE_K * Math.log(globalMedian)) / (n + SHRINKAGE_K));
      p25 = catP25;
      p75 = catP75;
    } else {
      shrunk = globalMedian;
      p25 = globalP25;
      p75 = globalP75;
    }

    const info: RatioInfo = {
      category: cat,
      n,
      median: catMedian,
      p25,
      p75,
      shrunk,
    };
    ratioInfos.push(info);
    ratioLookup.set(cat, info);
  }

  ratioInfos.sort((a, b) => a.category.localeCompare(b.category));

  const globalRatio: GlobalRatio = {
    median: globalMedian,
    p25: globalP25,
    p75: globalP75,
    n: comps.length,
  };

  const tokenBearerByBucket = new Map<string, { token: number; total: number }>();

  for (const p of protocols) {
    const age = getAgeYears(p.listed_at);
    const band = p.listed_at === null ? 'unknown' : getAgeBand(age);
    const cat = p.category ?? 'Unknown';
    const hasToken = p.gecko_id !== null || p.symbol !== null;
    const key = `${cat}|${band}`;
    const bucket = tokenBearerByBucket.get(key) ?? { token: 0, total: 0 };
    bucket.total++;
    if (hasToken) bucket.token++;
    tokenBearerByBucket.set(key, bucket);
  }

  const tokenBearerByCat = new Map<string, { token: number; total: number }>();
  const tokenBearerByBand = new Map<string, { token: number; total: number }>();
  let globalToken = 0;
  let globalTotal = 0;

  for (const p of protocols) {
    const hasToken = p.gecko_id !== null || p.symbol !== null;
    const cat = p.category ?? 'Unknown';
    const age = getAgeYears(p.listed_at);
    const band = p.listed_at === null ? 'unknown' : getAgeBand(age);

    const catBucket = tokenBearerByCat.get(cat) ?? { token: 0, total: 0 };
    catBucket.total++;
    if (hasToken) catBucket.token++;
    tokenBearerByCat.set(cat, catBucket);

    const bandBucket = tokenBearerByBand.get(band) ?? { token: 0, total: 0 };
    bandBucket.total++;
    if (hasToken) bandBucket.token++;
    tokenBearerByBand.set(band, bandBucket);

    globalTotal++;
    if (hasToken) globalToken++;
  }

  const globalShare = globalTotal > 0 ? globalToken / globalTotal : 0;

  function getOdds(category: string, listedAt: string | null): { low: number; mid: number; high: number } {
    const age = getAgeYears(listedAt);
    const band = listedAt === null ? 'unknown' : getAgeBand(age);
    const key = `${category}|${band}`;
    let bucket = tokenBearerByBucket.get(key);

    if (!bucket || bucket.total < 5) {
      const catBucket = tokenBearerByCat.get(category);
      if (catBucket && catBucket.total >= 5) {
        bucket = catBucket;
      } else {
        const bandBucket = tokenBearerByBand.get(band);
        if (bandBucket && bandBucket.total >= 5) {
          bucket = bandBucket;
        } else {
          bucket = { token: globalToken, total: globalTotal };
        }
      }
    }

    if (!bucket || bucket.total === 0) {
      const [low, high] = wilsonInterval(globalShare, globalTotal);
      const mid = Math.max(low, Math.min(high, globalShare));
      return { low, mid, high };
    }

    const p = bucket.token / bucket.total;
    const [low, high] = wilsonInterval(p, bucket.total);
    const mid = Math.max(low, Math.min(high, p));
    return { low, mid, high };
  }

  const preTokenBelowFloor = protocols.filter(p =>
    p.mcap_usd === null && p.gecko_id === null && p.symbol === null && p.tvl_usd < floorUsd
  );

  const watchlistSet = new Set(snapshot.watchlist);
  const watchlist = protocols.filter(p => watchlistSet.has(p.slug));

  function isExcluded(p: Protocol): { excluded: boolean; reason?: string } {
    if (EXCLUDED_CATEGORIES.has(p.category)) {
      return { excluded: true, reason: 'category' };
    }
    if (VERSION_REGEX.test(p.name)) {
      return { excluded: true, reason: 'versioned' };
    }
    if (WRAPPED_REGEX.test(p.name)) {
      return { excluded: true, reason: 'wrapped' };
    }
    for (const prefix of EXCHANGE_PREFIXES) {
      if (p.name.startsWith(prefix + ' ')) {
        return { excluded: true, reason: 'category' };
      }
    }
    return { excluded: false };
  }

  const eligibleBelowFloor = preTokenBelowFloor.filter(p => !isExcluded(p).excluded);
  const excludedBelowFloor = preTokenBelowFloor.filter(p => isExcluded(p).excluded);

  const excludedReasons = { category: 0, versioned: 0, wrapped: 0 };
  for (const p of excludedBelowFloor) {
    const { reason } = isExcluded(p);
    if (reason === 'category') excludedReasons.category++;
    else if (reason === 'versioned') excludedReasons.versioned++;
    else if (reason === 'wrapped') excludedReasons.wrapped++;
  }

  const aboveFloorNotWatchlist = protocols.filter(p =>
    p.mcap_usd === null && p.gecko_id === null && p.symbol === null && p.tvl_usd >= floorUsd
  ).filter(p => !watchlist.some(w => w.slug === p.slug));

  const tokenBearing = protocols.filter(p => p.gecko_id !== null || p.symbol !== null);

  const allRows: Protocol[] = [...watchlist, ...eligibleBelowFloor];

  const rowsWithModel: BoardRow[] = [];

  for (const p of allRows) {
    const ratioInfo = ratioLookup.get(p.category) ?? { shrunk: globalMedian, p25: globalP25, p75: globalP75 };
    const ratioUsed = ratioInfo.shrunk;

    const g = p.change_7d ?? 0;
    const clampedG = Math.max(-50, Math.min(100, g));
    const growthMult = 1 + GROWTH_WEIGHT * clampedG / 100;

    const ageYears = getAgeYears(p.listed_at);
    const maturityMult = Math.min(1 + MATURITY_SLOPE * ageYears, MATURITY_CAP);

    const impliedBase = Math.round(p.tvl_usd * ratioUsed * growthMult * maturityMult);
    const impliedLow = Math.round(p.tvl_usd * ratioInfo.p25 * growthMult * maturityMult);
    const impliedHigh = Math.round(p.tvl_usd * ratioInfo.p75 * growthMult * maturityMult);

    let finalBase = Math.max(1, impliedBase);
    if (finalBase < impliedLow) finalBase = impliedLow;
    if (finalBase > impliedHigh) finalBase = impliedHigh;

    const odds = getOdds(p.category, p.listed_at);

    const farmSteps = generateFarmSteps(p, finalBase);
    const farmCostUsd = farmSteps.reduce((sum, s) => sum + s.cost_usd, 0);
    const farmHours = farmSteps.reduce((sum, s) => sum + s.hours, 0);

    const expected = finalBase * odds.mid * HAIRCUT;
    const net = expected - farmCostUsd;
    const usdPerHour = farmHours > 0 ? net / farmHours : 0;

    const isWatchlist = watchlistSet.has(p.slug);
    rowsWithModel.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: finalBase,
      implied_low_usd: impliedLow,
      implied_high_usd: impliedHigh,
      tvl_usd: p.tvl_usd,
      category: p.category,
      chains: p.chains,
      change_7d: g,
      age_years: Math.round(ageYears * 100) / 100,
      growth_mult: Math.round(growthMult * 10000) / 10000,
      maturity_mult: Math.round(maturityMult * 10000) / 10000,
      ratio_used: Math.round(ratioUsed * 10000) / 10000,
      odds_low: Math.round(odds.low * 10000) / 10000,
      odds_mid: Math.round(odds.mid * 10000) / 10000,
      odds_high: Math.round(odds.high * 10000) / 10000,
      farm_steps: farmSteps.map(s => s.description),
      farm_cost_usd: Math.round(farmCostUsd * 100) / 100,
      farm_hours: Math.round(farmHours * 100) / 100,
      usd_per_hour: Math.round(usdPerHour * 100) / 100,
      watchlist: isWatchlist,
      coverage_note: isWatchlist ? 'watchlist' : 'below-floor',
    });
  }

  rowsWithModel.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  for (let i = 0; i < rowsWithModel.length; i++) {
    rowsWithModel[i].rank = i + 1;
  }

  const walkForward = computeWalkForwardTest(comps);
  const leaveOneOut = computeLeaveOneOutTest(comps);

  const coverage: Coverage = {
    total: protocols.length,
    watchlist: watchlist.length,
    below_floor_authentic: eligibleBelowFloor.length,
    below_floor_excluded: excludedBelowFloor.length,
    above_floor_excluded: aboveFloorNotWatchlist.length,
    token_bearing: tokenBearing.length,
    excluded_reasons: excludedReasons,
  };

  const payload: RadarPayload = {
    meta: {
      title: 'Launch Radar v5',
      as_of: asOf,
      source: snapshot.source,
      floor_usd: floorUsd,
      n_protocols: protocols.length,
      n_watchlist: watchlist.length,
      n_rows: rowsWithModel.length,
      generated_from: `snapshot as_of ${asOf}`,
      haircut: HAIRCUT,
      model: {
        formula: 'implied = TVL * ratio_c * (1 + 0.10 * clamp(change_7d, -50, 100)/100) * min(1 + 0.20 * age, 1.60); expected = implied * odds_mid * 0.10 * (1/5000)',
        growth_weight: GROWTH_WEIGHT,
        maturity_slope: MATURITY_SLOPE,
        maturity_cap: MATURITY_CAP,
        shrinkage_k: SHRINKAGE_K,
        default_age_years: DEFAULT_AGE_YEARS,
      },
    },
    ratios: ratioInfos,
    global_ratio: globalRatio,
    tests: {
      walk_forward: walkForward,
      leave_one_out: leaveOneOut,
    },
    coverage,
    rows: rowsWithModel,
  };

  return payload;
}

function predictMcap(p: Protocol, ratioLookup: Map<string, RatioInfo>, globalMedian: number, globalP25: number, globalP75: number): number {
  const ratioInfo = ratioLookup.get(p.category) ?? { shrunk: globalMedian, p25: globalP25, p75: globalP75 };
  const ratioUsed = ratioInfo.shrunk;

  const g = p.change_7d ?? 0;
  const clampedG = Math.max(-50, Math.min(100, g));
  const growthMult = 1 + GROWTH_WEIGHT * clampedG / 100;

  const ageYears = getAgeYears(p.listed_at);
  const maturityMult = Math.min(1 + MATURITY_SLOPE * ageYears, MATURITY_CAP);

  return p.tvl_usd * ratioUsed * growthMult * maturityMult;
}

function predictMcapBaseline(p: Protocol, globalMedian: number): number {
  return p.tvl_usd * globalMedian;
}

function predictMcapRatioOnly(p: Protocol, ratioLookup: Map<string, RatioInfo>, globalMedian: number, globalP25: number, globalP75: number): number {
  const ratioInfo = ratioLookup.get(p.category) ?? { shrunk: globalMedian, p25: globalP25, p75: globalP75 };
  return p.tvl_usd * ratioInfo.shrunk;
}

function predictMcapRatioGrowth(p: Protocol, ratioLookup: Map<string, RatioInfo>, globalMedian: number, globalP25: number, globalP75: number): number {
  const ratioInfo = ratioLookup.get(p.category) ?? { shrunk: globalMedian, p25: globalP25, p75: globalP75 };
  const g = p.change_7d ?? 0;
  const clampedG = Math.max(-50, Math.min(100, g));
  const growthMult = 1 + GROWTH_WEIGHT * clampedG / 100;
  return p.tvl_usd * ratioInfo.shrunk * growthMult;
}

function predictMcapRatioMaturity(p: Protocol, ratioLookup: Map<string, RatioInfo>, globalMedian: number, globalP25: number, globalP75: number): number {
  const ratioInfo = ratioLookup.get(p.category) ?? { shrunk: globalMedian, p25: globalP25, p75: globalP75 };
  const ageYears = getAgeYears(p.listed_at);
  const maturityMult = Math.min(1 + MATURITY_SLOPE * ageYears, MATURITY_CAP);
  return p.tvl_usd * ratioInfo.shrunk * maturityMult;
}

function computeMetrics(actual: number[], predicted: number[]): TestResult {
  const n = actual.length;
  const logErrors = new Array(n);
  for (let i = 0; i < n; i++) {
    logErrors[i] = Math.abs(Math.log(actual[i] / predicted[i]));
  }
  const sorted = [...logErrors].sort((a, b) => a - b);
  const med = sorted[Math.floor(n / 2)];
  const mean = logErrors.reduce((a, b) => a + b, 0) / n;
  const spearman = spearmanRankCorrelation(actual, predicted);
  return { med, mean, spearman };
}

function buildRatioLookup(trainComps: Protocol[]): { lookup: Map<string, RatioInfo>; globalMedian: number; globalP25: number; globalP75: number } {
  const trainRatios = trainComps.map(p => p.mcap_usd! / p.tvl_usd).filter(r => r > 0);
  const globalMedian = median(trainRatios);
  const globalP25 = quantile(trainRatios, 0.25);
  const globalP75 = quantile(trainRatios, 0.75);

  const catMap = new Map<string, Protocol[]>();
  for (const p of trainComps) {
    const cat = p.category ?? 'Unknown';
    if (!catMap.has(cat)) catMap.set(cat, []);
    catMap.get(cat)!.push(p);
  }

  const lookup = new Map<string, RatioInfo>();
  for (const [cat, catComps] of catMap) {
    const n = catComps.length;
    const catRatios = catComps.map(p => p.mcap_usd! / p.tvl_usd).filter(r => r > 0);
    const catMedian = median(catRatios);
    const catP25 = quantile(catRatios, 0.25);
    const catP75 = quantile(catRatios, 0.75);

    let shrunk: number;
    let p25: number;
    let p75: number;
    if (n >= 3) {
      shrunk = Math.exp((n * Math.log(catMedian) + SHRINKAGE_K * Math.log(globalMedian)) / (n + SHRINKAGE_K));
      p25 = catP25;
      p75 = catP75;
    } else {
      shrunk = globalMedian;
      p25 = globalP25;
      p75 = globalP75;
    }
    lookup.set(cat, { category: cat, n, median: catMedian, p25, p75, shrunk });
  }

  return { lookup, globalMedian, globalP25, globalP75 };
}

function computeWalkForwardTest(comps: Protocol[]): WalkForwardTest {
  const cutDate = new Date('2024-01-01T00:00:00Z');
  const train = comps.filter(p => p.listed_at !== null && new Date(p.listed_at + 'T00:00:00Z') <= cutDate);
  const test = comps.filter(p => p.listed_at !== null && new Date(p.listed_at + 'T00:00:00Z') > cutDate);

  const { lookup, globalMedian, globalP25, globalP75 } = buildRatioLookup(train);

  const actual = test.map(p => p.mcap_usd!);
  const predFull = test.map(p => predictMcap(p, lookup, globalMedian, globalP25, globalP75));
  const predBaseline = test.map(p => predictMcapBaseline(p, globalMedian));
  const predRatioOnly = test.map(p => predictMcapRatioOnly(p, lookup, globalMedian, globalP25, globalP75));
  const predRatioGrowth = test.map(p => predictMcapRatioGrowth(p, lookup, globalMedian, globalP25, globalP75));
  const predRatioMaturity = test.map(p => predictMcapRatioMaturity(p, lookup, globalMedian, globalP25, globalP75));

  const baseline = computeMetrics(actual, predBaseline);
  const full = computeMetrics(actual, predFull);
  const ablation = [
    { name: 'ratio-only', ...computeMetrics(actual, predRatioOnly) },
    { name: 'ratio+growth', ...computeMetrics(actual, predRatioGrowth) },
    { name: 'ratio+maturity', ...computeMetrics(actual, predRatioMaturity) },
    { name: 'FULL', ...full },
  ];

  return {
    train_n: train.length,
    test_n: test.length,
    cut: '2024-01-01',
    baseline,
    full,
    ablation,
    lift_med: baseline.med / full.med,
    lift_mean: baseline.mean / full.mean,
  };
}

function computeLeaveOneOutTest(comps: Protocol[]): LeaveOneOutTest {
  const n = comps.length;
  const actual: number[] = [];
  const predFull: number[] = [];
  const predBaseline: number[] = [];

  for (let i = 0; i < n; i++) {
    const testP = comps[i];
    const train = comps.filter((_, j) => j !== i);
    const { lookup, globalMedian, globalP25, globalP75 } = buildRatioLookup(train);

    actual.push(testP.mcap_usd!);
    predFull.push(predictMcap(testP, lookup, globalMedian, globalP25, globalP75));
    predBaseline.push(predictMcapBaseline(testP, globalMedian));
  }

  const baseline = computeMetrics(actual, predBaseline);
  const full = computeMetrics(actual, predFull);

  return {
    n,
    baseline,
    full,
    lift_med: baseline.med / full.med,
    lift_mean: baseline.mean / full.mean,
  };
}

export function validateBoard(board: BoardRow[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];

  const watchlistRows = board.filter(r => r.watchlist);
  if (watchlistRows.length !== 40) {
    errors.push(`Expected 40 watchlist rows, got ${watchlistRows.length}`);
  }

  const ranks = board.map(r => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) {
      errors.push(`Ranks not 1..N: missing or duplicate at position ${i + 1}`);
      break;
    }
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) {
      errors.push(`implied_value_usd not non-increasing at rank ${board[i].rank}`);
      break;
    }
  }

  const slugs = new Set<string>();
  for (const row of board) {
    if (slugs.has(row.slug)) {
      errors.push(`Duplicate slug: ${row.slug}`);
      break;
    }
    slugs.add(row.slug);
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      errors.push(`Row ${row.slug} has ${row.farm_steps.length} farm steps, expected 3-12`);
      break;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        errors.push(`Row ${row.slug} step length ${trimmed.length} out of range 20-600`);
        break;
      }
    }
  }

  const allEqual = board.every(r => r.implied_value_usd === board[0].implied_value_usd);
  if (allEqual && board.length > 1) {
    errors.push('All implied values are equal');
  }

  return { ok: errors.length === 0, errors };
}

export function buildData(snapshot: Snapshot): RadarPayload {
  return computeModel(snapshot);
}