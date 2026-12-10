import {
  Brain,
  Clock,
  FolderKanban,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { formatProjectDateTime } from '../../utils/projectHelpers';

const MODULE_META = {
  projects: {
    label: 'Projects',
    icon: FolderKanban,
    badge: 'border-blue-400/30 bg-blue-500/12 text-blue-300',
  },
  code_intelligence: {
    label: 'Code Intelligence',
    icon: ShieldAlert,
    badge: 'border-cyan-400/30 bg-cyan-500/12 text-cyan-200',
  },
  ml: {
    label: 'ML Prediction',
    icon: Brain,
    badge: 'border-violet-400/30 bg-violet-500/12 text-violet-300',
  },
  copilot: {
    label: 'AI Copilot',
    icon: Sparkles,
    badge: 'border-indigo-400/30 bg-indigo-500/12 text-indigo-200',
  },
};

export default function AnalyticsTimeline({ events = [], onViewProject }) {
  if (!Array.isArray(events) || events.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 py-8 text-center">
        <Clock className="h-6 w-6 text-slate-500" />
        <p className="mt-2 text-xs text-slate-400">
          No workspace activity matches the selected filters.
        </p>
      </div>
    );
  }

  return (
    <ol className="space-y-2.5">
      {events.map((event) => {
        const meta = MODULE_META[event.module] || MODULE_META.projects;
        const Icon = meta.icon;

        return (
          <li
            key={event.id}
            className="flex flex-col justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#080f22]/75 px-3.5 py-3 sm:flex-row sm:items-center"
          >
            <div className="flex min-w-0 items-start gap-3">
              <div
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${meta.badge}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    {event.action}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.badge}`}
                  >
                    {meta.label}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-slate-400">
                  {event.projectId && onViewProject ? (
                    <button
                      type="button"
                      onClick={() => onViewProject(event.projectId)}
                      className="font-medium text-slate-200 underline-offset-2 hover:text-cyan-300 hover:underline"
                    >
                      {event.projectName}
                    </button>
                  ) : (
                    <span className="font-medium text-slate-200">
                      {event.projectName}
                    </span>
                  )}{' '}
                  • {event.detail}
                </p>
              </div>
            </div>

            <time
              dateTime={event.timestamp}
              className="shrink-0 font-mono text-[11px] text-slate-500"
            >
              {formatProjectDateTime(event.timestamp)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}
