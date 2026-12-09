[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/markcc830-creator/token-radar-20261209/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/markcc830-creator/token-radar-20261209/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Launch Radar

Entry for the make.fun bounty
[token-radar-01](https://make.fun/bounty/token-radar-01): a dashboard that
ranks protocols with no token recorded by what a token would be worth if
their record stayed as it is, with a concrete, costed farm plan for each.

## The board

240 rows: all 213 protocols in the sealed snapshot that record no token
outside wrapped, bridged and exchange categories — the 40-protocol house
watchlist is covered in full and treated as a floor, never the ceiling —
plus 27 already-launched comparators, spread across the recorded
market-cap range and valued by the same formula so the model can be
checked against a real market cap. The dashboard defaults to the
pre-token radar and keeps launched protocols in their own cohort.

## The value model

```
implied = TVL x category multiple x momentum x breadth x age x watchlist
```

- **Category multiple** — equity-like value per dollar of TVL for that
  business: Chain 1.15, Derivatives 1.05, Dexs 0.90, Lending 0.70, down
  to RWA 0.42 for pass-through wrappers. Unlisted categories use 0.55.
- **Momentum** — the 7-day TVL change, damped (clamped to -30%..+40%,
  scaled by 0.6). Unreported momentum is neutral.
- **Breadth** — +2% per extra chain, capped at twelve extra chains.
- **Age** — three tracked years without a token earns 1.15, a new listing
  starts at 0.85, an unknown listing date sits at 0.95.
- **Watchlist** — house-watchlist protocols get x1.08.
- The final implied/TVL ratio is clamped to [0.15, 1.80], rank follows
  implied value exactly, and every factor is shown per protocol in the
  dashboard's detail view.

Implied value is this entry's own model claim. It does not predict that
a token will be issued, and "no token recorded" describes the snapshot's
record, not proof that no token exists.

## Farm plans

Six steps per protocol, written from its category, chains, size and
momentum: verify the official contracts, a starting ticket near one
hundred-thousandth of TVL ($100-$10K) deployed in a category-specific
action, a 60-90 day hold with weekly use, a second chain or product
surface, weekly tracking, and a day-90 review with an exit rule. Each
step states its cost and time; none assumes an airdrop.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
# then open out/dashboard/index.html
```

`main.ts` (Node 22, standard library only) reads `/input/snapshot.json`
by default, writes `board.json`, copies `dashboard/` and `screenshots/`
to the output directory, writes the dashboard's packed `data.js` beside
the page, and writes `dossier.json` with the kit's `buildDossier`.
Output is deterministic: two runs write identical bytes.

The dashboard is static and offline: search, cohort / category / chain
filters, five sort orders, a detail panel with the value breakdown and
farm plan, and a methodology section. Deep links: `?slug=<slug>`,
`?cohort=watch|launched|all`, `?cat=`, `?chain=`, `?q=`, `?method=1`.

## License

MIT — see `LICENSE`.
