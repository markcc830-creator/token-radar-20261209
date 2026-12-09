// Token Launch Radar dashboard. Data arrives packed from main.ts in
// data.js; this file unpacks it, recomputes the same value factors the
// board was ranked by (so the detail view can show its working), writes
// the same farm plan the board carries, and drives search, filters,
// sorting and the detail panel. No network, no libraries.
'use strict';

const META = window.RADAR_META;
const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Category multiples: identical table to main.ts, the model's prior for
// how much equity-like value a dollar of TVL supports per business.
const MULT = {
  Chain: 1.15, Derivatives: 1.05, Dexs: 0.9, Synthetics: 0.9, Options: 0.9,
  'Prediction Market': 0.95, Launchpad: 0.85, Privacy: 0.8, 'AI Agents': 0.8,
  'Decentralized AI': 0.8, Lending: 0.7, 'Uncollateralized Lending': 0.7,
  CDP: 0.62, 'Liquidity Manager': 0.65, 'Collateral Markets': 0.65,
  'Collateral Management': 0.6, 'Basis Trading': 0.6, Indexes: 0.6,
  Restaking: 0.55, 'Risk Curators': 0.55, Yield: 0.52, 'Yield Aggregator': 0.52,
  'Onchain Capital Allocator': 0.55, Farm: 0.5, 'Leveraged Farming': 0.5,
  'Governance Incentives': 0.5, 'Token Locker': 0.5, Insurance: 0.55,
  Payments: 0.6, CeDeFi: 0.5, 'Staking Pool': 0.45, RWA: 0.42,
  'Stablecoin Wrapper': 0.4, 'Dual-Token Stablecoin': 0.45,
  'Stablecoin Issuer': 0.45, 'CDP Manager': 0.5, 'Options Vault': 0.55,
  'Crypto Card Issuer': 0.5, 'NFT Marketplace': 0.55, 'Anchor BTC': 0.4,
  'Decentralized BTC': 0.45, 'Interest Rate Derivatives': 0.7, DOR: 0.5,
};

const ROWS = window.RADAR_ROWS.map((a) => ({
  rank: a[0], name: a[1], slug: a[2], cat: a[3], chains: a[4].split('|'),
  tvl: a[5], change: a[6], implied: a[7], listed: a[8],
  watch: (a[9] & 1) > 0, launched: (a[9] & 2) > 0,
  score: a[10], mcap: a[11], symbol: a[12],
}));
const MAX_IMPLIED = Math.max(...ROWS.map((r) => r.implied));

const money = (n) => n == null ? '—'
  : n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B'
  : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M'
  : n >= 1e3 ? '$' + Math.round(n / 1e3) + 'K' : '$' + Math.round(n);
