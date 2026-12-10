import { Clock, History } from 'lucide-react';
import { formatProjectDateTime } from '../../utils/projectHelpers';

const STATUS_PILLS = {
  pending: 'border-slate-600 bg-slate-800/80 text-slate-300',
  running: 'border-blue-400/35 bg-blue-500/15 text-blue-200',
  completed: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
  failed: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
};

export default function AnalysisHistorySection({
  runs,
  activeRunId,
  onSelectRun,
}) {
  return (
    <section
      aria-label="Analysis history"
      className="ff-glass-card rounded-2xl p-5 sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/12 text-violet-300">
            <History className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Analysis History
            </h3>
            <p className="text-xs text-slate-400">
              Previous static analysis runs preserved for this project
            </p>
          </div>
        </div>

        <span className="rounded-lg border border-slate-800 bg-[#080d1a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
          {runs.length} {runs.length === 1 ? 'run' : 'runs'}
        </span>
      </div>

      {runs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-4 py-6 text-center text-xs text-slate-400">
          No scans have been recorded for this project yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {runs.map((run) => {
            const isSelected = run.id === activeRunId;
            const pillClass =
              STATUS_PILLS[run.status] || STATUS_PILLS.pending;

            return (
              <button
                key={run.id}
                type="button"
                onClick={() => onSelectRun(run)}
                className={`flex w-full flex-col gap-3 rounded-xl border p-4 text-left transition-all sm:flex-row sm:items-center sm:justify-between ${
                  isSelected
                    ? 'border-blue-400/45 bg-blue-500/10'
                    : 'border-slate-800/85 bg-[#080d1a]/75 hover:border-slate-700 hover:bg-[#0d1527]'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-100">
                      Run #{run.id}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase ${pillClass}`}
                    >
                      {run.status}
                    </span>
                    <span className="text-xs text-slate-400">
                      {run.upload_filename}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatProjectDateTime(run.created_at)}
                    </span>
                    <span>
                      {run.scanner_name}
                      {run.scanner_version ? ` v${run.scanner_version}` : ''}
                    </span>
                  </div>
                </div>

                {run.status === 'completed' ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px]">
                    <span className="rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 font-medium text-slate-200">
                      {run.total_findings} total
                    </span>
                    <span className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-rose-300">
                      {run.error_findings} High
                    </span>
                    <span className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-amber-300">
                      {run.warning_findings} Med
                    </span>
                    <span className="rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2 py-1 text-cyan-300">
                      {run.info_findings} Info
                    </span>
                  </div>
                ) : (
                  <span className="shrink-0 text-xs text-slate-400">
                    {run.status === 'failed'
                      ? 'Inspect error details'
                      : 'In progress'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
