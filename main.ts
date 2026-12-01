// Adaptive Microstructure + Regime Trend Bot for btc-race-4h-20261201-1000
// Combines medium-span EMA regime tracking, Orca Whirlpool candle/liquidity
// microstructure signals (lower-wick absorption, open-depth inflow, bear-impulse
// cooldown), staged entry tranching to cut constant-product price impact, and
// a minimum-notional micro-scalp cadence overlay to satisfy race trade counts.

import {
  BPS,
  USDC_RAW,
  runBars,
  type Bar,
  type BarsState,
  type OrderInput,
} from './vendor/makefun-bars.ts';

const FAST_SPAN = 40;
const SLOW_SPAN = 80;
const ENTRY_SPREAD_BPS = 8.0;
const EXIT_SPREAD_BPS = -10.0;
const BEAR_BODY_CUT_BPS = -10.0;
const ABSORB_LWICK_BPS = 5.0;
const DEPTH_INFLOW_PCT = 1.2;
const HALF_TARGET_BPS = 4800n;
const FULL_TARGET_BPS = 9800n;
const CORE_TRANCHE_USDC = 400n * USDC_RAW;
const SELL_TRANCHE_USDC = 400n * USDC_RAW;
const SCALP_BUFFER_USDC = 101n * USDC_RAW;
const TARGET_TRADES_PER_230 = 22;
const CADENCE_MAX_BARS = 235;
const PROBE_MAX_HOLD_BARS = 4;
const COOLDOWN_BARS = 6;
const MAX_SLIPPAGE_CORE_BPS = 90;
const MAX_SLIPPAGE_SCALP_BPS = 70;

interface SymbolState {
  emaFast: number;
  emaSlow: number;
  prevCloseDepth: number;
  closes: number[];
  regime: 0 | 1 | 2;
  coolUntilSeq: number;
  probeOpen: boolean;
  probeEntryPx: number;
  lastCadenceSeq: number;
}

const tracker = new Map<string, SymbolState>();
let filledTrades = 0;

function updateIndicators(st: SymbolState, bar: Bar): void {
  const c = Number(bar.c);
  const kFast = 2 / (FAST_SPAN + 1);
  const kSlow = 2 / (SLOW_SPAN + 1);
  st.emaFast = st.emaFast * (1 - kFast) + c * kFast;
  st.emaSlow = st.emaSlow * (1 - kSlow) + c * kSlow;
  st.closes.push(c);
  if (st.closes.length > 64) st.closes.shift();
}

function getOrInitState(bar: Bar): SymbolState {
  let st = tracker.get(bar.symbol);
  if (st !== undefined) {
    updateIndicators(st, bar);
    return st;
  }
  const c = Number(bar.c);
  const cd = Number(bar.c_depth[0] ?? bar.o_depth[0] ?? '1');
  st = {
    emaFast: c,
    emaSlow: c,
    prevCloseDepth: cd,
    closes: [c],
    regime: 0,
    coolUntilSeq: -1,
    probeOpen: false,
    probeEntryPx: 0,
    lastCadenceSeq: -99,
  };
  tracker.set(bar.symbol, st);
  return st;
}