const esc = (s) => String(s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The value factors, recomputed exactly as main.ts computed them.
function factors(r) {
  const category = MULT[r.cat] ?? 0.55;
  const momentum = r.change === null ? 1 : 1 + clamp(r.change, -30, 40) * 0.006;
  const breadth = 1 + Math.min(Math.max(r.chains.length - 1, 0), 12) * 0.02;
  const years = r.listed
    ? Math.max(0, (Date.parse(META.asOf) - Date.parse(r.listed)) / 31557600000)
    : null;
  const age = years === null ? 0.95 : 0.85 + Math.min(years, 3) * 0.1;
  const watchlist = r.watch ? 1.08 : 1;
  const ratio = clamp(category * momentum * breadth * age * watchlist, 0.15, 1.8);
  return { category, momentum, breadth, age, watchlist, ratio, years };
}

function ticketFor(tvl) {
  const raw = clamp(tvl / 100000, 100, 10000);
  const step = raw >= 2000 ? 500 : raw >= 500 ? 100 : 50;
  return Math.round(raw / step) * step;
}

const ACTION = {
  Dexs: 'swap a major pair both ways, then add liquidity to a top pool and leave it earning fees',
  Lending: 'supply a blue-chip asset, borrow a small amount against it, and repay part of it a week later',
  Derivatives: 'open a small, fully-collateralised position, hold it overnight, and close it in two tranches',
  Yield: 'deposit into a flagship vault and let the position compound instead of claiming rewards weekly',
  'Yield Aggregator': 'deposit into a flagship vault and let the position compound instead of claiming rewards weekly',
  'Risk Curators': 'allocate to one of its curated vaults and keep the deposit through a full rebalancing cycle',
  'Onchain Capital Allocator': 'deposit into a flagship vault and stay through at least one strategy rotation',
  RWA: 'buy a small position in its tokenised asset and hold it through a distribution or NAV update',
  CDP: 'mint a modest amount of its stablecoin against collateral and keep the position safely over-collateralised',
  'Basis Trading': 'deposit into its market-neutral strategy and leave the position on through a funding-rate swing',
  Restaking: 'restake a small amount through its operator set and delegate rather than leaving the balance idle',
  Chain: 'bridge a small amount in, make a few native transactions, and deploy or use one flagship app',
  'Prediction Market': 'trade two or three liquid markets with small size and hold one position to resolution',
  Insurance: 'buy a small cover policy or stake into its underwriting pool for one full policy period',
  Payments: 'make several real payments through it over a fortnight rather than one test transfer',
  Launchpad: 'join one sale or staking tier with a small ticket and complete its identity or lockup steps',
  'Liquidity Manager': 'deposit into a managed concentrated-liquidity vault and leave it through a rebalance',
  Farm: 'stake in a main farm and compound rewards back in instead of harvesting to sell',
  'Leveraged Farming': 'open a low-leverage farming position and keep the health factor comfortably above liquidation',
  Options: 'buy or sell one small, near-the-money option and hold it to expiry or close it late',
  'Options Vault': 'deposit into a flagship options vault for at least two weekly expiries',
  Synthetics: 'mint or trade a small synthetic position and keep collateral topped up for a month',
  Privacy: 'make a few shielded transactions of ordinary size spread over several days',
  'Staking Pool': 'stake through its pool and leave the delegation in place for a full reward epoch',
  Indexes: 'buy a small basket position and hold it through a rebalance',
  'Governance Incentives': 'vote or delegate in one governance round and keep the position through the vote',
  'Token Locker': 'lock a small amount for a medium term rather than the shortest option on offer',
  CeDeFi: 'complete its onboarding, deposit a small amount, and use one yield or trading product for a month',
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
  DOR: 'contribute data or stake through its oracle network for a full reporting period',
};

// The farm plan: same six steps, sizes and wording as board.json.
function farmSteps(r) {
  const chain = r.chains[0] || 'its home chain';
  const ticket = ticketFor(r.tvl);
  const half = money(Math.max(50, ticket / 2));
  const action = ACTION[r.cat]
    || 'use its flagship product with a small position and keep that position open';
  const move = r.change === null
    ? 'its 7-day TVL change is unreported, so size the first ticket at the low end'
    : r.change >= 5
      ? `TVL is up ${r.change.toFixed(1)}% in 7 days, so enter in two tranches rather than chasing the inflow`
      : r.change <= -5
        ? `TVL is down ${Math.abs(r.change).toFixed(1)}% in 7 days, so start half-size and add only if outflows settle`
        : `TVL moved ${r.change >= 0 ? '+' : ''}${r.change.toFixed(1)}% in 7 days, a steady tape for a first position`;
  const status = r.launched
    ? `${r.name} already records a token${r.symbol ? ` (${r.symbol})` : ''}, so treat this as farming live incentives, not a launch`
    : `no token is recorded for ${r.name} in the snapshot, which is not proof none exists — check its official channels before sizing up`;
  return [
    `Verify ${r.name} from its official site and docs (never a search ad), confirm the ${r.cat} contracts on ${chain}, and bookmark the app. Cost: gas only. Time: 15 minutes.`,
    `Fund a fresh wallet on ${chain} with about ${money(ticket)} plus a gas buffer, then ${action}. Cost: roughly ${money(ticket)} at risk. Time: 30 minutes.`,
    `Hold the position for 60-90 days and use the product weekly; ${move}. Cost: ongoing gas, a few dollars a month. Time: 10 minutes a week.`,
    r.chains[1]
      ? `Repeat a smaller ${half} position on ${r.chains[1]}, its second chain, so activity is not single-chain if eligibility is ever measured per network. Cost: ${half}. Time: 20 minutes.`
      : `Add a second product surface on ${chain} (a different pool, vault or market) with ${half}, so the wallet shows breadth, not one deposit. Cost: ${half}. Time: 20 minutes.`,
    `Track ${r.name} weekly: TVL against today's ${money(r.tvl)}, any points or season programme, and governance or foundation posts. Note: ${status}. Time: 5 minutes a week.`,
    r.watch
      ? `Review at day 90: it sits on the house watchlist at ${money(r.tvl)} TVL, so if TVL and usage held up, consider doubling the ticket; if either fell by a third, exit and redeploy. Time: 15 minutes.`
      : `Review at day 90: if ${r.name}'s TVL held near ${money(r.tvl)} and usage grew, consider doubling the ticket; if TVL fell by a third, exit and redeploy elsewhere. Time: 15 minutes.`,
  ];
}

// ------------------------------------------------------------------ views
let selected = ROWS.find((r) => !r.launched) || ROWS[0];

function renderStats() {
  const radar = ROWS.filter((r) => !r.launched);
  const tvl = radar.reduce((s, r) => s + r.tvl, 0);
  const implied = radar.reduce((s, r) => s + r.implied, 0);
  $('stats').innerHTML = [
    [radar.length, 'pre-token protocols', 'teal'],
    [META.watchlist + ' / ' + META.watchlist, 'watchlist covered', 'amber'],
    [money(tvl), 'combined TVL', ''],
    [money(implied), 'combined implied value', 'teal'],
    [META.asOf, 'snapshot date', ''],
  ].map(([v, label, cls]) =>
    `<div class="stat"><b class="${cls}">${esc(v)}</b><span>${esc(label)}</span></div>`).join('');
  $('foot').textContent =
    `Snapshot of ${META.total} protocols as of ${META.asOf}. Board: ${META.radar} protocols `
    + `with no token recorded plus ${META.comparators} launched comparators. Implied value is `
    + 'this radar\'s own model claim, not a prediction that a token will be issued.';
}

function fillFilters() {
  const cats = [...new Set(ROWS.map((r) => r.cat))].sort();
  const chains = [...new Set(ROWS.flatMap((r) => r.chains))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>'
    + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  $('chain').innerHTML = '<option value="">All chains</option>'
    + chains.map((c) => `<option>${esc(c)}</option>`).join('');
}

function visibleRows() {
  const q = $('q').value.trim().toLowerCase();
  const cohort = $('cohort').value;
  const cat = $('cat').value;
  const chain = $('chain').value;
  let list = ROWS.filter((r) =>
    (cohort === 'all' || (cohort === 'radar' && !r.launched)
      || (cohort === 'watch' && r.watch) || (cohort === 'launched' && r.launched))
    && (!cat || r.cat === cat)
    && (!chain || r.chains.includes(chain))
    && (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)));
  const key = $('sort').value;
  const by = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl - a.tvl,
    change: (a, b) => (b.change ?? -999) - (a.change ?? -999),
    score: (a, b) => b.score - a.score || a.rank - b.rank,
    ratio: (a, b) => b.implied / b.tvl - a.implied / a.tvl,
  }[key];
  return list.sort(by);
}

