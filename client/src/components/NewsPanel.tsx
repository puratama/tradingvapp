import { useState } from 'react';
import type { NewsEvent } from '../../../shared/types';
import { countdown, dayKey, fmtDayLabel, fmtTimeWib } from '../lib/format';
import { Segmented } from '../ui/Button';
import { NUM } from '../ui/styles';

const IMPACT: Record<NewsEvent['impact'], { dot: string }> = {
  High: { dot: 'bg-bear' },
  Medium: { dot: 'bg-warn' },
  Low: { dot: 'bg-faint' },
};

const FILTERS = [
  { id: 'all', label: 'Semua' },
  { id: 'High', label: 'High' },
  { id: 'Medium', label: 'Medium' },
] as const;

export default function NewsPanel({ events, pairLabel = 'pair ini' }: { events: NewsEvent[]; pairLabel?: string }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('High');
  const [expanded, setExpanded] = useState<string | null>(null);
  const now = Math.floor(Date.now() / 1000);

  const visible = filter === 'all' ? events : events.filter((ev) => ev.impact === filter);
  const grouped: { key: string; label: string; items: NewsEvent[] }[] = [];
  for (const ev of visible) {
    const key = dayKey(ev.timestamp);
    const group = grouped.find((g) => g.key === key);
    if (group) group.items.push(ev);
    else grouped.push({ key, label: fmtDayLabel(ev.timestamp, now), items: [ev] });
  }

  return (
    <section className="rise">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] text-faint">Waktu WIB · klik event untuk dampaknya ke {pairLabel}</p>
        <Segmented options={FILTERS.map((f) => ({ id: f.id, label: f.label }))} value={filter} onChange={setFilter} ariaLabel="Filter dampak" />
      </div>

      <div className="mt-2">
        {grouped.length === 0 && (
          <p className="py-6 text-center text-xs text-muted">Tidak ada event dengan filter ini.</p>
        )}
        {grouped.map((g) => (
          <div key={g.key}>
            <div className="text-[9px] uppercase tracking-widest text-faint mt-3 mb-1 px-0">
              {g.label}
            </div>
            <ul>
              {g.items.map((ev) => {
                const open = expanded === ev.id;
                const style = IMPACT[ev.impact];
                return (
                  <li key={ev.id} className="rounded bg-surface-2 border border-line mb-px p-1.5">
                    <button
                      onClick={() => setExpanded(open ? null : ev.id)}
                      aria-expanded={open}
                      className="flex w-full items-start gap-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/40"
                    >
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden />
                      <span className={`${NUM} w-9 shrink-0 text-[9px] text-faint pt-px`}>{fmtTimeWib(ev.timestamp)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-fg">{ev.title}</span>
                        <span className={`${NUM} mt-0.5 flex flex-wrap items-center gap-1.5 text-[9px] text-faint`}>
                          <span>{ev.currency}</span>
                          {ev.forecast && <span>fcst {ev.forecast}</span>}
                          {ev.previous && <span>prev {ev.previous}</span>}
                          {ev.actual && <span className="font-medium text-accent">act {ev.actual}</span>}
                          <span className={`${NUM} ml-auto ${ev.timestamp > now ? 'text-fg/70' : 'text-faint'}`}>
                            {countdown(ev.timestamp, now)}
                          </span>
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div className="mt-1 text-[10px] text-muted leading-relaxed border-t border-line/40 pt-1.5">
                        <p className="font-medium text-fg/80">{ev.impactContext.whyItMatters}</p>
                        <p className="mt-1">{ev.impactContext.typicalEffect}</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
