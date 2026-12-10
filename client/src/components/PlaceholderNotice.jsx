import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const VARIANT_STYLES = {
  info: {
    container:
      'border-blue-500/30 bg-gradient-to-r from-blue-950/60 via-indigo-950/55 to-violet-950/60 shadow-[0_8px_24px_-10px_rgba(37,99,235,0.35)]',
    iconWrap: 'border-blue-400/30 bg-blue-500/15 text-cyan-300',
    Icon: Info,
  },
  success: {
    container:
      'border-emerald-500/30 bg-gradient-to-r from-emerald-950/55 via-teal-950/45 to-slate-900/70 shadow-[0_8px_24px_-10px_rgba(16,185,129,0.28)]',
    iconWrap: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300',
    Icon: CheckCircle2,
  },
  error: {
    container:
      'border-rose-500/35 bg-gradient-to-r from-rose-950/55 via-slate-900/70 to-slate-900/80 shadow-[0_8px_24px_-10px_rgba(244,63,94,0.28)]',
    iconWrap: 'border-rose-400/30 bg-rose-500/15 text-rose-300',
    Icon: AlertCircle,
  },
};

export default function PlaceholderNotice({ notice, onDismiss }) {
  if (!notice) return null;

  const variant = VARIANT_STYLES[notice.variant] || VARIANT_STYLES.info;
  const Icon = variant.Icon;

  return (
    <div
      role={notice.variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3.5 text-sm ${variant.container}`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${variant.iconWrap}`}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-100">{notice.title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
            {notice.message}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notice"
        className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
