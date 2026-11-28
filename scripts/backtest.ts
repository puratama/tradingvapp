/**
 * Historical backtest & parameter sweep runner for computeAnalysis().
 *
 * Usage:
 *   npx tsx scripts/backtest.ts --file <path.csv> [--symbol COINBASE:BTCUSD] [--style swing|scalp]
 *                               [--fee-bps 10] [--sweep] [--allow-coarse]
 *
 * Expects intraday OHLCV CSV (M1/M5/M15/H1) for genuine swing (H1) / scalp (M5)
 * calibration. Daily (D1) CSVs cannot calibrate H1/M5 rules and require
 * --allow-coarse to run as a coarse D1 proxy.
 */
import fs from 'node:fs';
import { buildSnapshot, computeAnalysis, profileFor, type PlanGrid, type SignalRules, type Style } from '../server/analysis/signal.js';
import { buildLevels } from '../server/analysis/structure.js';
import { detectPatterns } from '../server/analysis/patterns.js';
import { macd } from '../shared/indicators.js';
import { getPairConfig } from '../shared/pairs.js';
import { TIMEFRAMES, type Candle, type Quote, type TF, type TfSnapshot, type TradePlan } from '../shared/types.js';

const DEFAULT_FILE = 'C:/Users/RIZKY/Downloads/BTC-USD-history.csv';
const WINDOW_BARS = 300;
const TF_SECONDS: Record<TF, number> = {
  M1: 60,
  M5: 5 * 60,
  M15: 15 * 60,
  H1: 60 * 60,
  H4: 4 * 60 * 60,
  D1: 24 * 60 * 60,
};
const WAITING_TTL_SEC: Record<Style, number> = { swing: 60 * 60, scalp: 10 * 60 };
const EMPTY_RATINGS: Record<TF, number | null> = { M1: null, M5: null, M15: null, H1: null, H4: null, D1: null };

interface CliArgs {
  file: string;
  symbol: string;
  style: Style;
  feeBps: number;
  sweep: boolean;
  allowCoarse: boolean;
  from?: number;
  basisTf?: TF;
  spreadBps: number;
  limitOnly: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = {
    file: DEFAULT_FILE,
    symbol: 'COINBASE:BTCUSD',
    style: 'swing',
    feeBps: 10, // 0.10% round-trip (taker+slippage proxy for crypto)
    spreadBps: 1,
    sweep: false,
    allowCoarse: false,
    limitOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' && argv[i + 1]) out.file = argv[++i];
    else if (a === '--symbol' && argv[i + 1]) out.symbol = argv[++i];
    else if (a === '--style' && argv[i + 1]) out.style = argv[++i] === 'scalp' ? 'scalp' : 'swing';
    else if (a === '--fee-bps' && argv[i + 1]) out.feeBps = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--from' && argv[i + 1]) out.from = parseTimestampSec(argv[++i]);
    else if (a === '--basis-tf' && argv[i + 1]) out.basisTf = argv[++i] as TF;
    else if (a === '--spread-bps' && argv[i + 1]) out.spreadBps = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--limit-only') out.limitOnly = true;
    else if (a === '--sweep') out.sweep = true;
    else if (a === '--allow-coarse') out.allowCoarse = true;
    else if (!a.startsWith('--')) out.file = a;
  }
  return out;
}

/** Parse one CSV line supporting quoted fields with embedded commas ("59,866.07"). */
function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseNum(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  return Number(raw.replaceAll(',', '').trim());
}

function parseTimestampSec(raw: string): number {
  const s = raw.trim();
  if (/^\d{10}$/.test(s)) return Number(s);
  if (/^\d{13}$/.test(s)) return Math.floor(Number(s) / 1000);
  if (/^\d{16}$/.test(s)) return Math.floor(Number(s) / 1_000_000);
  const ms = Date.parse(s.includes('T') || s.includes(' ') || /[a-zA-Z]/.test(s) ? `${s} UTC` : s);
  if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  const fallback = Date.parse(s);
  return Number.isFinite(fallback) ? Math.floor(fallback / 1000) : Number.NaN;
}

