import EmptyState from './EmptyState';

export default function ModulePlaceholder({
  icon,
  badge = 'Upcoming Phase',
  title,
  description,
  capabilities = [],
  actionLabel,
  onAction,
}) {
  return (
    <div className="space-y-6">
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />
        <div className="relative z-10">
          <EmptyState
            icon={icon}
            badge={badge}
            title={title}
            description={description}
            actionLabel={actionLabel}
            onAction={onAction}
          />
        </div>
      </section>

      {capabilities.length > 0 && (
        <section aria-label="Planned capabilities">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Planned Module Scope
            </h2>
            <span className="text-xs text-slate-500">Roadmap preview</span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {capabilities.map((item, idx) => {
              const dotClass =
                idx === 0
                  ? 'bg-blue-400'
                  : idx === 1
                    ? 'bg-cyan-400'
                    : 'bg-violet-400';

              return (
                <div
                  key={item.title}
                  className="ff-glass-card ff-glass-card-hover rounded-2xl p-5"
                >
                  <div className="flex items-center gap-2.5">
                    <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                    <p className="text-sm font-semibold text-slate-100">
                      {item.title}
                    </p>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
