export default function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  badge,
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700/75 bg-[#080d1a]/70 px-6 py-10 text-center">
      {Icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-400/25 bg-gradient-to-br from-blue-500/15 via-indigo-500/15 to-violet-500/20 text-blue-300 shadow-[0_6px_20px_-8px_rgba(59,130,246,0.55)]">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      )}
      {badge && (
        <span className="mb-2.5 inline-flex items-center rounded-full border border-blue-400/25 bg-blue-500/10 px-3 py-0.5 text-[11px] font-medium text-cyan-200">
          {badge}
        </span>
      )}
      <h3 className="text-sm font-semibold tracking-tight text-slate-100">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="ff-gradient-btn mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