function decideSymbol(state: BarsState, bar: Bar, seq: number): OrderInput[] {
  const st = getOrInitState(bar);
  const cd = Number(bar.c_depth[0] ?? bar.o_depth[0] ?? '1');
  const prevCd = st.prevCloseDepth;
  st.prevCloseDepth = cd;

  if (state.warmingUp || seq < 10) return [];

  const o = Number(bar.o);
  const h = Number(bar.h);
  const l = Number(bar.l);
  const c = Number(bar.c);
  const od = Number(bar.o_depth[0] ?? '1');

  const n = st.closes.length;
  const cPrev1 = n >= 2 ? st.closes[n - 2] : c;
  const cPrev3 = n >= 4 ? st.closes[n - 4] : st.closes[0];

  const r1Bps = cPrev1 > 0 ? (c / cPrev1 - 1) * 10000 : 0;
  const r3Bps = cPrev3 > 0 ? (c / cPrev3 - 1) * 10000 : 0;
  const bodyBps = o > 0 ? ((c - o) / o) * 10000 : 0;
  const upperWickBps = c > 0 ? ((h - Math.max(o, c)) / c) * 10000 : 0;
  const lowerWickBps = c > 0 ? ((Math.min(o, c) - l) / c) * 10000 : 0;
  const odGapPct = prevCd > 0 ? (od / prevCd - 1) * 100 : 0;
  const spreadBps = st.emaSlow > 0 ? (st.emaFast / st.emaSlow - 1) * 10000 : 0;

  const bearImpulse = bodyBps <= BEAR_BODY_CUT_BPS && lowerWickBps < 1.5;
  const bullAbsorb =
    (lowerWickBps >= ABSORB_LWICK_BPS && bodyBps >= -2) ||
    (odGapPct >= DEPTH_INFLOW_PCT && r1Bps >= 0);

  if (seq < st.coolUntilSeq) {
    st.regime = 0;
  } else if (st.regime === 0) {
    if (spreadBps >= ENTRY_SPREAD_BPS && !bearImpulse) {
      st.regime = 2;
    } else if (bullAbsorb && spreadBps >= -2 && r3Bps >= -5) {
      st.regime = 1;
    }
  } else if (st.regime === 1) {
    if (spreadBps >= ENTRY_SPREAD_BPS && !bearImpulse) {
      st.regime = 2;
    } else if ((spreadBps <= EXIT_SPREAD_BPS && c < st.emaSlow) || bearImpulse) {
      st.regime = 0;
      if (bearImpulse) st.coolUntilSeq = seq + COOLDOWN_BARS;
    }
  } else {
    if ((spreadBps <= EXIT_SPREAD_BPS && c < st.emaSlow) || (bearImpulse && spreadBps < 15)) {
      st.regime = 0;
      if (bearImpulse) st.coolUntilSeq = seq + COOLDOWN_BARS;
    }
  }

  const symbol = bar.symbol;
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const scalpSize = minNotional + 1n * USDC_RAW > SCALP_BUFFER_USDC ? minNotional + 1n * USDC_RAW : SCALP_BUFFER_USDC;
  const held = state.positions.get(symbol);
  const qty = held?.qty ?? 0n;
  const posVal = state.value(symbol, qty);
  const eq = state.equity;
  const cash = state.cash;
  const weightRoom = state.weightRoom(symbol);

  const targetBps = st.regime === 2 ? FULL_TARGET_BPS : st.regime === 1 ? HALF_TARGET_BPS : 0n;
  const entryThreshBps = targetBps > 1600n ? targetBps - 1600n : 0n;

  if (st.regime >= 1 && posVal < (eq * entryThreshBps) / BPS) {
    const targetVal = (eq * targetBps) / BPS;
    const need = targetVal > posVal ? targetVal - posVal : 0n;
    let spend = need < CORE_TRANCHE_USDC ? need : CORE_TRANCHE_USDC;
    if (spend > cash) spend = cash;
    if (spend > weightRoom) spend = weightRoom;
    if (cash >= minNotional && cash - spend < scalpSize && cash - scalpSize >= minNotional) {
      spend = cash - scalpSize;
    }
    if (spend >= minNotional && spend <= cash && spend <= weightRoom) {
      st.probeOpen = false;
      return [{ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_CORE_BPS }];
    }
  }

  if (st.regime === 0 && qty > 0n && !st.probeOpen) {
    if (posVal > SELL_TRANCHE_USDC * 14n / 10n) {
      const sq = (qty * SELL_TRANCHE_USDC) / posVal;
      const rem = qty - sq;
      if (sq > 0n && state.value(symbol, sq) >= minNotional && state.value(symbol, rem) >= minNotional) {
        return [{ side: 'sell', symbol, qty: sq, max_slippage_bps: MAX_SLIPPAGE_CORE_BPS }];
      }
    }
    return [{ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_CORE_BPS }];
  }

  if (st.probeOpen && qty > 0n) {
    const heldBars = seq - st.lastCadenceSeq;
    const gainBps = st.probeEntryPx > 0 ? (c / st.probeEntryPx - 1) * 10000 : 0;
    if (gainBps >= 10 || gainBps <= -14 || heldBars >= PROBE_MAX_HOLD_BARS || bearImpulse) {
      st.probeOpen = false;
      return [{ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_SCALP_BPS }];
    }
    return [];
  }

  const effectiveSeq = seq - state.warmupBars;
  const cappedSeq = effectiveSeq < CADENCE_MAX_BARS ? effectiveSeq : CADENCE_MAX_BARS;
  const desiredTrades = Math.floor((cappedSeq * TARGET_TRADES_PER_230) / 228);
  const gap = seq - st.lastCadenceSeq;
  const minGap = filledTrades + 2 <= desiredTrades ? 4 : 5;

  if (filledTrades < desiredTrades && gap >= minGap) {
    if (st.regime === 0) {
      if (qty === 0n && cash >= scalpSize && weightRoom >= scalpSize && !bearImpulse && upperWickBps < 7.5 && r1Bps >= -3) {
        if (lowerWickBps >= 2.0 || odGapPct > 0.3 || filledTrades + 1 < desiredTrades || gap >= 9) {
          st.probeOpen = true;
          st.probeEntryPx = c;
          st.lastCadenceSeq = seq;
          return [{ side: 'buy', symbol, notional_quote_units: scalpSize, max_slippage_bps: MAX_SLIPPAGE_SCALP_BPS }];
        }
      }
    } else {
      const targetVal = (eq * targetBps) / BPS;
      if (cash >= scalpSize && weightRoom >= scalpSize && (lowerWickBps >= 2.0 || r3Bps <= -2 || posVal < targetVal - scalpSize / 2n || gap >= 9)) {
        st.lastCadenceSeq = seq;
        return [{ side: 'buy', symbol, notional_quote_units: scalpSize, max_slippage_bps: MAX_SLIPPAGE_SCALP_BPS }];
      }
      if (posVal >= scalpSize * 22n / 10n && qty > 0n && (upperWickBps >= 4.0 || r3Bps >= 3 || cash < scalpSize || gap >= 9)) {
        const sq = (qty * scalpSize) / posVal;
        const rem = qty - sq;
        if (sq > 0n && state.value(symbol, sq) >= minNotional && state.value(symbol, rem) >= minNotional) {
          st.lastCadenceSeq = seq;
          return [{ side: 'sell', symbol, qty: sq, max_slippage_bps: MAX_SLIPPAGE_SCALP_BPS }];
        }
      }
    }
  }

  return [];
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) {
      if (f.status === 'filled') filledTrades += 1;
    }
    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_bar;
    for (const bar of batch.bars) {
      if (orders.length >= maxOrders) break;
      const symOrders = decideSymbol(state, bar, batch.seq);
      for (const o of symOrders) {
        if (orders.length < maxOrders) orders.push(o);
      }
    }
    return orders;
  },
});
