// Token Launch Radar — entry program.
//
// Reads the sealed DefiLlama snapshot, values every protocol that records
// no token (outside wrapped / bridged / exchange categories) with one
// transparent formula, adds a small cohort of already-launched protocols
// as calibration comparators, and writes board.json, the dashboard with
// its data file, the screenshots, and dossier.json into the output dir.
//
// The implied value is this entry's own claim about what a token would be
// worth if the protocol's record stayed as it is. It is not a prediction
// that a token will be issued, and "no token recorded" means exactly
// that: the snapshot's record carries no token for the protocol.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

type Protocol = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
};

type Snapshot = {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
};

const here = dirname(fileURLToPath(import.meta.url));

// ------------------------------------------------------------------ model
//
// implied = TVL x category multiple x momentum x breadth x age x watchlist
//
// Category multiples are the model's prior for how much equity-like value
// a dollar of TVL supports in that business: fee-earning venues (DEXs,
// derivatives, chains) capitalise higher than pass-through vaults and
// RWA wrappers, whose TVL mostly belongs to depositors. Every factor is
// capped, so no single input can produce an absurd claim, and the final
// ratio to TVL is clamped to [0.15, 1.80].

const CATEGORY_MULTIPLE: Record<string, number> = {
  'Chain': 1.15, 'Derivatives': 1.05, 'Dexs': 0.9, 'Synthetics': 0.9,
  'Options': 0.9, 'Prediction Market': 0.95, 'Launchpad': 0.85,
  'Privacy': 0.8, 'AI Agents': 0.8, 'Decentralized AI': 0.8,
  'Lending': 0.7, 'Uncollateralized Lending': 0.7, 'CDP': 0.62,
  'Liquidity Manager': 0.65, 'Collateral Markets': 0.65,
  'Collateral Management': 0.6, 'Basis Trading': 0.6, 'Indexes': 0.6,
  'Restaking': 0.55, 'Risk Curators': 0.55, 'Yield': 0.52,
  'Yield Aggregator': 0.52, 'Onchain Capital Allocator': 0.55,
  'Farm': 0.5, 'Leveraged Farming': 0.5, 'Governance Incentives': 0.5,
  'Token Locker': 0.5, 'Insurance': 0.55, 'Payments': 0.6,
  'CeDeFi': 0.5, 'Staking Pool': 0.45, 'RWA': 0.42,
  'Stablecoin Wrapper': 0.4, 'Dual-Token Stablecoin': 0.45,
  'Stablecoin Issuer': 0.45, 'CDP Manager': 0.5, 'Options Vault': 0.55,
  'Crypto Card Issuer': 0.5, 'NFT Marketplace': 0.55,
  'Anchor BTC': 0.4, 'Decentralized BTC': 0.45,
  'Interest Rate Derivatives': 0.7, 'DOR': 0.5,
};
const DEFAULT_MULTIPLE = 0.55;

// Categories whose TVL is somebody else's asset in transit or custody.
// A radar for unlaunched tokens gains nothing from ranking them, so they
// are left off the board entirely (the watchlist rule excludes them too).
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function ageYears(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const days = (Date.parse(asOf) - Date.parse(listedAt)) / 86400000;
  return Number.isFinite(days) ? Math.max(0, days / 365.25) : null;
}

type Factors = {
  category: number; momentum: number; breadth: number; age: number;
  watchlist: number; ratio: number;
};

function valueOf(p: Protocol, asOf: string, onWatchlist: boolean) {
  const category = CATEGORY_MULTIPLE[p.category ?? ''] ?? DEFAULT_MULTIPLE;
  // 7-day TVL change, damped: +40% in a week lifts value by 24%, a -30%
  // slide cuts it by 18%. Unreported momentum is neutral, never assumed.
  const momentum = p.change_7d === null
    ? 1
    : 1 + clamp(p.change_7d, -30, 40) * 0.006;
  // Each extra chain is distribution a launch can inherit: +2% a chain,
  // capped at twelve extra chains.
  const breadth = 1 + Math.min(Math.max(p.chains.length - 1, 0), 12) * 0.02;
  // Surviving without a token is evidence, up to a point: a protocol
  // tracked for three years gets full age credit, a new listing starts
  // at 0.85, and an unknown listing date sits in between.
  const years = ageYears(p.listed_at, asOf);
  const age = years === null ? 0.95 : 0.85 + Math.min(years, 3) * 0.1;
  // The house watchlist already screened for size and independence.
  const watchlist = onWatchlist ? 1.08 : 1;
  const raw = category * momentum * breadth * age * watchlist;
  const ratio = clamp(raw, 0.15, 1.8);
  const implied = Math.max(1000, Math.round(p.tvl_usd * ratio));
  const factors: Factors = { category, momentum, breadth, age, watchlist, ratio };
  return { implied, factors, years };
}

