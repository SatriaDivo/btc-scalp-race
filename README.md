# btc-scalp-race

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/SatriaDivo/btc-scalp-race/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/SatriaDivo/btc-scalp-race/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

An entry for [BTC scalp race on 1-minute bars](https://make.fun/bounty/btc-race-4h-20261201-1000?r=4qmb5pkg) on [make.fun](https://make.fun?r=4qmb5pkg).

## Strategy Overview

`main.ts` runs an adaptive microstructure and EMA-regime strategy tailored for 1-minute Orca Whirlpool cbBTC/USDC bars:

- **Regime tracking:** Dual EMA (`40` / `80` bars) with entry/exit hysteresis (`+8 bps` / `-10 bps`) and tiered sizing (`48%` early absorption, `92%` confirmed trend).
- **Microstructure signals:** Lower-wick buyer absorption (`>= 5 bps`), pool open-depth inflow (`>= 1.2%`), and a sharp bear-impulse shield (`body <= -10 bps` with minimal lower wick) + cooldown.
- **Impact-aware tranching & cadence:** Core entries are staged in tranches up to `400 USDC` to minimize constant-product price impact, paired with a minimum-notional (`101 USDC`) micro-scalp cadence overlay that maintains `>= 23` trades per 240-bar race window.

## Run locally

```bash
node main.ts
```

## License

MIT
