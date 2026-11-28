/**
 * XAUUSD Decision Desk — REST API.
 * All market data flows through the MCP client (server/mcp.ts).
 */
import './env.js'; // must stay first: later imports read process.env at load time
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callTool, mcpHealth, onQuotePush, startQuoteStream } from './mcp.js';
import { computeAnalysis } from './analysis/signal.js';
import type { Style } from './analysis/signal.js';
import { fetchCalendar } from './news/enrich.js';
import { listTrades, recordSignal, resolveTrades } from './trades.js';
import { TIMEFRAMES } from '../shared/types.js';
import { DEFAULT_PAIR_SYMBOLS, getPairConfig } from '../shared/pairs.js';
import type { Analysis, Candle, NewsEvent, Quote, TF } from '../shared/types.js';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';
const FALLBACK_SYMBOL = process.env.XAUUSD_SYMBOL ?? 'OANDA:XAUUSD';
const CONFIGURED_SYMBOLS = Array.from(
  new Set(
    process.env.SYMBOLS
      ? process.env.SYMBOLS.split(',').map((s) => s.trim()).filter(Boolean)
      : [FALLBACK_SYMBOL, ...DEFAULT_PAIR_SYMBOLS.filter((s) => s !== FALLBACK_SYMBOL)],
  ),
);
const DEFAULT_SYMBOL = CONFIGURED_SYMBOLS[0] ?? FALLBACK_SYMBOL;
const PAIR_LIST = CONFIGURED_SYMBOLS.map(getPairConfig);
const TF_INTERVAL: Record<TF, string> = { M1: '1m', M5: '5m', M15: '15m', H1: '1h', H4: '4h', D1: '1D' };
const BARS_FOR_ANALYSIS = 300;
const styleFromEnv = (): Style => (process.env.ENTRY_STYLE === 'scalp' ? 'scalp' : 'swing');

interface RawBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface RawQuote {
  lp?: number;
  rtc?: number;
  ch?: number;
  chp?: number;
  bid?: number;
  ask?: number;
  high_price?: number;
  low_price?: number;
}

function parseTf(value: unknown): TF {
  return TIMEFRAMES.includes(value as TF) ? (value as TF) : 'H1';
}

function parseSymbol(value: unknown): string {
  return typeof value === 'string' && CONFIGURED_SYMBOLS.includes(value) ? value : DEFAULT_SYMBOL;
}