function loadCsv(filePath: string): Candle[] {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error(`CSV kosong atau hanya header: ${filePath}`);

  const firstCols = splitCsvLine(lines[0]);
  const headerless = Number.isFinite(parseTimestampSec(firstCols[0] ?? '')) && firstCols.length >= 6;
  const header = firstCols.map((h) => h.toLowerCase());
  const idxOf = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iTime = headerless ? 0 : idxOf('date', 'time', 'timestamp', 'open_time');
  const iOpen = headerless ? 1 : idxOf('open');
  const iHigh = headerless ? 2 : idxOf('high');
  const iLow = headerless ? 3 : idxOf('low');
  const iClose = headerless ? 4 : idxOf('close');
  const iVol = headerless ? 5 : idxOf('volume', 'vol');
  if (iTime < 0 || iOpen < 0 || iHigh < 0 || iLow < 0 || iClose < 0) {
    throw new Error(`Header CSV tidak dikenali: ${header.join(', ')}`);
  }

  const byTime = new Map<number, Candle>();
  for (let i = headerless ? 0 : 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const time = parseTimestampSec(cols[iTime] ?? '');
    const open = parseNum(cols[iOpen]);
    const high = parseNum(cols[iHigh]);
    const low = parseNum(cols[iLow]);
    const close = parseNum(cols[iClose]);
    const volume = iVol >= 0 ? parseNum(cols[iVol]) : 0;
    if (!Number.isFinite(time) || !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
      continue;
    }
    byTime.set(time, { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }

  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function detectSourceTf(bars: Candle[]): { tf: TF; medianSec: number } {
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(bars.length, 500); i++) {
    const d = bars[i].time - bars[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const medianSec = diffs[Math.floor(diffs.length / 2)] ?? 86_400;
  if (medianSec <= 90) return { tf: 'M1', medianSec };
  if (medianSec <= 420) return { tf: 'M5', medianSec };
  if (medianSec <= 1200) return { tf: 'M15', medianSec };
  if (medianSec <= 5400) return { tf: 'H1', medianSec };
  if (medianSec <= 21_600) return { tf: 'H4', medianSec };
  return { tf: 'D1', medianSec };
}

function aggregateBars(base: Candle[], bucketSec: number): Candle[] {
  const out: Candle[] = [];
  let curBucket = -1;
  let cur: Candle | null = null;
  for (const b of base) {
    const bucket = Math.floor(b.time / bucketSec) * bucketSec;
    if (bucket !== curBucket || !cur) {
      if (cur) out.push(cur);
      curBucket = bucket;
      cur = { time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

interface SimOrder {
  direction: 'BUY' | 'SELL';
  kind: TradePlan['action']['kind'];
  entry: number;
  sl: number;
  tp1: number;
  stopDistance: number;
  createdAt: number;
  ttlSec: number;
  filled: boolean;
}

interface ClosedTrade {
  year: number;
  grossR: number;
  costR: number;
  netR: number;
}

function buildQuote(symbol: string, price: number, spreadUsd: number, time: number): Quote {
  return {
    symbol,
    last: price,
    change: 0,
    changePct: 0,
    bid: price - spreadUsd / 2,
    ask: price + spreadUsd / 2,
    dayHigh: null,
    dayLow: null,
    updated: time,
  };
}

/** Resolve one open order against a single OHLC bar (conservative: SL before TP1 on ambiguity). */
function stepOrderOnBar(order: SimOrder, bar: Candle, feeBps: number): { done: false } | { done: true; trade: ClosedTrade | null } {
  if (!order.filled && bar.time - order.createdAt >= order.ttlSec) {
    return { done: true, trade: null }; // EXPIRED
  }

  if (!order.filled) {
    const touched =
      order.kind === 'BUY_STOP' || order.kind === 'SELL_LIMIT'
        ? bar.high >= order.entry
        : bar.low <= order.entry;
    if (!touched) return { done: false };
    order.filled = true;
  }

  const buy = order.direction === 'BUY';
  const hitSl = buy ? bar.low <= order.sl : bar.high >= order.sl;
  const hitTp = buy ? bar.high >= order.tp1 : bar.low <= order.tp1;
  if (!hitSl && !hitTp) return { done: false };

  const exit = hitSl ? order.sl : order.tp1;
  const grossR = (buy ? exit - order.entry : order.entry - exit) / order.stopDistance;
  const costUsd = ((order.entry + exit) / 2) * (feeBps / 10_000);
  const costR = costUsd / order.stopDistance;
  return {
    done: true,
    trade: {
      year: new Date(bar.time * 1000).getUTCFullYear(),
      grossR,
      costR,
      netR: grossR - costR,
    },
  };
}

interface RunConfig {
  label: string;
  rulesOverride?: Partial<SignalRules>;
  gridOverride?: Partial<PlanGrid>;
}

const SWING_BIAS_WEIGHT: Record<TF, number> = { D1: 3, H4: 3, H1: 2, M15: 1, M5: 1, M1: 0 };
const SCALP_BIAS_WEIGHT: Record<TF, number> = { D1: 1, H4: 1, H1: 2, M15: 2, M5: 3, M1: 1 };

function runSweep(
  symbol: string,
  style: Style,
  baseBars: Candle[],
  sourceTf: TF,
  feeBps: number,
  spreadBps: number,
  configs: RunConfig[],
  coarseMode: boolean,
  basisTfOverride?: TF,
  limitOnly = false,
): ClosedTrade[][] {
  const pair = getPairConfig(symbol);
  const profile = profileFor(style, pair.assetClass);
  const basisTf = coarseMode ? sourceTf : (basisTfOverride ?? profile.basisTf);
  const ttlSec = coarseMode
    ? TF_SECONDS[sourceTf]
    : basisTf === 'M15'
      ? 45 * 60
      : WAITING_TTL_SEC[style];
  const weights = style === 'scalp' ? SCALP_BIAS_WEIGHT : SWING_BIAS_WEIGHT;
  const weightSum = TIMEFRAMES.reduce((acc, tf) => acc + weights[tf], 0);

  // Build aligned TF series (coarse mode maps missing lower TFs to sourceTf).
  const seriesByTf = {} as Record<TF, Candle[]>;
  for (const tf of TIMEFRAMES) {
    seriesByTf[tf] = TF_SECONDS[tf] <= TF_SECONDS[sourceTf] ? baseBars : aggregateBars(baseBars, TF_SECONDS[tf]);
  }
  const decisionBars = seriesByTf[basisTf];
  const cursor: Record<TF, number> = { M1: 0, M5: 0, M15: 0, H1: 0, H4: 0, D1: 0 };

  const states = configs.map(() => ({
    closed: [] as ClosedTrade[],
    openBuy: null as SimOrder | null,
    openSell: null as SimOrder | null,
  }));
  let baseIdx = 0;

  for (let i = WINDOW_BARS; i < decisionBars.length - 1; i++) {
    const bar = decisionBars[i];
    const nextDecisionTime = decisionBars[i + 1].time;

    for (const tf of TIMEFRAMES) {
      const arr = seriesByTf[tf];
      while (cursor[tf] + 1 < arr.length && arr[cursor[tf] + 1].time <= bar.time) cursor[tf]++;
    }

    const ready = TIMEFRAMES.every((tf) => cursor[tf] + 1 >= WINDOW_BARS);
    if (ready) {
      const candles = {} as Record<TF, Candle[]>;
      for (const tf of TIMEFRAMES) {
        const end = cursor[tf] + 1;
        const slice = seriesByTf[tf].slice(end - WINDOW_BARS, end);
        candles[tf] = [
          ...slice,
          { time: bar.time + TF_SECONDS[tf], open: bar.close, high: bar.close, low: bar.close, close: bar.close, volume: 0 },
        ];
      }

      const mtf: TfSnapshot[] = TIMEFRAMES.map((tf) => buildSnapshot(candles[tf], tf));
      const bias = mtf.reduce((acc, s) => acc + s.trendScore * weights[s.tf], 0) / weightSum;
      const dir: 'BUY' | 'SELL' | null = bias >= 0.25 ? 'BUY' : bias <= -0.25 ? 'SELL' : null;

      if (dir !== null && states.some((st) => (dir === 'BUY' ? st.openBuy === null : st.openSell === null))) {
        const levels =
          style === 'scalp'
            ? buildLevels(candles.H1, candles.M15, candles.H4, bar.close, pair)
            : buildLevels(candles.H4, candles.H1, candles.D1, bar.close, pair);
        const patterns = [
          ...detectPatterns(candles.M5, 'M5'),
          ...detectPatterns(candles.M15, 'M15'),
          ...detectPatterns(candles.H1, 'H1'),
          ...detectPatterns(candles.H4, 'H4', 2),
        ];
        const entryHist = macd(candles[basisTf].map((c) => c.close)).hist;
        const precomputed = { mtf, levels, patterns, entryHist };
        const spreadUsd = Math.max(pair.minMove, bar.close * (spreadBps / 10_000));
        const quote = buildQuote(symbol, bar.close, spreadUsd, bar.time);

        for (let c = 0; c < configs.length; c++) {
          const st = states[c];
          if (dir === 'BUY' ? st.openBuy !== null : st.openSell !== null) continue;
          const cfg = configs[c];
          const analysis = computeAnalysis({
            symbol,
            quote,
            candles,
            tvRatings: EMPTY_RATINGS,
            events: [],
            style,
            basisTfOverride: basisTf,
            nowSec: bar.time,
            rulesOverride: cfg.rulesOverride,
            gridOverride: cfg.gridOverride,
            precomputed,
          });
          const { plan } = analysis;
          if (
            plan.verdict !== 'WAIT' &&
            (!limitOnly || plan.action.kind === 'BUY_LIMIT' || plan.action.kind === 'SELL_LIMIT') &&
            plan.entry !== null &&
            plan.sl !== null &&
            plan.tp1 !== null &&
            plan.stopDistance !== null &&
            plan.stopDistance > 0
          ) {
            const order: SimOrder = {
              direction: plan.verdict,
              kind: plan.action.kind,
              entry: plan.entry,
              sl: plan.sl,
              tp1: plan.tp1,
              stopDistance: plan.stopDistance,
              createdAt: bar.time,
              ttlSec,
              filled: plan.action.kind === 'MARKET',
            };
            if (plan.verdict === 'BUY') st.openBuy = order;
            else st.openSell = order;
          }
        }
      }
    }

    while (baseIdx < baseBars.length && baseBars[baseIdx].time <= bar.time) baseIdx++;
    while (baseIdx < baseBars.length && baseBars[baseIdx].time <= nextDecisionTime) {
      const fine = baseBars[baseIdx++];
      for (const st of states) {
        if (st.openBuy) {
          const r = stepOrderOnBar(st.openBuy, fine, feeBps);
          if (r.done) {
            if (r.trade) st.closed.push(r.trade);
            st.openBuy = null;
          }
        }
        if (st.openSell) {
          const r = stepOrderOnBar(st.openSell, fine, feeBps);
          if (r.done) {
            if (r.trade) st.closed.push(r.trade);
            st.openSell = null;
          }
        }
      }
    }
  }

  return states.map((s) => s.closed);
}

function summarize(trades: ClosedTrade[]) {
  let wins = 0;
  let gross = 0;
  let cost = 0;
  let net = 0;
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  let streak = 0;
  let maxStreak = 0;
  for (const t of trades) {
    if (t.netR > 0) {
      wins++;
      streak = 0;
    } else {
      streak++;
      if (streak > maxStreak) maxStreak = streak;
    }
    gross += t.grossR;
    cost += t.costR;
    net += t.netR;
    eq += t.netR;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDd) maxDd = peak - eq;
  }
  const n = trades.length || 1;
  return {
    count: trades.length,
    winPct: (wins / n) * 100,
    grossAvg: gross / n,
    costAvg: cost / n,
    netAvg: net / n,
    netTotal: net,
    maxDd,
    maxStreak,
  };
}

function printReport(label: string, trades: ClosedTrade[]): void {
  const s = summarize(trades);
  console.log(`\n=== ${label} ===`);
  if (s.count === 0) {
    console.log('Tidak ada trade tertutup.');
    return;
  }
  console.log(
    `Closed: ${s.count} | Win: ${s.winPct.toFixed(1)}% | Gross: ${s.grossAvg >= 0 ? '+' : ''}${s.grossAvg.toFixed(3)}R | Cost: ${s.costAvg.toFixed(3)}R | Net/trade: ${s.netAvg >= 0 ? '+' : ''}${s.netAvg.toFixed(3)}R | Total: ${s.netTotal >= 0 ? '+' : ''}${s.netTotal.toFixed(1)}R | MaxDD: ${s.maxDd.toFixed(1)}R | MaxStreak: ${s.maxStreak}`,
  );

  const byYear = new Map<number, ClosedTrade[]>();
  for (const t of trades) {
    const arr = byYear.get(t.year) ?? [];
    arr.push(t);
    byYear.set(t.year, arr);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const parts = years.map((y) => {
    const ys = summarize(byYear.get(y)!);
    return `${y}:${ys.netAvg >= 0 ? '+' : ''}${ys.netAvg.toFixed(2)}(${ys.count})`;
  });
  console.log(`Per tahun [NetR(n)]: ${parts.join(' | ')}`);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const pair = getPairConfig(args.symbol);
  let bars = loadCsv(args.file);
  if (args.from && Number.isFinite(args.from)) {
    bars = bars.filter((b) => b.time >= args.from!);
  }
  const { tf: sourceTf, medianSec } = detectSourceTf(bars);
  const targetTf = args.basisTf ?? profileFor(args.style, pair.assetClass).basisTf;
  const coarse = TF_SECONDS[sourceTf] > TF_SECONDS[targetTf];

  const first = new Date(bars[0].time * 1000).toISOString().slice(0, 10);
  const last = new Date(bars[bars.length - 1].time * 1000).toISOString().slice(0, 10);
  console.log(
    `Data: ${args.file}\nPair: ${pair.symbol} | Bars: ${bars.length} (${first} s/d ${last}) | Resolusi terdeteksi: ${sourceTf} (~${Math.round(medianSec / 60)}m) | Style: ${args.style} (basis ${targetTf}${args.limitOnly ? ', limit-only' : ''}) | Spread: ${args.spreadBps} bps | Fee: ${args.feeBps} bps`,
  );

  if (coarse && !args.allowCoarse) {
    console.error(
      `\n[PERINGATAN] Resolusi file (${sourceTf}) lebih kasar dari basis style ${args.style} (${targetTf}).\n` +
        `Data harian (D1) tidak memiliki bar M1/M5/M15/H1/H4 sehingga TIDAK valid untuk mengkalibrasi SL/TP intraday, TTL (1h/10m), atau urutan SL vs TP.\n` +
        `Solusi:\n` +
        `  1. Gunakan CSV intraday (M1/M5/H1) untuk kalibrasi akurat, ATAU\n` +
        `  2. Tambah flag --allow-coarse untuk menjalankan proxy D1 kasar saja.`,
    );
    process.exit(2);
  }

  if (coarse) {
    console.warn(`\n[MODE PROXY D1 KASAR] Hasil di bawah memakai bar D1 untuk seluruh TF — hanya indikasi kasar, BUKAN kalibrasi ${targetTf}.`);
  }

  const configs: RunConfig[] = args.sweep
    ? [
        { label: `Baseline (${args.style})` },
        { label: 'minPoints=5', rulesOverride: { minPoints: 5 } },
        { label: 'minPoints=7', rulesOverride: { minPoints: 7 } },
        { label: 'tp1=2.0R', gridOverride: { tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'tp1=2.5R', gridOverride: { tp1Risk: 2.5, tp2Risk: 3.5 } },
        { label: 'clamp=[1.5,3.5]', gridOverride: { clamp: [1.5, 3.5] } },
        { label: 'clamp=[2.0,4.0]', gridOverride: { clamp: [2.0, 4.0] } },
        { label: 'clamp=[2.5,5.0]', gridOverride: { clamp: [2.5, 5.0] } },
        { label: 'clamp=[3.0,6.0] minStop=2.0', gridOverride: { clamp: [3.0, 6.0], minStop: 2.0 } },
        { label: 'clamp=[3.5,7.0] minStop=2.5', gridOverride: { clamp: [3.5, 7.0], minStop: 2.5 } },
        { label: 'clamp=[2.0,4.0] + tp1=2.0R', gridOverride: { clamp: [2.0, 4.0], tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'clamp=[2.5,5.0] + tp1=2.0R', gridOverride: { clamp: [2.5, 5.0], tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'clamp=[3.0,6.0] minStop=2.0 + tp1=2.0R', gridOverride: { clamp: [3.0, 6.0], minStop: 2.0, tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'clamp=[3.5,7.0] minStop=2.5 + tp1=2.0R', gridOverride: { clamp: [3.5, 7.0], minStop: 2.5, tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'minPoints=7 + clamp=[2.0,4.0]', rulesOverride: { minPoints: 7 }, gridOverride: { clamp: [2.0, 4.0] } },
        { label: 'minPoints=7 + tp1=2.0R', rulesOverride: { minPoints: 7 }, gridOverride: { tp1Risk: 2.0, tp2Risk: 3.0 } },
        { label: 'nearEma=1.25 + clamp=[2.0,4.0]', rulesOverride: { nearEma: 1.25, chaseEma: 3.0 }, gridOverride: { clamp: [2.0, 4.0] } },
      ]
    : [{ label: `Baseline (${args.style})` }];

  const results = runSweep(pair.symbol, args.style, bars, sourceTf, args.feeBps, args.spreadBps, configs, coarse, args.basisTf, args.limitOnly);
  configs.forEach((cfg, idx) => printReport(cfg.label, results[idx]));
}

main();
