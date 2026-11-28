/** Shared domain types between server and client. */

export type TF = 'M1' | 'M5' | 'M15' | 'H1' | 'H4' | 'D1';

/** Trade style: swing sizes stops on H1 ATR, scalp on M5 ATR. */
export type EntryStyle = 'swing' | 'scalp';

export const TIMEFRAMES: TF[] = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1'];

export interface Candle {
  /** Bar open time, Unix seconds UTC. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Quote {
  symbol: string;
  last: number;
  change: number;
  changePct: number;
  bid: number | null;
  ask: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  updated: number;
}

export type Trend = 'UP' | 'DOWN' | 'RANGE';

export interface TfSnapshot {
  tf: TF;
  trend: Trend;
  /** Weighted trend score in [-1, 1]. */
  trendScore: number;
  close: number;
  ema20: number;
  ema50: number;
  ema200: number;
  rsi: number;
  macdHist: number;
  atr: number;
}

export interface Level {
  price: number;
  kind: 'support' | 'resistance' | 'round' | 'pdh' | 'pdl';
  label: string;
  /** 1 minor .. 3 major */
  strength: number;
}

export interface Pattern {
  name: string;
  direction: 'bull' | 'bear' | 'neutral';
  tf: TF;
  /** Bar time (Unix seconds) the pattern completed on. */
  time: number;
  note: string;
}

/** Order type to place at the broker, or HOLD when no order should be placed. */
export type ActionKind = 'BUY_LIMIT' | 'BUY_STOP' | 'SELL_LIMIT' | 'SELL_STOP' | 'MARKET' | 'HOLD';

/** Execution instruction for a trade plan. */
export interface PlanAction {
  kind: ActionKind;
  /** Short label, e.g. "Buy Limit". */
  label: string;
  /** Indonesian instruction: what to place and when it fills. */
  note: string;
}

export interface TradePlan {
  verdict: 'BUY' | 'SELL' | 'WAIT';
  confidence: number;
  setupType: string;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  rr1: number | null;
  rr2: number | null;
  /** ATR-based stop distance in USD (also risk per 1.0 lot). */
  stopDistance: number | null;
  /** Timeframe whose ATR sized the stop — differs for scalp vs swing plans. */
  basisTf: TF;
  /** Quote spread (ask − bid) in USD; added to the stop distance as trading cost. */
  spread: number | null;
  /** Execution instruction: order type to place + Indonesian keterangan. */
  action: PlanAction;
}

/** Lifecycle of a recorded signal: WAITING until the entry is touched, then
 *  RUNNING until SL or TP (tp1) is hit. Market fills start RUNNING; unfilled
 *  orders that never reach their entry expire after an hour. */
export type TradeStatus = 'WAITING' | 'RUNNING' | 'TP_HIT' | 'SL_HIT' | 'EXPIRED';

/** A BUY/SELL signal recorded as a trackable trade (levels from its TradePlan). */
export interface TradeRecord {
  symbol: string;
  id: string;
  /** Unix seconds when the signal was generated. */
  createdAt: number;
  closedAt: number | null;
  status: TradeStatus;
  direction: 'BUY' | 'SELL';
  /** Execution instruction at signal time. */
  action: PlanAction;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number | null;
  /** Limit/stop orders only activate once price touches entry. */
  filled: boolean;
  exitPrice: number | null;
  confidence: number;
  setupType: string;
  /** TF whose ATR sized the stop; also decides the unfilled-order TTL. */
  basisTf: TF;
  reasons: string[];
}

export interface NewsEvent {
  id: string;
  title: string;
  currency: string;
  /** Localized ISO timestamp with offset. */
  date: string;
  timestamp: number;
  impact: 'High' | 'Medium' | 'Low';
  forecast: string;
  previous: string;
  actual: string;
  impactContext: {
    relevance: 'langsung' | 'tidak langsung';
    whyItMatters: string;
    typicalEffect: string;
  };
}

export interface NewsRisk {
  level: 'none' | 'caution' | 'high';
  note: string;
  nextHighImpact: NewsEvent | null;
}

export interface Analysis {
  symbol: string;
  quote: Quote | null;
  generatedAt: number;
  plan: TradePlan;
  reasons: string[];
  warnings: string[];
  mtf: TfSnapshot[];
  levels: Level[];
  patterns: Pattern[];
  newsRisk: NewsRisk;
}
