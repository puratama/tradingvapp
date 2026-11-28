import { useState } from 'react';
import type { TradePlan } from '../../../shared/types';
import type { PairConfig } from '../../../shared/pairs';
import { fmtPrice } from '../lib/format';
import { NUM } from '../ui/styles';


const INPUT =
  'NUM h-7 w-full rounded border border-line bg-surface-2 px-2 text-xs text-fg transition-colors outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 mt-1';

export default function RiskCalculator({ plan, pair }: { plan: TradePlan; pair: PairConfig }) {
  const [balance, setBalance] = useState(1000);
  const [riskPct, setRiskPct] = useState(1);

  // Spread adds to the stop: you pay it once on entry, so the effective risk
  // per unit is stop distance + spread, not the stop alone.
  const stopDistance = plan.stopDistance;
  const costPerUnit = stopDistance !== null ? stopDistance + (plan.spread ?? 0) : null;
  const riskUsd = (balance * riskPct) / 100;
  const lots = costPerUnit && costPerUnit > 0 ? riskUsd / (costPerUnit * pair.contractSize) : 0;
  const units = lots * pair.contractSize;
  const unitDecimals = pair.contractSize <= 1 ? 4 : 1;

  const rows: { label: string; value: string; strong?: boolean }[] = [
    { label: 'Risiko per trade', value: `$${riskUsd.toFixed(2)}` },
    {
      label: 'Jarak SL + spread',
      value: costPerUnit ? `$${costPerUnit.toFixed(pair.decimals)} / ${pair.unitLabel}` : '—',
    },
    { label: 'Ukuran posisi', value: lots > 0 ? `${lots >= 0.01 ? lots.toFixed(2) : lots.toFixed(4)} lot` : '—', strong: true },
    { label: `Setara ${pair.unitLabel}`, value: lots > 0 ? `${units.toFixed(unitDecimals)} ${pair.unitLabel}` : '—' },
  ];

  return (
    <section className="rise">
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[10px] uppercase tracking-wide text-faint">Modal (USD)</span>
          <input
            type="number"
            min={1}
            step={100}
            value={balance}
            onChange={(e) => setBalance(Math.max(1, Number(e.target.value) || 0))}
            className={INPUT}
          />
        </label>
        <label className="block">
          <span className="text-[10px] uppercase tracking-wide text-faint">Risiko (%)</span>
          <input
            type="number"
            min={0.1}
            max={10}
            step={0.1}
            value={riskPct}
            onChange={(e) => setRiskPct(Math.min(10, Math.max(0.1, Number(e.target.value) || 0)))}
            className={INPUT}
          />
        </label>
      </div>

      <dl className="mt-2.5 divide-y divide-line/40 rounded border border-line">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between px-2.5 py-1.5">
            <dt className="text-[10px] text-faint">{r.label}</dt>
            <dd className={`${NUM} ${r.strong ? 'text-xs font-semibold text-accent' : 'text-[11px] text-fg'}`}>{r.value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-2 text-[9px] leading-relaxed text-faint">
        Kontrak standar {pair.label} = {pair.contractSize.toLocaleString('en-US')} {pair.unitLabel}/lot, sehingga
        pergerakan $1/{pair.unitLabel} bernilai ${pair.contractSize.toLocaleString('en-US')} per lot. Posisi dihitung
        dari jarak SL rencana entry {plan.entry !== null ? `(${fmtPrice(plan.entry, pair.decimals)})` : ''} agar risiko sesuai
        persentase modal.
      </p>
    </section>
  );
}
