import { useState } from 'react';

function formatShortPeriod(period) {
  if (!period) return '';
  const date = new Date(`${period}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return period;
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function InteractiveTrendChart({
  data = [],
  series = [],
  emptyMessage = 'No timestamped activity recorded in the selected date window.',
  height = 180,
}) {
  const [hoveredIndex, setHoveredIndex] = useState(null);

  if (!Array.isArray(data) || data.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 text-center text-xs text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const maxTotal = Math.max(
    1,
    ...data.map((row) =>
      series.reduce((sum, s) => Math.max(sum, Number(row[s.key] || 0)), 0)
    )
  );

  const activeIndex =
    hoveredIndex !== null && hoveredIndex < data.length ? hoveredIndex : null;
  const activePoint = activeIndex !== null ? data[activeIndex] : null;

  return (
    <div className="space-y-3">
      {/* Legend + Active Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-slate-300">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: s.color }}
                aria-hidden="true"
              />
              {s.label}
            </span>
          ))}
        </div>

        <div className="min-h-[20px] text-right font-mono text-[11px] text-slate-400">
          {activePoint ? (
            <span className="inline-flex flex-wrap items-center gap-2 rounded-md border border-blue-400/25 bg-blue-500/10 px-2 py-0.5 text-cyan-200">
              <span className="font-semibold">{activePoint.period}:</span>
              {series.map((s) => (
                <span key={s.key}>
                  {s.label} {Number(activePoint[s.key] || 0)}
                </span>
              ))}
            </span>
          ) : (
            <span>Hover bars to inspect period values</span>
          )}
        </div>
      </div>

      {/* Bar Group Chart */}
      <div
        className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#080f22]/75 px-3 pb-2.5 pt-4"
        style={{ minHeight: height }}
      >
        <div
          className="flex min-w-full items-end gap-2"
          style={{ height: height - 46 }}
          role="img"
          aria-label="Time-series activity chart"
        >
          {data.map((row, idx) => {
            const isHovered = activeIndex === idx;
            return (
              <button
                key={row.period}
                type="button"
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
                onFocus={() => setHoveredIndex(idx)}
                onBlur={() => setHoveredIndex(null)}
                className={`group flex h-full min-w-[24px] flex-1 flex-col items-center justify-end gap-1 rounded-lg px-1 py-1 transition-colors focus:outline-none ${
                  isHovered ? 'bg-slate-800/55' : 'hover:bg-slate-800/30'
                }`}
              >
                <div className="flex h-full w-full items-end justify-center gap-1">
                  {series.map((s) => {
                    const value = Number(row[s.key] || 0);
                    const pct = value > 0 ? Math.max(8, Math.round((value / maxTotal) * 100)) : 2;
                    return (
                      <div
                        key={s.key}
                        className="w-full max-w-[14px] rounded-t transition-all duration-200"
                        style={{
                          height: `${pct}%`,
                          backgroundColor: value > 0 ? s.color : 'rgba(51, 65, 85, 0.35)',
                          opacity: value > 0 ? (isHovered ? 1 : 0.85) : 0.45,
                        }}
                        title={`${row.period} • ${s.label}: ${value}`}
                      />
                    );
                  })}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5 text-[10px] font-mono text-slate-400">
          <span>{formatShortPeriod(data[0]?.period)}</span>
          {data.length > 2 && (
            <span>{formatShortPeriod(data[Math.floor(data.length / 2)]?.period)}</span>
          )}
          <span>{formatShortPeriod(data[data.length - 1]?.period)}</span>
        </div>
      </div>
    </div>
  );
}

export function DonutDistributionChart({
  segments = [],
  centerLabel = 'Total',
  emptyMessage = 'No records available yet.',
}) {
  const [hoveredKey, setHoveredKey] = useState(null);
  const total = segments.reduce((sum, seg) => sum + Number(seg.value || 0), 0);

  if (total === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 text-center text-xs text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  let offsetAccumulator = 0;

  const activeSegment = segments.find((s) => s.key === hoveredKey);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
        <svg viewBox="0 0 130 130" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="65"
            cy="65"
            r={radius}
            fill="none"
            stroke="rgba(30, 41, 59, 0.65)"
            strokeWidth="16"
          />
          {segments.map((seg) => {
            const value = Number(seg.value || 0);
            if (value <= 0) return null;
            const dashLength = (value / total) * circumference;
            const dashOffset = -offsetAccumulator;
            offsetAccumulator += dashLength;
            const isHovered = hoveredKey === seg.key;

            return (
              <circle
                key={seg.key}
                cx="65"
                cy="65"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? '19' : '16'}
                strokeDasharray={`${dashLength} ${circumference}`}
                strokeDashoffset={dashOffset}
                className="cursor-pointer transition-all duration-200"
                onMouseEnter={() => setHoveredKey(seg.key)}
                onMouseLeave={() => setHoveredKey(null)}
              />
            );
          })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl font-semibold text-slate-100">
            {activeSegment ? activeSegment.value : total}
          </span>
          <span className="max-w-[74px] truncate text-[10px] uppercase tracking-wider text-slate-400">
            {activeSegment ? activeSegment.label : centerLabel}
          </span>
        </div>
      </div>

      <div className="w-full flex-1 space-y-2">
        {segments.map((seg) => {
          const value = Number(seg.value || 0);
          const pct = total > 0 ? Math.round((value / total) * 100) : 0;
          const isHovered = hoveredKey === seg.key;

          return (
            <div
              key={seg.key}
              onMouseEnter={() => setHoveredKey(seg.key)}
              onMouseLeave={() => setHoveredKey(null)}
              className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                isHovered
                  ? 'border-blue-400/35 bg-slate-800/70'
                  : 'border-slate-800/80 bg-[#080f22]/65'
              }`}
            >
              <span className="flex items-center gap-2 text-slate-200">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                  aria-hidden="true"
                />
                <span>{seg.label}</span>
              </span>
              <span className="font-mono text-slate-300">
                {value} <span className="text-slate-500">({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HorizontalBreakdownChart({
  items = [],
  emptyMessage = 'No data recorded for this breakdown.',
  defaultColor = '#3b82f6',
}) {
  if (!Array.isArray(items) || items.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 text-center text-xs text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const total = items.reduce((sum, item) => sum + Number(item.value || 0), 0);
  const maxVal = Math.max(1, ...items.map((item) => Number(item.value || 0)));

  if (total === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 text-center text-xs text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const value = Number(item.value || 0);
        const barPct = value > 0 ? Math.max(4, Math.round((value / maxVal) * 100)) : 0;
        const sharePct = total > 0 ? Math.round((value / total) * 100) : 0;

        return (
          <div key={item.key || item.label} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-slate-200">{item.label}</span>
              <span className="shrink-0 font-mono text-slate-300">
                {value}
                <span className="ml-1.5 text-slate-500">({sharePct}%)</span>
                {item.sublabel ? (
                  <span className="ml-2 text-[11px] text-slate-400">{item.sublabel}</span>
                ) : null}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/80">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${barPct}%`,
                  background: item.gradient || item.color || defaultColor,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ProbabilityHistogram({ buckets = [] }) {
  const total = buckets.reduce((sum, b) => sum + Number(b.count || 0), 0);
  const maxCount = Math.max(1, ...buckets.map((b) => Number(b.count || 0)));

  if (total === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 text-center text-xs text-slate-400">
        No ML probability scores recorded yet for the active filters.
      </div>
    );
  }

  const bucketColors = ['#10b981', '#22d3ee', '#eab308', '#f97316', '#ef4444'];

  return (
    <div className="rounded-xl border border-slate-800/80 bg-[#080f22]/75 px-3 pb-3 pt-4">
      <div className="flex h-36 items-end gap-3">
        {buckets.map((bucket, idx) => {
          const count = Number(bucket.count || 0);
          const barPct = count > 0 ? Math.max(10, Math.round((count / maxCount) * 100)) : 4;
          return (
            <div key={bucket.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
              <span className="font-mono text-[11px] text-slate-300">{count}</span>
              <div
                className="w-full max-w-[34px] rounded-t-md transition-all duration-300"
                style={{
                  height: `${barPct}%`,
                  backgroundColor: count > 0 ? bucketColors[idx] || '#6366f1' : 'rgba(51, 65, 85, 0.35)',
                }}
                title={`${bucket.label} insecure probability: ${count} prediction(s)`}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 grid grid-cols-5 gap-2 border-t border-slate-800/80 pt-2 text-center font-mono text-[10px] text-slate-400">
        {buckets.map((bucket) => (
          <span key={bucket.key}>{bucket.label}</span>
        ))}
      </div>
    </div>
  );
}
