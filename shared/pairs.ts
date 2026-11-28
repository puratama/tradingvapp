/**
 * Pair registry & asset-class defaults (shared between server and client).
 * Pure module — no node: or DOM imports.
 */

export type AssetClass = 'gold' | 'crypto' | 'forex';

export interface PairConfig {
  symbol: string;
  label: string;
  name: string;
  assetClass: AssetClass;
  decimals: number;
  minMove: number;
  /** Standard contract size per 1.00 lot (XAU=100 oz, BTC=1 BTC, FX=100k units). */
  contractSize: number;
  unitLabel: string;
  /** Psychological round-number spacing and major multiple. */
  roundStep: number;
  roundMajor: number;
  /** Minimum ATR safety floor and price-equality threshold for MARKET orders. */
  atrFloor: number;
  marketEps: number;
  /** Currencies whose high-impact releases directly drive this pair. */
  newsCurrencies: string[];
}

export const KNOWN_PAIRS: Record<string, PairConfig> = {
  'OANDA:XAUUSD': {
    symbol: 'OANDA:XAUUSD',
    label: 'XAUUSD',
    name: 'Gold / USD',
    assetClass: 'gold',
    decimals: 2,
    minMove: 0.01,
    contractSize: 100,
    unitLabel: 'oz',
    roundStep: 10,
    roundMajor: 50,
    atrFloor: 0.05,
    marketEps: 0.02,
    newsCurrencies: ['USD'],
  },
  'COINBASE:BTCUSD': {
    symbol: 'COINBASE:BTCUSD',
    label: 'BTCUSD',
    name: 'Bitcoin / USD',
    assetClass: 'crypto',
    decimals: 2,
    minMove: 0.01,
    contractSize: 1,
    unitLabel: 'BTC',
    roundStep: 500,
    roundMajor: 1000,
    atrFloor: 1,
    marketEps: 1,
    newsCurrencies: ['USD'],
  },
  'COINBASE:ETHUSD': {
    symbol: 'COINBASE:ETHUSD',
    label: 'ETHUSD',
    name: 'Ethereum / USD',
    assetClass: 'crypto',
    decimals: 2,
    minMove: 0.01,
    contractSize: 1,
    unitLabel: 'ETH',
    roundStep: 50,
    roundMajor: 100,
    atrFloor: 0.5,
    marketEps: 0.5,
    newsCurrencies: ['USD'],
  },
  'OANDA:EURUSD': {
    symbol: 'OANDA:EURUSD',
    label: 'EURUSD',
    name: 'Euro / USD',
    assetClass: 'forex',
    decimals: 5,
    minMove: 0.00001,
    contractSize: 100_000,
    unitLabel: 'unit',
    roundStep: 0.005,
    roundMajor: 0.01,
    atrFloor: 0.0001,
    marketEps: 0.0002,
    newsCurrencies: ['EUR', 'USD'],
  },
  'OANDA:GBPUSD': {
    symbol: 'OANDA:GBPUSD',
    label: 'GBPUSD',
    name: 'Pound / USD',
    assetClass: 'forex',
    decimals: 5,
    minMove: 0.00001,
    contractSize: 100_000,
    unitLabel: 'unit',
    roundStep: 0.005,
    roundMajor: 0.01,
    atrFloor: 0.0001,
    marketEps: 0.0002,
    newsCurrencies: ['GBP', 'USD'],
  },
  'OANDA:USDJPY': {
    symbol: 'OANDA:USDJPY',
    label: 'USDJPY',
    name: 'USD / Yen',
    assetClass: 'forex',
    decimals: 3,
    minMove: 0.001,
    contractSize: 100_000,
    unitLabel: 'unit',
    roundStep: 0.5,
    roundMajor: 1,
    atrFloor: 0.01,
    marketEps: 0.02,
    newsCurrencies: ['USD', 'JPY'],
  },
};

export const DEFAULT_PAIR_SYMBOLS = ['OANDA:XAUUSD', 'COINBASE:BTCUSD'];

/** Resolve a symbol to its config; unknown symbols fall back to inferred defaults. */
export function getPairConfig(symbol: string): PairConfig {
  const known = KNOWN_PAIRS[symbol];
  if (known) return known;

  const rawTicker = (symbol.split(':')[1] ?? symbol).toUpperCase();
  const isJpy = rawTicker.endsWith('JPY');
  const isCrypto = /^(BTC|ETH|SOL|XRP|BNB|ADA|DOGE)/.test(rawTicker);
  const isGold = rawTicker.startsWith('XAU');

  if (isGold) {
    return { ...KNOWN_PAIRS['OANDA:XAUUSD'], symbol, label: rawTicker };
  }
  if (isCrypto) {
    const unit = rawTicker.replace(/(USDT|USDC|USD)$/, '') || rawTicker;
    return {
      symbol,
      label: rawTicker,
      name: rawTicker,
      assetClass: 'crypto',
      decimals: 2,
      minMove: 0.01,
      contractSize: 1,
      unitLabel: unit,
      roundStep: 100,
      roundMajor: 500,
      atrFloor: 0.5,
      marketEps: 0.5,
      newsCurrencies: ['USD'],
    };
  }
  const base = rawTicker.slice(0, 3);
  const quote = rawTicker.slice(3, 6);
  const newsCurrencies = [base, quote].filter((c) => c.length === 3);
  return {
    symbol,
    label: rawTicker,
    name: rawTicker,
    assetClass: 'forex',
    decimals: isJpy ? 3 : 5,
    minMove: isJpy ? 0.001 : 0.00001,
    contractSize: 100_000,
    unitLabel: 'unit',
    roundStep: isJpy ? 0.5 : 0.005,
    roundMajor: isJpy ? 1 : 0.01,
    atrFloor: isJpy ? 0.01 : 0.0001,
    marketEps: isJpy ? 0.02 : 0.0002,
    newsCurrencies: newsCurrencies.length > 0 ? newsCurrencies : ['USD'],
  };
}

export function roundPrice(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
