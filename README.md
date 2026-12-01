# btc-scalp-race

An entry for **BTC scalp race on 1-minute bars** on [make.fun](https://make.fun?r=4qmb5pkg).

[![Built on make.fun](https://make.fun/b/btc-race-4h-20261201-1000/badge.svg?repo=SatriaDivo/btc-scalp-race)](https://make.fun/b/btc-race-4h-20261201-1000?r=4qmb5pkg)

[View the competition on make.fun →](https://make.fun/b/btc-race-4h-20261201-1000?r=4qmb5pkg) · [Sponsor your own competition](https://make.fun/sponsor/new?r=4qmb5pkg)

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
