/**
 * Self-check for scalp vs swing stop geometry (pure).
 * Run: npx tsx server/analysis/signal.test.ts
 */
import assert from 'node:assert/strict';
import { planPrices, profileFor, GRIDS } from './signal.js';
import { buildLevels } from './structure.js';
import { getPairConfig } from '../../shared/pairs.js';
import type { Candle, TfSnapshot } from '../../shared/types.js';

function snapshot(tf: TfSnapshot['tf'], atr: number): TfSnapshot {
  return { tf, trend: 'UP', trendScore: 0.6, close: 4000, ema20: 3990, ema50: 3980, ema200: 3950, rsi: 58, macdHist: 0.4, atr };
}

/** Mirror-symmetric bars: extremes at 3990 and 4010, so BUY and SELL stop
 *  distances are comparable. */
function bars(): Candle[] {
  return Array.from({ length: 31 }, (_, i) => ({
    time: i * 60,
    open: 4000,
    high: i === 18 ? 4010 : 4002,
    low: i === 18 ? 3990 : 3998,
    close: 4000,
    volume: 1,
  }));
}

const priceNow = 4000;
const swing = planPrices('BUY', snapshot('H1', 20), bars(), GRIDS.swing.grid);
const scalp = planPrices('BUY', snapshot('M5', 2), bars(), GRIDS.scalp.grid);

// Scalp stops live inside its own ATR band, not the swing one.
assert.equal(swing.basisTf, 'H1');
assert.equal(scalp.basisTf, 'M5');
const scalpStop = scalp.stopDistance ?? NaN;
const swingStop = swing.stopDistance ?? NaN;
const [scalpLo, scalpHi] = GRIDS.scalp.grid.clamp;
assert.ok(scalpStop >= scalpLo * 2 - 0.01, `scalp stop too tight: ${scalpStop}`);
assert.ok(scalpStop <= scalpHi * 2 + 0.01, `scalp stop too wide: ${scalpStop}`);

// RR is the grid's, and targets follow from it — never hard-coded.
const grid = GRIDS.scalp.grid;
assert.equal(scalp.rr1, grid.tp1Risk);
assert.equal(scalp.rr2, grid.tp2Risk);
assert.equal(Number((scalp.tp1! - scalp.entry!).toFixed(2)), Number((grid.tp1Risk * scalpStop).toFixed(2)));
assert.equal(Number((scalp.tp2! - scalp.entry!).toFixed(2)), Number((grid.tp2Risk * scalpStop).toFixed(2)));

// Direction invariant: BUY stops below entry, targets above.
assert.ok(scalp.sl! < scalp.entry! && scalp.tp1! > scalp.entry! && scalp.tp2! > scalp.tp1!);

// SELL mirrors the geometry (entry sits at/near price because the pullback
// branch is directional, so only the stop/target invariants are comparable).
const sell = planPrices('SELL', snapshot('M5', 2), bars(), GRIDS.scalp.grid);
assert.ok(sell.sl! > sell.entry! && sell.tp1! < sell.entry! && sell.tp2! < sell.tp1!);
assert.ok(sell.stopDistance! >= scalpLo * 2 - 0.01 && sell.stopDistance! <= scalpHi * 2 + 0.01);
assert.equal(Number((sell.entry! - sell.tp1!).toFixed(2)), Number((grid.tp1Risk * sell.stopDistance!).toFixed(2)));

// Multi-pair scaling: BTCUSD round numbers & EURUSD 5-decimal precision.
const btc = getPairConfig('COINBASE:BTCUSD');
const btcSnap: TfSnapshot = { tf: 'H1', trend: 'UP', trendScore: 0.7, close: 90_000, ema20: 89_500, ema50: 89_000, ema200: 87_000, rsi: 58, macdHist: 50, atr: 400 };
const btcBars: Candle[] = Array.from({ length: 31 }, (_, i) => ({ time: i * 60, open: 90_000, high: 90_200, low: 89_800, close: 90_000, volume: 1 }));
const btcPlan = planPrices('BUY', btcSnap, btcBars, profileFor('swing', btc.assetClass).grid, btc);
assert.ok(btcPlan.stopDistance! >= 1400 && btcPlan.stopDistance! <= 2800, `unexpected BTC stop: ${btcPlan.stopDistance}`);
const btcLevels = buildLevels(btcBars, btcBars, btcBars, 90_000, btc);
assert.ok(btcLevels.some((lv) => lv.kind === 'round' && lv.price === 90_000), 'BTC round number 90000 missing');
const btcScalpProfile = profileFor('scalp', btc.assetClass);
assert.equal(btcScalpProfile.basisTf, 'M15');
assert.equal(btcScalpProfile.rules.minPoints, 7);
assert.equal(btcScalpProfile.grid.tp1Risk, 2.0);

const eur = getPairConfig('OANDA:EURUSD');
const eurSnap: TfSnapshot = { tf: 'H1', trend: 'UP', trendScore: 0.7, close: 1.085, ema20: 1.083, ema50: 1.082, ema200: 1.078, rsi: 58, macdHist: 0.0005, atr: 0.002 };
const eurBars: Candle[] = Array.from({ length: 31 }, (_, i) => ({ time: i * 60, open: 1.085, high: 1.0855, low: 1.0845, close: 1.085, volume: 1 }));
const eurPlan = planPrices('BUY', eurSnap, eurBars, GRIDS.swing.grid, eur);
assert.ok(eurPlan.stopDistance! > 0.001 && eurPlan.stopDistance! < 0.01, `EURUSD precision lost: ${eurPlan.stopDistance}`);
assert.equal(eurPlan.action.kind, 'BUY_LIMIT');

console.log('signal.test.ts: all assertions passed');