// A 0-100 "radar score" for scanning: mostly size, then momentum and
// breadth. It never changes the rank, which follows implied value.
function radarScore(p: Protocol, onWatchlist: boolean): number {
  const size = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.8, 0, 1) * 62;
  const move = p.change_7d === null ? 8 : clamp(10 + p.change_7d * 0.55, 0, 20);
  const spread = Math.min(p.chains.length, 10) * 1.1;
  const bonus = onWatchlist ? 7 : 0;
  return Math.round(clamp(size + move + spread + bonus, 1, 99));
}

// -------------------------------------------------------------- farm plan
//
// Six concrete steps per protocol, written from its category, chains,
// size and momentum. Sizes are starting tickets a reader can scale, with
// the cost and time each step takes; nothing promises an airdrop.

const money = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B`
  : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M`
  : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K`
  : `$${Math.round(n)}`;

function ticketFor(tvl: number): number {
  // A starting position that is meaningful to the protocol without being
  // a whale ticket: roughly one hundred-thousandth of TVL, floored and
  // capped, rounded to a clean number.
  const raw = clamp(tvl / 100000, 100, 10000);
  const step = raw >= 2000 ? 500 : raw >= 500 ? 100 : 50;
  return Math.round(raw / step) * step;
}

const CATEGORY_ACTION: Record<string, string> = {
  'Dexs': 'swap a major pair both ways, then add liquidity to a top pool and leave it earning fees',
  'Lending': 'supply a blue-chip asset, borrow a small amount against it, and repay part of it a week later',
  'Derivatives': 'open a small, fully-collateralised position, hold it overnight, and close it in two tranches',
  'Yield': 'deposit into a flagship vault and let the position compound instead of claiming rewards weekly',
  'Yield Aggregator': 'deposit into a flagship vault and let the position compound instead of claiming rewards weekly',
  'Risk Curators': 'allocate to one of its curated vaults and keep the deposit through a full rebalancing cycle',
  'Onchain Capital Allocator': 'deposit into a flagship vault and stay through at least one strategy rotation',
  'RWA': 'buy a small position in its tokenised asset and hold it through a distribution or NAV update',
  'CDP': 'mint a modest amount of its stablecoin against collateral and keep the position safely over-collateralised',
  'Basis Trading': 'deposit into its market-neutral strategy and leave the position on through a funding-rate swing',
  'Restaking': 'restake a small amount through its operator set and delegate rather than leaving the balance idle',
  'Chain': 'bridge a small amount in, make a few native transactions, and deploy or use one flagship app',
  'Prediction Market': 'trade two or three liquid markets with small size and hold one position to resolution',
  'Insurance': 'buy a small cover policy or stake into its underwriting pool for one full policy period',
  'Payments': 'make several real payments through it over a fortnight rather than one test transfer',
  'Launchpad': 'join one sale or staking tier with a small ticket and complete its identity or lockup steps',
  'Liquidity Manager': 'deposit into a managed concentrated-liquidity vault and leave it through a rebalance',
  'Farm': 'stake in a main farm and compound rewards back in instead of harvesting to sell',
  'Leveraged Farming': 'open a low-leverage farming position and keep the health factor comfortably above liquidation',
  'Options': 'buy or sell one small, near-the-money option and hold it to expiry or close it late',
  'Options Vault': 'deposit into a flagship options vault for at least two weekly expiries',
  'Synthetics': 'mint or trade a small synthetic position and keep collateral topped up for a month',
  'Privacy': 'make a few shielded transactions of ordinary size spread over several days',
  'Staking Pool': 'stake through its pool and leave the delegation in place for a full reward epoch',
  'Indexes': 'buy a small basket position and hold it through a rebalance',
  'Governance Incentives': 'vote or delegate in one governance round and keep the position through the vote',
  'Token Locker': 'lock a small amount for a medium term rather than the shortest option on offer',
  'CeDeFi': 'complete its onboarding, deposit a small amount, and use one yield or trading product for a month',
  'Stablecoin Wrapper': 'wrap a small stablecoin balance and use the wrapped asset in one partner venue',
  'Dual-Token Stablecoin': 'mint or hold both sides of its stablecoin system in small size for a month',
  'Stablecoin Issuer': 'hold and transact its stablecoin regularly instead of parking a static balance',
  'Collateral Markets': 'post collateral and take a small position in one of its markets for a full epoch',
  'Collateral Management': 'post collateral through its manager and keep one position open for a full epoch',
  'Uncollateralized Lending': 'lend a small amount to a rated borrower and let the loan run to term',
  'AI Agents': 'use its agent product weekly and keep any credits or stake balance topped up',
  'Decentralized AI': 'stake or run a small node or worker and keep it online consistently',
  'Crypto Card Issuer': 'order the card, load a small balance, and make several ordinary purchases',
  'NFT Marketplace': 'list and buy small items across a few collections rather than wash-trading one floor',
  'Anchor BTC': 'mint a small amount of its BTC asset and use it in one lending or liquidity venue',
  'Decentralized BTC': 'mint a small amount of its BTC asset and use it in one lending or liquidity venue',
  'Interest Rate Derivatives': 'take a small fixed-rate position and hold it through a rate reset',
  'CDP Manager': 'open a managed vault position and let it run through one stability-fee change',
  'DOR': 'contribute data or stake through its oracle network for a full reporting period',
};

function farmSteps(p: Protocol, onWatchlist: boolean, launched: boolean): string[] {
  const cat = p.category ?? 'DeFi';
  const chain = p.chains[0] ?? 'its home chain';
  const second = p.chains[1];
  const ticket = ticketFor(p.tvl_usd);
  const action = CATEGORY_ACTION[cat]
    ?? 'use its flagship product with a small position and keep that position open';
  const move = p.change_7d === null
    ? 'its 7-day TVL change is unreported, so size the first ticket at the low end'
    : p.change_7d >= 5
      ? `TVL is up ${p.change_7d.toFixed(1)}% in 7 days, so enter in two tranches rather than chasing the inflow`
      : p.change_7d <= -5
        ? `TVL is down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days, so start half-size and add only if outflows settle`
        : `TVL moved ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in 7 days, a steady tape for a first position`;
  const status = launched
    ? `${p.name} already records a token${p.symbol ? ` (${p.symbol})` : ''}, so treat this as farming live incentives, not a launch`
    : `no token is recorded for ${p.name} in the snapshot, which is not proof none exists — check its official channels before sizing up`;
  const steps = [
    `Verify ${p.name} from its official site and docs (never a search ad), confirm the ${cat} contracts on ${chain}, and bookmark the app. Cost: gas only. Time: 15 minutes.`,
    `Fund a fresh wallet on ${chain} with about ${money(ticket)} plus a gas buffer, then ${action}. Cost: roughly ${money(ticket)} at risk. Time: 30 minutes.`,
    `Hold the position for 60-90 days and use the product weekly; ${move}. Cost: ongoing gas, a few dollars a month. Time: 10 minutes a week.`,
    second
      ? `Repeat a smaller ${money(Math.max(50, ticket / 2))} position on ${second}, its second chain, so activity is not single-chain if eligibility is ever measured per network. Cost: ${money(Math.max(50, ticket / 2))}. Time: 20 minutes.`
      : `Add a second product surface on ${chain} (a different pool, vault or market) with ${money(Math.max(50, ticket / 2))}, so the wallet shows breadth, not one deposit. Cost: ${money(Math.max(50, ticket / 2))}. Time: 20 minutes.`,
    `Track ${p.name} weekly: TVL against today's ${money(p.tvl_usd)}, any points or season programme, and governance or foundation posts. Note: ${status}. Time: 5 minutes a week.`,
    onWatchlist
      ? `Review at day 90: it sits on the house watchlist at ${money(p.tvl_usd)} TVL, so if TVL and usage held up, consider doubling the ticket; if either fell by a third, exit and redeploy. Time: 15 minutes.`
      : `Review at day 90: if ${p.name}'s TVL held near ${money(p.tvl_usd)} and usage grew, consider doubling the ticket; if TVL fell by a third, exit and redeploy elsewhere. Time: 15 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + '...' : s));
}

// ------------------------------------------------------------------- main

function pickInput(): string {
  const flag = process.argv.indexOf('--input');
  const candidates = [
    flag >= 0 ? process.argv[flag + 1] : '',
    '/input/snapshot.json',
    join(here, 'input', 'snapshot.json'),
    join(here, '..', 'input', 'snapshot.json'),
  ].filter(Boolean);
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`snapshot not found; tried ${candidates.join(', ')}`);
  return found;
}

function pickOutput(): string {
  if (process.env.MAKEFUN_OUTPUT_DIR) return process.env.MAKEFUN_OUTPUT_DIR;
  return existsSync('/output') ? '/output' : join(here, 'out');
}

const snapshot = JSON.parse(readFileSync(pickInput(), 'utf8')) as Snapshot;
const watch = new Set(snapshot.watchlist);
const asOf = snapshot.as_of;

const recordsNoToken = (p: Protocol) => p.gecko_id === null && p.symbol === null;
const boardable = (p: Protocol) => !EXCLUDED_CATEGORIES.has(p.category ?? '');

// The radar proper: every protocol that records no token and is not a
// wrapped, bridged or exchange product. The watchlist is a subset of it.
const radar = snapshot.protocols.filter((p) => recordsNoToken(p) && boardable(p));

// Calibration cohort: 27 protocols whose token already trades, spread
// evenly across the recorded market-cap range. Giants are kept out
// (market cap and TVL both capped, and the two within 20x of each
// other) so the cohort calibrates the model instead of swamping it;
// each is valued by the same formula, for comparison with its cap.
const launchedPool = snapshot.protocols
  .filter((p) => !recordsNoToken(p) && boardable(p) && (p.mcap_usd ?? 0) > 0
    && (p.mcap_usd ?? 0) <= 3e9 && p.tvl_usd <= 1.5e9
    && (p.mcap_usd ?? 0) / p.tvl_usd >= 0.05 && (p.mcap_usd ?? 0) / p.tvl_usd <= 5)
  .sort((a, b) => (a.mcap_usd ?? 0) - (b.mcap_usd ?? 0) || a.slug.localeCompare(b.slug));
const comparators: Protocol[] = [];
for (let i = 0; i < 27 && launchedPool.length > 0; i++) {
  const idx = Math.floor((i + 0.5) * launchedPool.length / 27);
  const pick = launchedPool[Math.min(idx, launchedPool.length - 1)];
  if (!comparators.some((c) => c.slug === pick.slug)) comparators.push(pick);
}

type Row = {
  p: Protocol; launched: boolean; onWatchlist: boolean;
  implied: number; factors: Factors; years: number | null; score: number;
};

const rows: Row[] = [
  ...radar.map((p) => ({ p, launched: false })),
  ...comparators.map((p) => ({ p, launched: true })),
].map(({ p, launched }) => {
  const onWatchlist = watch.has(p.slug);
  const { implied, factors, years } = valueOf(p, asOf, onWatchlist);
  return { p, launched, onWatchlist, implied, factors, years, score: radarScore(p, onWatchlist) };
}).sort((a, b) => b.implied - a.implied || a.p.slug.localeCompare(b.p.slug));

const board = {
  title: 'Token Launch Radar',
  as_of: asOf,
  source: snapshot.source,
  note: 'Implied value is this entry\'s model claim if the record stayed as it is; '
    + '"no token recorded" describes the snapshot record, not proof that no token exists. '
    + 'Rows flagged launched already record a token and are calibration comparators.',
  model: 'implied = TVL x category multiple x momentum x breadth x age x watchlist, ratio clamped to [0.15, 1.80]',
  rows: rows.map((r, i) => ({
    rank: i + 1,
    slug: r.p.slug,
    name: r.p.name,
    category: r.p.category,
    chains: r.p.chains,
    tvl_usd: r.p.tvl_usd,
    change_7d: r.p.change_7d,
    listed_at: r.p.listed_at,
    watchlist: r.onWatchlist,
    launched: r.launched,
    symbol: r.p.symbol,
    mcap_usd: r.p.mcap_usd,
    radar_score: r.score,
    implied_value_usd: r.implied,
    farm_steps: farmSteps(r.p, r.onWatchlist, r.launched),
  })),
};

const out = pickOutput();
mkdirSync(out, { recursive: true });
cpSync(join(here, 'dashboard'), join(out, 'dashboard'), { recursive: true });
cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify(board, null, 1) + '\n');

// Dashboard data, packed as positional arrays to keep the page source
// compact: [rank, name, slug, category, chains, tvl, change7d, implied,
// listedAt, flags, score, mcap, symbol]. Flags: 1 watchlist, 2 launched.
const packed = rows.map((r, i) => [
  i + 1, r.p.name, r.p.slug, r.p.category ?? 'Uncategorised',
  r.p.chains.join('|'), r.p.tvl_usd,
  r.p.change_7d === null ? null : Math.round(r.p.change_7d * 100) / 100,
  r.implied, r.p.listed_at,
  (r.onWatchlist ? 1 : 0) + (r.launched ? 2 : 0),
  r.score, r.p.mcap_usd, r.p.symbol,
]);
const meta = {
  asOf, floor: snapshot.floor_usd, total: snapshot.protocols.length,
  watchlist: snapshot.watchlist.length, radar: radar.length,
  comparators: comparators.length,
};
writeFileSync(
  join(out, 'dashboard', 'data.js'),
  `window.RADAR_META=${JSON.stringify(meta)};\nwindow.RADAR_ROWS=${JSON.stringify(packed)};\n`,
);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));

const covered = snapshot.watchlist.filter((s) => rows.some((r) => r.p.slug === s)).length;
console.log(`board: ${rows.length} rows (${radar.length} no token recorded, `
  + `${comparators.length} launched comparators), watchlist covered ${covered}/${snapshot.watchlist.length}`);
console.log(`top: ${rows.slice(0, 5).map((r) => `${r.p.name} ${money(r.implied)}`).join(' · ')}`);
console.log(`wrote ${out}/board.json, dashboard/, screenshots/, dossier.json`);
