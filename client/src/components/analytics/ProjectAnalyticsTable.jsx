import { ArrowUpRight, Filter } from 'lucide-react';
import { formatProjectDate, getStatusMeta } from '../../utils/projectHelpers';

export default function ProjectAnalyticsTable({
  rows = [],
  selectedProjectId = 'all',
  onSelectProjectFilter,
  onViewProject,
  onOpenCodeIntelligence,
}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800/80 bg-[#080f22]/60 px-4 py-8 text-center text-xs text-slate-400">
        No projects match the current filter selection.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#080f22]/70">
      <table className="w-full min-w-[780px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-800/90 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
            <th className="px-4 py-3 font-semibold">Project</th>
            <th className="px-3 py-3 font-semibold">Status</th>
            <th className="px-3 py-3 font-semibold">Language</th>
            <th className="px-3 py-3 text-right font-semibold">Scans</th>
            <th className="px-3 py-3 text-right font-semibold">Semgrep Findings</th>
            <th className="px-3 py-3 text-right font-semibold">ML Risk Checks</th>
            <th className="px-3 py-3 text-right font-semibold">Copilot Chats</th>
            <th className="px-3 py-3 font-semibold">Updated</th>
            <th className="px-4 py-3 text-right font-semibold">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {rows.map((row) => {
            const statusMeta = getStatusMeta(row.status);
            const isFocused =
              selectedProjectId !== 'all' &&
              String(selectedProjectId) === String(row.project_id);

            return (
              <tr
                key={row.project_id}
                className={`transition-colors hover:bg-slate-800/35 ${
                  isFocused ? 'bg-blue-500/8' : ''
                }`}
              >
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onViewProject?.(row.project_id)}
                    className="font-medium text-slate-100 transition-colors hover:text-cyan-300"
                  >
                    {row.project_name}
                  </button>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {row.upload_count} archive{row.upload_count === 1 ? '' : 's'}
                  </p>
                </td>
                <td className="px-3 py-3">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.pill}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
                    {statusMeta.label}
                  </span>
                </td>
                <td className="px-3 py-3 font-mono text-slate-300">
                  {row.primary_language || 'Unspecified'}
                </td>
                <td className="px-3 py-3 text-right font-mono text-slate-200">
                  {row.completed_scans}/{row.scan_count}
                </td>
                <td className="px-3 py-3 text-right font-mono">
                  <span className="text-slate-100">{row.total_findings}</span>
                  {row.error_findings > 0 && (
                    <span className="ml-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                      {row.error_findings} ERR
                    </span>
                  )}
                </td>
                <td className="px-3 py-3 text-right font-mono">
                  <span className="text-slate-200">{row.prediction_count}</span>
                  {row.potentially_insecure_count > 0 && (
                    <span className="ml-1.5 text-[11px] text-amber-300">
                      ({row.potentially_insecure_count} flagged)
                    </span>
                  )}
                </td>
                <td className="px-3 py-3 text-right font-mono text-slate-200">
                  {row.conversation_count}{' '}
                  <span className="text-slate-500">({row.message_count} msg)</span>
                </td>
                <td className="px-3 py-3 text-slate-400">
                  {formatProjectDate(row.updated_at)}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    {onSelectProjectFilter && (
                      <button
                        type="button"
                        onClick={() =>
                          onSelectProjectFilter(
                            isFocused ? 'all' : String(row.project_id)
                          )
                        }
                        title={isFocused ? 'Show all projects' : 'Filter dashboard to this project'}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                          isFocused
                            ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-blue-400/40 hover:text-white'
                        }`}
                      >
                        <Filter className="h-3 w-3" />
                        {isFocused ? 'Focused' : 'Focus'}
                      </button>
                    )}
                    {onOpenCodeIntelligence && (
                      <button
                        type="button"
                        onClick={() => onOpenCodeIntelligence(row.project_id, null)}
                        title="Open Code Intelligence for project"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300 transition-colors hover:border-indigo-400/40 hover:text-white"
                      >
                        Inspect
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
