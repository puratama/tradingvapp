import type { Level, Quote, TF, TfSnapshot } from '../../../shared/types';
import { fmtPrice } from '../lib/format';
import { NUM, SECTION_TITLE } from '../ui/styles';

/**
 * Decision-panel side blocks: where price sits vs the plan levels, and the
 * concrete technical readings behind the verdict. Values only — no new
 * signals are derived here.
 */

export function LevelLadder({
  levels,
  quote,
  plan,
  decimals = 2,
}: {
  levels: Level[];
  quote: Quote | null;
  plan: { entry: number | null; sl: number | null; tp1: number | null; tp2: number | null };
  decimals?: number;
}) {
  const last = quote?.last ?? null;
  const markers = [
    { price: plan.tp2, label: 'TP2', tone: 'bull' as const },
    { price: plan.tp1, label: 'TP1', tone: 'bull' as const },
    { price: plan.entry, label: 'Entry', tone: 'neutral' as const },
    { price: plan.sl, label: 'SL', tone: 'bear' as const },
  ].filter((m) => m.price !== null);

  const rows = [
    ...levels.map((l) => ({ price: l.price, label: l.label, strength: l.strength, kind: l.kind })),
    ...markers.map((m) => ({ price: m.price as number, label: m.label, strength: 0, kind: m.tone === 'bear' ? 'sl' : m.tone === 'bull' ? 'tp' : 'entry' })),
  ].sort((a, b) => b.price - a.price);

  return (
    <div>
      <h3 className={`${SECTION_TITLE} flex items-center justify-between mb-1.5`}>
        Level kunci
        {last !== null && <span className={`${NUM} text-2xs font-medium normal-case text-fg/70`}>harga {fmtPrice(last, decimals)}</span>}
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-muted">Tidak ada level signifikan.</p>
      ) : (
        <ul className="space-y-px">
          {rows.map((r) => {
            const above = last !== null && r.price > last;
            const isPlan = r.kind === 'entry' || r.kind === 'tp' || r.kind === 'sl';
            const color = r.kind === 'sl' ? 'text-bear' : r.kind === 'tp' ? 'text-bull' : r.kind === 'entry' ? 'text-fg' : 'text-fg/80';
            return (
              <li key={`${r.kind}-${r.price}-${r.label}`} className={`flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-[11px] ${isPlan ? 'bg-surface-2' : 'hover:bg-surface-2'}`}>
                <span className={`h-1 w-1 shrink-0 rounded-full ${above ? 'bg-bear/60' : 'bg-bull/60'}`} aria-hidden />
                <span className={`min-w-0 flex-1 truncate ${isPlan ? 'font-medium' : ''} ${color}`} title={r.label}>
                  {r.label}
                </span>
                {r.strength > 0 && (
                  <span className="text-[9px] text-warn" aria-label={`kekuatan ${r.strength}`}>
                    {'★'.repeat(r.strength)}
                  </span>
                )}
                <span className={`${NUM} text-xs font-semibold shrink-0 ${color}`}>{fmtPrice(r.price, decimals)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const TREND_LABEL: Record<TfSnapshot['trend'], { label: string; tone: 'bull' | 'bear' | 'neutral' }> = {
  UP: { label: 'Naik', tone: 'bull' },
  DOWN: { label: 'Turun', tone: 'bear' },
  RANGE: { label: 'Range', tone: 'neutral' },
};

/** Compact per-timeframe readings; the same numbers as the MTF table. */
export function TfReadings({ mtf, activeTf, decimals = 2 }: { mtf: TfSnapshot[]; activeTf: TF; decimals?: number }) {
  return (
    <div>
      <h3 className={`${SECTION_TITLE} mb-1.5`}>Indikator per timeframe</h3>
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-[9px] uppercase tracking-widest text-faint">
            <th className="pb-1.5 text-left font-medium">TF</th>
            <th className="pb-1.5 text-left font-medium">Tren</th>
            <th className="pb-1.5 text-right font-medium">RSI</th>
            <th className="pb-1.5 text-right font-medium">MACD</th>
            <th className="pb-1.5 text-right font-medium">ATR</th>
          </tr>
        </thead>
        <tbody>
          {mtf.map((s) => {
            const t = TREND_LABEL[s.trend];
            const trendColor = t.tone === 'bull' ? 'text-bull' : t.tone === 'bear' ? 'text-bear' : 'text-muted';
            return (
              <tr key={s.tf} className={`border-t border-line/40 ${s.tf === activeTf ? 'bg-accent/8' : ''}`}>
                <td className={`py-1 ${s.tf === activeTf ? 'font-semibold text-accent' : 'text-fg'}`}>{s.tf}</td>
                <td className="py-1">
                  <span className={`text-[10px] font-medium ${trendColor}`}>{t.label}</span>
                </td>
                <td className={`${NUM} py-1 text-right ${s.rsi > 70 ? 'text-bear' : s.rsi < 30 ? 'text-bull' : 'text-fg/80'}`}>
                  {s.rsi.toFixed(1)}
                </td>
                <td className={`${NUM} py-1 text-right ${s.macdHist > 0 ? 'text-bull' : 'text-bear'}`}>{s.macdHist.toFixed(Math.max(2, decimals))}</td>
                <td className={`${NUM} py-1 text-right text-fg/80`}>{fmtPrice(s.atr, decimals)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
