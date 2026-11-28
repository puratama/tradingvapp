import { useState } from 'react';
import type { Analysis, EntryStyle, Quote, TF } from '../../shared/types';
import { TIMEFRAMES } from '../../shared/types';
import { DEFAULT_PAIR_SYMBOLS, getPairConfig, type PairConfig } from '../../shared/pairs';
import { useAnalysis, useCandles, useHealth, useNews, useNow, useQuote, useTrades } from './lib/api';
import { countdown, fmtDateWib, fmtPrice, fmtTimeWib } from './lib/format';
import Chart from './components/Chart';
import Modal from './components/Modal';
import SignalPanel from './components/SignalPanel';
import RiskCalculator from './components/RiskCalculator';
import NewsPanel from './components/NewsPanel';
import DecisionModal from './components/DecisionModal';
import TradeHistory, { TradeDetail } from './components/TradeHistory';
import { LevelLadder, TfReadings } from './components/MarketReadings';
import {
  CalendarDays,
  ChartCandlestick,
  ChevronDown,
  History,
  Info,
  Layers,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import AppShell, { PageHeader, type NavGroup } from './ui/AppShell';
import Button, { Segmented } from './ui/Button';
import { Chip, Dot } from './ui/Chip';
import { NUM } from './ui/styles';

type DetailKind = 'signal' | 'risk' | 'news' | null;
type View = 'chart' | 'research' | 'history';

const NAV: NavGroup<View>[] = [
  {
    label: 'Analisis',
    items: [
      { id: 'chart', label: 'Chart & Sinyal', icon: ChartCandlestick },
      { id: 'research', label: 'Level & Indikator', icon: Layers },
      { id: 'history', label: 'Riwayat Trade', icon: History },
    ],
  },
];

const DETAIL_TITLE: Record<Exclude<DetailKind, null>, { title: string; subtitle: string; size: string }> = {
  signal: { title: 'Sinyal entry', subtitle: 'Keputusan entry, level, dan alasan konfluensi', size: 'max-w-2xl' },
  risk: { title: 'Kalkulator risiko', subtitle: 'Ukuran posisi berdasarkan modal dan jarak SL', size: 'max-w-lg' },
  news: { title: 'Kalender ekonomi', subtitle: 'Event makro berdampak ke pergerakan pair dalam 7 hari ke depan', size: 'max-w-2xl' },
};

function pairDisplayName(pair: PairConfig): string {
  const names: Record<string, string> = {
    XAUUSD: 'Emas',
    BTCUSD: 'Bitcoin',
    ETHUSD: 'Ethereum',
    EURUSD: 'Euro / Dolar AS',
    GBPUSD: 'Pound / Dolar AS',
    USDJPY: 'Dolar AS / Yen',
  };
  return names[pair.label] ?? pair.name;
}

/** Pair selector and live market summary. */
function Topbar({
  quote,
  healthOk,
  pair,
  pairs,
  onSelectPair,
}: {
  quote: Quote | null;
  healthOk: boolean;
  pair: PairConfig;
  pairs: PairConfig[];
  onSelectPair: (symbol: string) => void;
}) {
  const now = useNow();
  const up = (quote?.change ?? 0) >= 0;

  return (
    <>
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5">
        <label htmlFor="market-pair" className="sr-only">Pilih aset</label>
        <div className="group relative flex h-8 w-[138px] min-w-0 shrink-0 items-center gap-2 rounded border border-line bg-surface-2 pl-2 pr-7 transition-colors hover:border-line-strong focus-within:ring-1 focus-within:ring-accent/50 sm:h-9 sm:w-[190px] sm:pl-2.5">
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[11px] font-semibold text-fg sm:text-xs">{pairDisplayName(pair)}</span>
            <span className="block text-[9px] leading-3 text-faint">{pair.label}</span>
          </span>
          <ChevronDown size={13} className="absolute right-2 text-muted" aria-hidden />
          <select
            id="market-pair"
            aria-label="Pilih pasar atau aset"
            value={pair.symbol}
            onChange={(e) => onSelectPair(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          >
            {pairs.map((p) => (
              <option key={p.symbol} value={p.symbol}>
                {pairDisplayName(p)} · {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="ml-2 flex min-w-0 items-baseline gap-1.5 border-l border-line pl-2 sm:ml-3 sm:pl-3">
        <span className={`${NUM} truncate text-sm font-semibold text-fg sm:text-base`}>{fmtPrice(quote?.last, pair.decimals)}</span>
        <span className={`${NUM} hidden items-center gap-0.5 text-[10px] font-medium md:flex ${up ? 'text-bull' : 'text-bear'}`}>
          {up ? <TrendingUp size={10} strokeWidth={2} aria-hidden /> : <TrendingDown size={10} strokeWidth={2} aria-hidden />}
          {quote ? `${quote.change.toFixed(pair.decimals)} (${quote.changePct.toFixed(2)}%)` : '—'}
        </span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
        <span className="hidden items-center gap-1 text-[10px] text-faint lg:flex">
          <Dot tone={healthOk ? 'bull' : 'bear'} pulse={healthOk} />
          {healthOk ? 'Data aktif' : 'Feed terputus'}
        </span>
        <div className="text-right">
          <div className={`${NUM} text-[10px] font-medium text-fg sm:text-[11px]`}>{fmtTimeWib(now)} WIB</div>
          <div className="hidden text-[9px] text-faint md:block">{fmtDateWib(now)}</div>
        </div>
      </div>
    </>
  );
}

/**
 * Market strip: one line, facts only. Volume is the summed volume of the
 * loaded bars for the selected timeframe.
 */
function MarketStrip({
  analysis,
  quote,
  bars,
  tf,
  decimals,
}: {
  analysis: Analysis | null;
  quote: Quote | null;
  bars: { volume: number }[];
  tf: TF;
  decimals: number;
}) {
  const trend = analysis?.mtf.find((m) => m.tf === tf) ?? null;
  const volume = bars.length > 0 ? bars.reduce((s, b) => s + b.volume, 0) : null;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-surface px-3 py-1 text-[10px]">
      <div className="flex items-center gap-1.5">
        <span className="mr-1 font-medium uppercase tracking-wider text-faint">{tf}</span>
        {trend && (
          <>
            <Chip tone={trend.trend === 'UP' ? 'bull' : trend.trend === 'DOWN' ? 'bear' : 'neutral'}>
              {trend.trend === 'UP' ? 'Naik' : trend.trend === 'DOWN' ? 'Turun' : 'Range'}
            </Chip>
            <span className={`${NUM} ${trend.trendScore > 0 ? 'text-bull' : trend.trendScore < 0 ? 'text-bear' : 'text-muted'}`}>
              {trend.trendScore >= 0 ? '+' : ''}
              {trend.trendScore.toFixed(2)}
            </span>
          </>
        )}
      </div>


      {volume !== null && (
        <span className="hidden sm:flex sm:gap-1.5">
          <span className="mr-1 font-medium uppercase tracking-wider text-faint">Volume</span>
          <span className={`${NUM} text-fg/80`}>{volume.toLocaleString('id-ID')}</span>
        </span>
      )}

      {analysis && (
        <span className="ml-auto flex items-center gap-1.5">
          <span className="mr-1 font-medium uppercase tracking-wider text-faint">Konfluensi</span>
          <span className={`${NUM} text-fg/80`}>{analysis.plan.confidence}%</span>
          <span className="mx-2 text-faint">·</span>
          <span className="text-fg/70">{analysis.newsRisk.level === 'high' ? 'news high-impact' : analysis.newsRisk.level === 'caution' ? 'waspada news' : 'jendela aman'}</span>
        </span>
      )}
    </div>
  );
}

export default function App() {
  const [symbol, setSymbol] = useState<string>(DEFAULT_PAIR_SYMBOLS[0]);
  const [tf, setTf] = useState<TF>('H1');
  const [style, setStyle] = useState<EntryStyle>('swing');
  const [view, setView] = useState<View>('chart');
  const [detail, setDetail] = useState<DetailKind>(null);
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [showDecision, setShowDecision] = useState(false);
  const healthQuery = useHealth();
  const pairs: PairConfig[] = healthQuery.data?.pairs?.length
    ? healthQuery.data.pairs
    : DEFAULT_PAIR_SYMBOLS.map(getPairConfig);
  const activeSymbol = pairs.some((p) => p.symbol === symbol) ? symbol : pairs[0].symbol;
  const activePair = pairs.find((p) => p.symbol === activeSymbol) ?? getPairConfig(activeSymbol);

  const analysisQuery = useAnalysis(activeSymbol, style);
  const quoteQuery = useQuote(activeSymbol);
  const candlesQuery = useCandles(activeSymbol, tf);
  const newsQuery = useNews(activeSymbol);
  const tradesQuery = useTrades(activeSymbol);

  const analysis = analysisQuery.data?.symbol === activeSymbol ? analysisQuery.data : null;
  const quote = quoteQuery.data?.symbol === activeSymbol ? quoteQuery.data : analysis?.quote ?? null;
  const events = newsQuery.data?.events ?? [];
  const trades = tradesQuery.data ?? [];
  const bars = candlesQuery.data?.symbol === activeSymbol ? candlesQuery.data.bars : [];
  const selectedTrade = trades.find((t) => t.id === selectedTradeId) ?? null;
  const healthOk = healthQuery.data?.ok ?? true;
  const nav: NavGroup<View>[] = NAV.map((g) => ({
    ...g,
    items: g.items.map((it) =>
      it.id === 'history' && trades.length > 0 ? { ...it, badge: trades.length } : it,
    ),
  }));

  const pageActions =
    view === 'chart' ? (
      <>
        <Segmented
          options={[
            { id: 'swing', label: 'Swing' },
            { id: 'scalp', label: 'Scalp' },
          ]}
          value={style}
          onChange={setStyle}
          ariaLabel="Gaya entry"
        />
        <Segmented options={TIMEFRAMES.map((t) => ({ id: t, label: t }))} value={tf} onChange={setTf} ariaLabel="Timeframe chart" />
        <Button size="sm" icon={ShieldCheck} onClick={() => setDetail('risk')}>
          Risiko
        </Button>
        <Button size="sm" icon={CalendarDays} onClick={() => setDetail('news')}>
          Berita
        </Button>
        <Button size="sm" icon={Info} label="Cara kerja" onClick={() => setShowDecision(true)} />
      </>
    ) : undefined;

  return (
    <AppShell
      topbar={<Topbar quote={quote} healthOk={healthOk} pair={activePair} pairs={pairs} onSelectPair={(next) => { setSymbol(next); setSelectedTradeId(null); }} />}
      groups={nav}
      active={view}
      onNavigate={setView}
      ariaLabel="Navigasi utama"
    >
      <PageHeader
        title={view === 'chart' ? 'Chart & Sinyal' : view === 'research' ? 'Level & Indikator' : 'Riwayat Trade'}
        subtitle={
          view === 'chart'
            ? `${activePair.label} · ${tf} · ${analysis ? `${analysis.plan.verdict} ${analysis.plan.confidence}%` : 'memuat'}`
            : view === 'research'
              ? 'Level kunci, indikator per TF, pola'
              : `${trades.length} sinyal tercatat`
        }
        actions={
          <>
            {analysisQuery.error && (
              <span className="flex items-center gap-2 text-xs text-warn">
                <span className="max-w-[220px] truncate">Gagal memuat analisis</span>
                <Button size="sm" variant="outline" onClick={analysisQuery.refresh}>
                  Coba lagi
                </Button>
              </span>
            )}
            {pageActions}
          </>
        }
      />

      {view === 'chart' && (
        <>
          <MarketStrip analysis={analysis} quote={quote} bars={bars} tf={tf} decimals={activePair.decimals} />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
            <main className="relative min-h-0 flex-1">
              {analysis && (
                <Button
                  size="sm"
                  icon={ChartCandlestick}
                  onClick={() => setDetail('signal')}
                  className="absolute right-2 top-2 z-20 min-h-11 border border-line bg-surface px-3 text-fg shadow-sm lg:hidden"
                >
                  Lihat sinyal
                </Button>
              )}
              {analysis && (
                <div className="absolute inset-0">
                  <Chart
                    symbol={activeSymbol}
                    dataSymbol={candlesQuery.data?.symbol ?? null}
                    decimals={activePair.decimals}
                    minMove={activePair.minMove}
                    candles={bars}
                    dayHigh={quote?.dayHigh}
                    dayLow={quote?.dayLow}
                    tf={tf}
                    dataTf={candlesQuery.data?.tf ?? null}
                    plan={analysis.plan}
                    patterns={analysis.patterns}
                    livePrice={quote?.last ?? null}
                    full
                  />
                </div>
              )}

              {!analysis && analysisQuery.loading && (
                <div className="flex h-full items-center justify-center">
                  <p className="text-xs text-muted">Menyiapkan analisis...</p>
                </div>
              )}

              {healthQuery.data && !healthQuery.data.ok && (
                <div className="absolute left-3 top-3 max-w-[calc(100%-1.5rem)] rounded border border-bear/20 bg-surface px-2.5 py-1.5 text-[10px] text-bear">
                  Feed harga terputus. Data market mungkin sudah kedaluwarsa.
                </div>
              )}
            </main>

            <aside className="hidden shrink-0 border-t border-line bg-surface px-3 py-3 lg:block lg:h-auto lg:min-h-0 lg:w-[300px] lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-2.5 lg:py-2.5 xl:w-[var(--spacing-panel)]">
              <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
                <h2 className="text-[10px] font-semibold uppercase tracking-widest text-muted">Rencana trading</h2>
                {analysis && <span className="text-[9px] text-faint">{style === 'swing' ? 'Swing' : 'Scalp'}</span>}
              </div>
              {analysis ? (
                <SignalPanel analysis={analysis} compact onDetail={() => setDetail('signal')} />
              ) : (
                <p className="py-6 text-center text-xs text-muted">Menunggu analisis...</p>
              )}
            </aside>
          </div>
</>
      )}

      {view === 'research' && (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto grid w-full max-w-4xl gap-4 p-3 lg:grid-cols-2">
            {analysis ? (
              <>
                <LevelLadder levels={analysis.levels} quote={quote} plan={analysis.plan} decimals={activePair.decimals} />
                <TfReadings mtf={analysis.mtf} activeTf={tf} decimals={activePair.decimals} />
                <div className="lg:col-span-2">
                  <h3 className="text-2xs font-medium uppercase tracking-[0.1em] text-faint">Pola pada {tf}</h3>
                  <ul className="mt-2 space-y-1">
                    {analysis.patterns.filter((p) => p.tf === tf).length === 0 && (
                      <li className="text-xs text-muted">Tidak ada pola terdeteksi pada timeframe ini.</li>
                    )}
                    {analysis.patterns
                      .filter((p) => p.tf === tf)
                      .map((p) => (
                        <li key={`${p.tf}-${p.name}-${p.time}`} className="rounded border border-line/60 bg-surface-2 px-2 py-1.5 text-[11px]">
                          <span
                            className={
                              p.direction === 'bull' ? 'font-medium text-bull' : p.direction === 'bear' ? 'font-medium text-bear' : 'text-fg/80'
                            }
                          >
                            {p.name}
                          </span>
                          <p className="mt-0.5 text-[10px] text-faint">{p.note}</p>
                        </li>
                      ))}
                  </ul>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted">Menunggu analisis...</p>
            )}
          </div>
        </main>
      )}

      {view === 'history' && (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl p-3">
            <TradeHistory trades={trades} onSelect={(t) => setSelectedTradeId(t.id)} />
          </div>
        </main>
      )}

      {analysis && detail && (
        <Modal
          open
          onClose={() => setDetail(null)}
          title={DETAIL_TITLE[detail].title}
          subtitle={DETAIL_TITLE[detail].subtitle}
          size={DETAIL_TITLE[detail].size}
        >
          {detail === 'signal' && <SignalPanel analysis={analysis} />}
          {detail === 'risk' && <RiskCalculator plan={analysis.plan} pair={activePair} />}
          {detail === 'news' && <NewsPanel events={events} pairLabel={activePair.label} />}
        </Modal>
      )}

      {selectedTrade && (
        <Modal
          open
          onClose={() => setSelectedTradeId(null)}
          title={`${selectedTrade.direction} · ${selectedTrade.action.label}`}
          subtitle={`${fmtDateWib(selectedTrade.createdAt)} · ${fmtTimeWib(selectedTrade.createdAt)} WIB`}
          size="max-w-lg"
        >
          <TradeDetail trade={selectedTrade} />
        </Modal>
      )}

      <DecisionModal open={showDecision} onClose={() => setShowDecision(false)} />
    </AppShell>
  );
}
