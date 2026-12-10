import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Info,
  Loader2,
  ScanSearch,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import StatCard from '../StatCard';
import EmptyState from '../EmptyState';
import { formatProjectDateTime } from '../../utils/projectHelpers';

const SEVERITY_BADGE = {
  ERROR: {
    label: 'High Priority',
    short: 'ERROR',
    pill: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
    dot: 'bg-rose-400',
  },
  WARNING: {
    label: 'Medium Priority',
    short: 'WARNING',
    pill: 'border-amber-400/35 bg-amber-500/15 text-amber-200',
    dot: 'bg-amber-400',
  },
  INFO: {
    label: 'Informational',
    short: 'INFO',
    pill: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200',
    dot: 'bg-cyan-400',
  },
};

const RUN_STATUS_META = {
  pending: {
    label: 'Pending',
    pill: 'border-slate-600 bg-slate-800/80 text-slate-300',
  },
  running: {
    label: 'Running',
    pill: 'border-blue-400/35 bg-blue-500/15 text-blue-200',
  },
  completed: {
    label: 'Completed',
    pill: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
  },
  failed: {
    label: 'Failed',
    pill: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
  },
};

export default function AnalysisResultsSection({
  activeRun,
  findings,
  loadingFindings,
  severityFilter,
  onSeverityFilterChange,
  searchQuery,
  onSearchQueryChange,
  sortBy,
  onSortByChange,
  sortOrder,
  onSortOrderChange,
}) {
  const [selectedFinding, setSelectedFinding] = useState(null);

  const currentFinding =
    selectedFinding && findings.some((f) => f.id === selectedFinding.id)
      ? selectedFinding
      : findings[0] || null;

  const statusMeta = activeRun
    ? RUN_STATUS_META[activeRun.status] || RUN_STATUS_META.pending
    : null;

  const isScanning =
    activeRun?.status === 'pending' || activeRun?.status === 'running';

  return (
    <section aria-label="Static analysis results" className="space-y-5">
      {/* Section Header + Limitation Notice */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-semibold tracking-tight text-slate-100">
              Analysis Results
            </h3>
            {statusMeta && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusMeta.pill}`}
              >
                {isScanning && (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                )}
                {statusMeta.label}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {activeRun
              ? `${activeRun.scanner_name}${
                  activeRun.scanner_version
                    ? ` (${activeRun.scanner_version})`
                    : ''
                } · Run #${activeRun.id}`
              : 'Select an uploaded codebase and run Analyze Code to scan locally'}
          </p>
        </div>

        {activeRun?.completed_at && (
          <span className="text-xs text-slate-400">
            Completed {formatProjectDateTime(activeRun.completed_at)}
          </span>
        )}
      </div>

      {/* Important Limitation Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/25 bg-[#0c1428]/85 px-4 py-3 text-xs text-slate-300">
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300"
          aria-hidden="true"
        />
        <p className="leading-relaxed">
          <span className="font-medium text-slate-100">
            Static Analysis Scope:
          </span>{' '}
          Semgrep Community Edition findings highlight potential code or
          security patterns, not proof that an issue is exploitable. False
          positives and missed findings are possible, and this scan does not
          constitute a complete security audit.
        </p>
      </div>

      {/* Four Summary Cards (computed from real saved run/findings) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="Total Findings"
          value={
            activeRun?.status === 'completed' ? activeRun.total_findings : '—'
          }
          statusLabel={
            activeRun?.status === 'completed'
              ? 'Potential issues flagged'
              : activeRun?.status === 'failed'
                ? 'Scan failed'
                : isScanning
                  ? 'Scan in progress...'
                  : 'Scan not performed'
          }
          icon={ScanSearch}
          accent="blue"
        />
        <StatCard
          title="High Priority"
          value={
            activeRun?.status === 'completed' ? activeRun.error_findings : '—'
          }
          statusLabel="ERROR severity findings"
          icon={ShieldAlert}
          accent="purple"
        />
        <StatCard
          title="Medium Priority"
          value={
            activeRun?.status === 'completed' ? activeRun.warning_findings : '—'
          }
          statusLabel="WARNING severity findings"
          icon={AlertTriangle}
          accent="violet"
        />
        <StatCard
          title="Informational"
          value={
            activeRun?.status === 'completed' ? activeRun.info_findings : '—'
          }
          statusLabel="INFO severity findings"
          icon={Info}
          accent="cyan"
        />
      </div>

      {/* State-specific Main View */}
      {!activeRun ? (
        <div className="ff-glass-card rounded-2xl p-6">
          <EmptyState
            icon={ScanSearch}
            badge="Scan Not Performed"
            title="No static analysis run selected"
            description="Upload a ZIP archive of your project and click Analyze Code to execute a local Semgrep Community Edition scan."
          />
        </div>
      ) : isScanning ? (
        <div
          role="status"
          aria-live="polite"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center"
        >
          <Loader2
            className="h-7 w-7 animate-spin text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-100">
            Running Semgrep Community Edition scan...
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Status: {statusMeta?.label}. Polling for results automatically.
          </p>
        </div>
      ) : activeRun.status === 'failed' ? (
        <div
          role="alert"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl border-rose-500/35 px-6 py-12 text-center"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/12 text-rose-300">
            <AlertCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h4 className="mt-4 text-sm font-semibold text-slate-100">
            Scan Execution Failed
          </h4>
          <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-rose-200/90">
            {activeRun.error_message ||
              'Semgrep could not complete the scan on this environment.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Filters Toolbar */}
          <div className="ff-glass-card flex flex-col gap-3 rounded-2xl p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder="Search by file path, rule ID, or message..."
                aria-label="Search findings"
                className="h-9 w-full rounded-xl border border-slate-800/90 bg-[#080d1a]/85 pr-9 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  aria-label="Clear findings search"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filter by severity"
                value={severityFilter}
                onChange={(e) => onSeverityFilterChange(e.target.value)}
                className="h-9 rounded-xl border border-slate-800/90 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-200 focus:border-blue-500/60 focus:outline-none"
              >
                <option value="ALL">All Severities</option>
                <option value="ERROR">High Priority (ERROR)</option>
                <option value="WARNING">Medium Priority (WARNING)</option>
                <option value="INFO">Informational (INFO)</option>
              </select>

              <select
                aria-label="Sort findings by"
                value={sortBy}
                onChange={(e) => onSortByChange(e.target.value)}
                className="h-9 rounded-xl border border-slate-800/90 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-200 focus:border-blue-500/60 focus:outline-none"
              >
                <option value="severity">Sort: Severity</option>
                <option value="file_path">Sort: File Path</option>
                <option value="start_line">Sort: Line Number</option>
              </select>

              <button
                type="button"
                onClick={() =>
                  onSortOrderChange(sortOrder === 'asc' ? 'desc' : 'asc')
                }
                className="h-9 rounded-xl border border-slate-800/90 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-300 hover:border-blue-400/40 hover:text-white"
              >
                {sortOrder === 'asc' ? 'Asc' : 'Desc'}
              </button>
            </div>
          </div>

          {loadingFindings ? (
            <div className="ff-glass-card flex items-center justify-center rounded-2xl py-12">
              <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
            </div>
          ) : findings.length === 0 ? (
            <div className="ff-glass-card rounded-2xl p-6">
              <EmptyState
                icon={
                  activeRun.total_findings === 0 ? ShieldCheck : CheckCircle2
                }
                badge={
                  activeRun.total_findings === 0
                    ? 'Clean Scan'
                    : 'No Filter Matches'
                }
                title={
                  activeRun.total_findings === 0
                    ? 'No findings detected'
                    : 'No findings match your current filters'
                }
                description={
                  activeRun.total_findings === 0
                    ? 'Semgrep completed the scan and reported zero findings for the active ruleset. Note that clean scans do not guarantee the absence of defects.'
                    : 'Try clearing your search query or switching the severity filter.'
                }
                actionLabel={
                  activeRun.total_findings > 0 ? 'Reset Filters' : undefined
                }
                onAction={
                  activeRun.total_findings > 0
                    ? () => {
                        onSeverityFilterChange('ALL');
                        onSearchQueryChange('');
                      }
                    : undefined
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              {/* Findings Table */}
              <div className="ff-glass-card overflow-hidden rounded-2xl xl:col-span-7">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 bg-[#0a1122] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        <th className="px-4 py-3">Severity</th>
                        <th className="px-4 py-3">Issue / Rule</th>
                        <th className="px-4 py-3">File & Line</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {findings.map((finding) => {
                        const sev =
                          SEVERITY_BADGE[finding.severity] ||
                          SEVERITY_BADGE.INFO;
                        const isSelected = currentFinding?.id === finding.id;

                        return (
                          <tr
                            key={finding.id}
                            onClick={() => setSelectedFinding(finding)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-500/12'
                                : 'hover:bg-slate-800/35'
                            }`}
                          >
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${sev.pill}`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${sev.dot}`}
                                />
                                {sev.label}
                              </span>
                            </td>
                            <td className="px-4 py-3 align-top">
                              <p className="font-medium text-slate-100">
                                {finding.title}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                                {finding.rule_id}
                              </p>
                              <p className="mt-1 line-clamp-2 text-slate-400">
                                {finding.message}
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap font-mono text-[11px] text-cyan-200">
                              <span className="block max-w-[190px] truncate">
                                {finding.file_path}
                              </span>
                              <span className="text-slate-400">
                                Line {finding.start_line}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Finding Details Panel */}
              <aside
                aria-label="Finding details"
                className="ff-glass-card rounded-2xl p-5 xl:col-span-5"
              >
                {currentFinding ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          (
                            SEVERITY_BADGE[currentFinding.severity] ||
                            SEVERITY_BADGE.INFO
                          ).pill
                        }`}
                      >
                        {
                          (
                            SEVERITY_BADGE[currentFinding.severity] ||
                            SEVERITY_BADGE.INFO
                          ).label
                        }{' '}
                        ({currentFinding.original_severity || currentFinding.severity})
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        Lines {currentFinding.start_line}–
                        {currentFinding.end_line}
                      </span>
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-slate-100">
                        {currentFinding.title}
                      </h4>
                      <p className="mt-1 font-mono text-[11px] text-blue-300 break-all">
                        {currentFinding.rule_id}
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-[#080d1a]/80 px-3.5 py-2.5">
                      <p className="text-[11px] text-slate-400">
                        Affected File
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1.5 break-all font-mono text-xs text-cyan-200">
                        <FileCode2
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        {currentFinding.file_path}:{currentFinding.start_line}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                        Finding Message
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                        {currentFinding.message}
                      </p>
                    </div>

                    {(currentFinding.category ||
                      (currentFinding.cwe && currentFinding.cwe.length > 0) ||
                      (currentFinding.owasp &&
                        currentFinding.owasp.length > 0)) && (
                      <div className="flex flex-wrap gap-1.5">
                        {currentFinding.category && (
                          <span className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[10px] text-slate-300">
                            {currentFinding.category}
                          </span>
                        )}
                        {(currentFinding.cwe || []).map((cwe) => (
                          <span
                            key={cwe}
                            className="rounded-md border border-violet-500/25 bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-200"
                          >
                            {cwe}
                          </span>
                        ))}
                        {(currentFinding.owasp || []).map((owasp) => (
                          <span
                            key={owasp}
                            className="rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[10px] text-blue-200"
                          >
                            {owasp}
                          </span>
                        ))}
                      </div>
                    )}

                    <div>
                      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                        Source Code Snippet
                      </p>
                      <pre className="max-h-64 overflow-x-auto rounded-xl border border-slate-800 bg-[#050914] p-3.5 font-mono text-[11px] leading-relaxed text-slate-200">
                        <code>
                          {currentFinding.code_snippet ||
                            'Code snippet unavailable.'}
                        </code>
                      </pre>
                    </div>
                  </div>
                ) : null}
              </aside>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