function changeCell(r) {
  if (r.change === null) return '<span class="flat">n/a</span>';
  const cls = r.change > 0.05 ? 'up' : r.change < -0.05 ? 'down' : 'flat';
  return `<span class="${cls}">${r.change >= 0 ? '+' : ''}${r.change.toFixed(1)}%</span>`;
}

function renderBoard() {
  const list = visibleRows();
  $('count').textContent = `${list.length} protocols shown`;
  $('empty').hidden = list.length > 0;
  $('rows').innerHTML = list.map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${r.slug === selected.slug ? 'selected' : ''}">
      <td class="rank">${r.rank}</td>
      <td class="name">${esc(r.name)}${r.watch ? '<span class="tag watch">WATCHLIST</span>' : ''}${r.launched ? '<span class="tag launched">LAUNCHED</span>' : ''}
        <span class="slug">${esc(r.slug)}</span></td>
      <td>${esc(r.cat)}</td>
      <td class="chains">${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ` +${r.chains.length - 2}` : ''}</td>
      <td class="num">${money(r.tvl)}</td>
      <td class="num">${changeCell(r)}</td>
      <td class="num"><span class="value">${money(r.implied)}</span>
        <span class="bar"><i style="width:${Math.max(2, r.implied / MAX_IMPLIED * 100).toFixed(1)}%"></i></span></td>
      <td class="num"><span class="score">${r.score}</span></td>
    </tr>`).join('');
  for (const tr of $('rows').querySelectorAll('tr')) {
    tr.addEventListener('click', () => {
      selected = ROWS.find((r) => r.slug === tr.dataset.slug) || selected;
      renderBoard();
      renderDetail();
    });
  }
}

function factorRow(label, value, max) {
  const pct = clamp(value / max * 100, 2, 100).toFixed(0);
  return `<div class="factor"><span>${label}</span>
    <span class="track"><i style="width:${pct}%"></i></span>
    <b>&times;${value.toFixed(2)}</b></div>`;
}

function renderDetail() {
  const r = selected;
  const f = factors(r);
  const status = r.launched
    ? `Token already recorded${r.symbol ? ' (' + esc(r.symbol) + ')' : ''} — calibration comparator`
    : r.watch ? 'Watchlist · no token recorded' : 'No token recorded';
  const calibration = r.launched && r.mcap
    ? `<div class="fact"><span>Recorded market cap</span><b>${money(r.mcap)}</b></div>
       <div class="fact"><span>Model / market cap</span><b>${(r.implied / r.mcap).toFixed(2)}&times;</b></div>`
    : '';
  $('detail').innerHTML = `
    <p class="kicker">#${r.rank} · ${status}</p>
    <h2>${esc(r.name)}</h2>
    <p class="meta">${esc(r.cat)} · ${esc(r.chains.join(', '))}</p>
    <p class="big-value"><small>Implied value if a token launched on this record</small>${money(r.implied)}</p>
    <div class="facts">
      <div class="fact"><span>TVL</span><b>${money(r.tvl)}</b></div>
      <div class="fact"><span>7-day TVL change</span><b>${r.change === null ? 'unreported' : (r.change >= 0 ? '+' : '') + r.change.toFixed(1) + '%'}</b></div>
      <div class="fact"><span>Implied / TVL</span><b>${f.ratio.toFixed(2)}&times;</b></div>
      <div class="fact"><span>Radar score</span><b>${r.score} / 100</b></div>
      <div class="fact"><span>Chains</span><b>${r.chains.length}</b></div>
      <div class="fact"><span>Tracked since</span><b>${r.listed || 'unknown'}${f.years !== null ? ` (${f.years.toFixed(1)}y)` : ''}</b></div>
      ${calibration}
    </div>
    <div class="breakdown"><h3>Value breakdown</h3>
      ${factorRow('Category ' + r.cat, f.category, 1.2)}
      ${factorRow('Momentum (7d)', f.momentum, 1.3)}
      ${factorRow('Chain breadth', f.breadth, 1.3)}
      ${factorRow('Age without token', f.age, 1.2)}
      ${factorRow('Watchlist bonus', f.watchlist, 1.2)}
      <p class="meta">TVL ${money(r.tvl)} &times; ${f.ratio.toFixed(2)} (clamped ratio) = ${money(r.implied)}.</p>
    </div>
    <div class="farm"><h3>Farm plan — 6 steps, costed</h3>
      <ol>${farmSteps(r).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>
    <p class="note">${r.launched
      ? 'This protocol already records a token. It is on the board only so the model can be checked against a real market cap; farm it for live incentives, not a launch.'
      : 'No token is recorded for this protocol in the snapshot. That is not proof none exists, and nothing here predicts a launch or an airdrop.'}</p>`;
}

// Screenshot / deep-link states: ?slug=<slug> opens a protocol,
// ?cohort=watch|launched|all, ?cat=, ?chain=, ?q= preset the filters,
// ?method=1 opens the methodology. Ordinary readers just click.
function applyQuery() {
  const p = new URLSearchParams(location.search);
  if (p.get('cohort')) $('cohort').value = p.get('cohort');
  if (p.get('cat')) $('cat').value = p.get('cat');
  if (p.get('chain')) $('chain').value = p.get('chain');
  if (p.get('q')) $('q').value = p.get('q');
  if (p.get('sort')) $('sort').value = p.get('sort');
  if (p.get('slug')) {
    const hit = ROWS.find((r) => r.slug === p.get('slug'));
    if (hit) selected = hit;
  }
  if (p.get('method')) $('method').hidden = false;
}

for (const id of ['q', 'cohort', 'cat', 'chain', 'sort']) {
  $(id).addEventListener('input', renderBoard);
  $(id).addEventListener('change', renderBoard);
}
$('methodBtn').addEventListener('click', () => {
  $('method').hidden = !$('method').hidden;
  if (!$('method').hidden) $('method').scrollIntoView({ behavior: 'smooth' });
});

renderStats();
fillFilters();
applyQuery();
renderBoard();
renderDetail();