async function fetchCandles(symbol: string, tf: TF, count: number): Promise<Candle[]> {
  const { data } = await callTool<{ symbol: string; bars: RawBar[] }>('get_ohlcv', {
    symbol,
    interval: TF_INTERVAL[tf],
    count,
  });
  return (data.bars ?? []).map((b) => ({
    time: b.time,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));
}

/** Map wire quote (bridge `lp`/`ch`/…) to the domain Quote. */
function toQuote(symbol: string, raw: RawQuote): Quote {
  return {
    symbol,
    last: raw.lp ?? raw.rtc ?? 0,
    change: raw.ch ?? 0,
    changePct: raw.chp ?? 0,
    bid: raw.bid ?? null,
    ask: raw.ask ?? null,
    dayHigh: raw.high_price ?? null,
    dayLow: raw.low_price ?? null,
    updated: Math.floor(Date.now() / 1000),
  };
}

async function fetchQuote(symbol: string): Promise<Quote | null> {
  try {
    const { data } = await callTool<RawQuote & { symbol: string }>('get_quote', { symbol });
    return toQuote(symbol, data);
  } catch {
    return null;
  }
}

/** TradingView rating shape varies; extract an [-2..2] aggregate per timeframe. */
function extractRating(raw: unknown): Record<TF, number | null> {
  const out: Record<TF, number | null> = { M1: null, M5: null, M15: null, H1: null, H4: null, D1: null };
  const keyFor: Record<TF, string> = { M1: '1', M5: '5', M15: '15', H1: '60', H4: '240', D1: '1D' };
  if (!raw || typeof raw !== 'object') return out;
  const table = raw as Record<string, unknown>;
  for (const tf of TIMEFRAMES) {
    const entry = table[keyFor[tf]] ?? table[tf];
    if (!entry || typeof entry !== 'object') continue;
    const all = (entry as Record<string, unknown>).All;
    if (typeof all === 'number') out[tf] = all;
    else if (all && typeof all === 'object') {
      const score = (all as Record<string, unknown>).rating ?? (all as Record<string, unknown>).score;
      if (typeof score === 'number') out[tf] = score;
    }
  }
  return out;
}

async function fetchRatings(symbol: string): Promise<Record<TF, number | null>> {
  try {
    const { data } = await callTool<unknown>('get_technical_analysis', { symbol });
    return extractRating(data);
  } catch {
    return { M1: null, M5: null, M15: null, H1: null, H4: null, D1: null };
  }
}

interface AnalysisCache {
  value: Analysis;
  generatedAtMs: number;
}
/** Analysis is computed per entry style; the stream ticker keeps 'swing'. */
const analysisCaches = new Map<string, AnalysisCache>();
const analysisInFlight = new Map<string, Promise<Analysis>>();

/** A cached analysis is never served older than MAX; the stream ticker may
 *  recompute sooner (down to MIN) when the price has moved materially. */
const ANALYSIS_MIN_AGE_MS = 8_000;
const ANALYSIS_MAX_AGE_MS = 20_000;

async function computeAnalysisFull(symbol: string, style?: Style): Promise<Analysis> {
  const [candleSets, quote, ratings, events] = await Promise.all([
    Promise.all(TIMEFRAMES.map((tf) => fetchCandles(symbol, tf, BARS_FOR_ANALYSIS))),
    fetchQuote(symbol),
    fetchRatings(symbol),
    fetchCalendar({ hoursBehind: 2, hoursAhead: 24 * 8, symbol }),
  ]);

  const candles = Object.fromEntries(TIMEFRAMES.map((tf, i) => [tf, candleSets[i]])) as Record<TF, Candle[]>;
  const value = computeAnalysis({ symbol, quote, candles, tvRatings: ratings, events, style });
  analysisCaches.set(`${symbol}:${style ?? styleFromEnv()}`, { value, generatedAtMs: Date.now() });
  await recordSignal(value, value.generatedAt);
  return value;
}

/** Single-flight per (symbol, style): the REST handler and stream ticker share one compute. */
async function getAnalysis(symbol: string, style?: Style): Promise<Analysis> {
  const key = `${symbol}:${style ?? styleFromEnv()}`;
  const cached = analysisCaches.get(key);
  if (cached && Date.now() - cached.generatedAtMs < ANALYSIS_MAX_AGE_MS) return cached.value;
  const inFlight = analysisInFlight.get(key);
  if (inFlight) return inFlight;
  const next = computeAnalysisFull(symbol, style).finally(() => analysisInFlight.delete(key));
  analysisInFlight.set(key, next);
  return next;
}

const app = express();

app.get('/api/health', async (_req, res) => {
  const mcp = await mcpHealth();
  res.json({ ok: mcp.connected, symbol: DEFAULT_SYMBOL, pairs: PAIR_LIST, mcp, ts: Date.now() });
});

app.get('/api/quote', async (req, res) => {
  res.json(await fetchQuote(parseSymbol(req.query.symbol)));
});

app.get('/api/candles', async (req, res, next) => {
  try {
    const symbol = parseSymbol(req.query.symbol);
    const tf = parseTf(req.query.tf);
    const count = Math.min(Math.max(Number(req.query.count ?? 300) || 300, 50), 5000);
    res.json({ symbol, tf, bars: await fetchCandles(symbol, tf, count) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/analysis', async (req, res, next) => {
  try {
    const symbol = parseSymbol(req.query.symbol);
    res.json(await getAnalysis(symbol, req.query.style === 'scalp' ? 'scalp' : undefined));
  } catch (err) {
    next(err);
  }
});

app.get('/api/news', async (req, res, next) => {
  try {
    const symbol = parseSymbol(req.query.symbol);
    const hours = Math.min(Math.max(Number(req.query.hours ?? 168) || 168, 1), 24 * 31);
    const impact = String(req.query.impact ?? 'all').toLowerCase();
    const events: NewsEvent[] = await fetchCalendar({ hoursBehind: 6, hoursAhead: hours, symbol });
    const filtered = impact === 'all' ? events : events.filter((ev) => ev.impact.toLowerCase() === impact);
    res.json({ count: filtered.length, events: filtered });
  } catch (err) {
    next(err);
  }
});

app.get('/api/trades', async (req, res, next) => {
  try {
    const symbol = parseSymbol(req.query.symbol);
    await resolveTrades(await fetchQuote(symbol), Math.floor(Date.now() / 1000), symbol);
    res.json(await listTrades(symbol));
  } catch (err) {
    next(err);
  }
});

// ---- Realtime push (SSE): quote on every price tick, analysis on change ----
const QUOTE_TICK_MS = 3_000;
const HEARTBEAT_EVERY_TICKS = 5; // ": hb" keep-alive comment every 15s

const streamClients = new Map<express.Response, string>();
let streamTimer: NodeJS.Timeout | undefined = undefined;
let streamTicks = 0;
const lastQuotePushed = new Map<string, Quote>();

function broadcast(symbol: string, event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, clientSym] of streamClients) {
    if (clientSym === symbol) res.write(payload);
  }
}

/** Recompute the plan once price moved ~0.2×ATR of the plan's own basis TF:
 *  an M5 scalp plan needs a far tighter trigger than an H1 swing plan. */
function analysisPriceMoved(analysis: Analysis, price: number): boolean {
  const pair = getPairConfig(analysis.symbol);
  const basisTf = analysis.plan.basisTf;
  const atrBasis = analysis.mtf.find((m) => m.tf === basisTf)?.atr ?? 0;
  const threshold = Math.max(0.2 * atrBasis, pair.minMove * 25);
  const ref = analysis.quote?.last ?? null;
  return ref !== null && Math.abs(price - ref) >= threshold;
}

async function streamTickSymbol(symbol: string): Promise<void> {
  const quote = await fetchQuote(symbol);
  const prev = lastQuotePushed.get(symbol);
  if (quote && (quote.last !== prev?.last || quote.bid !== prev?.bid || quote.ask !== prev?.ask)) {
    lastQuotePushed.set(symbol, quote);
    broadcast(symbol, 'quote', quote);
  }

  await tickTrades(quote, symbol);
  const cached = analysisCaches.get(`${symbol}:${styleFromEnv()}`) ?? null;
  const ageMs = cached ? Date.now() - cached.generatedAtMs : Number.POSITIVE_INFINITY;
  const moved = cached !== null && quote !== null && analysisPriceMoved(cached.value, quote.last);
  if (!cached || ageMs >= ANALYSIS_MAX_AGE_MS || (moved && ageMs >= ANALYSIS_MIN_AGE_MS)) {
    broadcast(symbol, 'analysis', await getAnalysis(symbol));
  }
}

async function streamTick(): Promise<void> {
  const activeSymbols = new Set(streamClients.values());
  await Promise.all([...activeSymbols].map((sym) => streamTickSymbol(sym)));
}

// Bridge quote ticks: push to clients instantly and resolve trade SL/TP.
onQuotePush(({ symbol, quote }) => {
  if (!CONFIGURED_SYMBOLS.includes(symbol)) return;
  const q = toQuote(symbol, (quote ?? {}) as RawQuote);
  lastQuotePushed.set(symbol, q);
  broadcast(symbol, 'quote', q);
  void tickTrades(q, symbol);
});

/** Resolve SL/TP for open trades of one symbol, then push the list when it changed. */
async function tickTrades(q: Quote | null, symbol: string): Promise<void> {
  if (await resolveTrades(q, Math.floor(Date.now() / 1000), symbol)) {
    broadcast(symbol, 'trades', await listTrades(symbol));
  }
}

function startStream(): void {
  if (streamTimer) return;
  streamTimer = setInterval(() => {
    streamTicks += 1;
    if (streamTicks % HEARTBEAT_EVERY_TICKS === 0) {
      for (const res of streamClients.keys()) res.write(': hb\n\n');
    }
    streamTick().catch((err) => {
      console.error('[api] stream tick:', err instanceof Error ? err.message : err);
    });
  }, QUOTE_TICK_MS);
}

function stopStream(): void {
  clearInterval(streamTimer);
  streamTimer = undefined;
}

app.get('/api/stream', (req, res) => {
  const symbol = parseSymbol(req.query.symbol);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  streamClients.set(res, symbol);
  startStream();
  startQuoteStream(symbol).catch((err) => {
    console.error('[api] quote stream:', err instanceof Error ? err.message : err);
  });

  // Initial snapshot so clients render immediately (also delivered on SSE reconnect).
  void (async () => {
    try {
      const [quote, analysis] = await Promise.all([fetchQuote(symbol), getAnalysis(symbol)]);
      if (quote) {
        lastQuotePushed.set(symbol, quote);
        res.write(`event: quote\ndata: ${JSON.stringify(quote)}\n\n`);
      }
      res.write(`event: analysis\ndata: ${JSON.stringify(analysis)}\n\n`);
    } catch (err) {
      console.error('[api] stream snapshot:', err instanceof Error ? err.message : err);
    }
  })();
  req.on('close', () => {
    streamClients.delete(res);
    if (streamClients.size === 0) stopStream();
  });
});

// Serve the built client in production.
const clientDist = path.resolve(fileURLToPath(new URL('..', import.meta.url)), 'client/dist');
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error('[api]', message);
  res.status(500).json({ error: message });
});

app.listen(PORT, HOST, () => {
  console.error(`[api] Multi-Pair Decision Desk listening on http://${HOST}:${PORT} (pairs ${CONFIGURED_SYMBOLS.join(', ')})`);
});
