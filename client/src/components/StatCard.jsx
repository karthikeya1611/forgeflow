const ACCENT_STYLES = {
  blue: {
    iconWrap:
      'border-blue-400/25 bg-blue-500/12 text-blue-300 shadow-[0_0_14px_-6px_rgba(59,130,246,0.45)]',
    dot: 'bg-blue-400/80',
  },
  cyan: {
    iconWrap:
      'border-cyan-400/25 bg-cyan-500/12 text-cyan-300 shadow-[0_0_14px_-6px_rgba(34,211,238,0.4)]',
    dot: 'bg-cyan-400/80',
  },
  violet: {
    iconWrap:
      'border-violet-400/25 bg-violet-500/12 text-violet-300 shadow-[0_0_14px_-6px_rgba(139,92,246,0.45)]',
    dot: 'bg-violet-400/80',
  },
  purple: {
    iconWrap:
      'border-purple-400/25 bg-purple-500/12 text-purple-300 shadow-[0_0_14px_-6px_rgba(168,85,247,0.4)]',
    dot: 'bg-purple-400/80',
  },
};

export default function StatCard({
  title,
  value,
  statusLabel,
  icon: Icon,
  accent = 'blue',
}) {
  const tone = ACCENT_STYLES[accent] || ACCENT_STYLES.blue;

  return (
    <div className="ff-glass-card ff-glass-card-hover flex h-full flex-col justify-between rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {title}
          </p>
          <p className="mt-2.5 text-2xl font-bold tracking-tight text-slate-50 tabular-nums sm:text-[26px]">
            {value}
          </p>
        </div>
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${tone.iconWrap}`}
        >
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2 border-t border-slate-800/75 pt-3">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
        <p className="truncate text-xs text-slate-400">{statusLabel}</p>
      </div>
    </div>
  );
}
