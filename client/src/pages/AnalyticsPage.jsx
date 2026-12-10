import { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Brain,
  Calendar,
  FolderKanban,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import StatCard from '../components/StatCard';
import EmptyState from '../components/EmptyState';
import {
  DonutDistributionChart,
  HorizontalBreakdownChart,
  InteractiveTrendChart,
  ProbabilityHistogram,
} from '../components/analytics/AnalyticsCharts';
import ProjectAnalyticsTable from '../components/analytics/ProjectAnalyticsTable';
import AnalyticsTimeline from '../components/analytics/AnalyticsTimeline';
import { fetchAnalyticsOverview } from '../services/api';
import {
  formatProjectDate,
  formatProjectDateTime,
  getStatusMeta,
} from '../utils/projectHelpers';

const RANGE_OPTIONS = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom' },
];

const SECTION_TABS = [
  { id: 'all', label: 'All Modules' },
  { id: 'projects', label: 'Projects' },
  { id: 'code_intelligence', label: 'Code Intelligence' },
  { id: 'ml', label: 'ML Predictions' },
  { id: 'copilot', label: 'AI Copilot' },
];

const STATUS_COLORS = {
  planning: '#3b82f6',
  in_progress: '#22d3ee',
  completed: '#10b981',
  on_hold: '#f59e0b',
};

const SEVERITY_COLORS = {
  ERROR: '#f43f5e',
  WARNING: '#f59e0b',
  INFO: '#38bdf8',
};

const LANGUAGE_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#22d3ee',
  '#6366f1',
  '#10b981',
  '#f59e0b',
];

function getDefaultDateInput(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

export default function AnalyticsPage({
  onViewProject,
  onOpenCodeIntelligence,
  onNavigateProjects,
}) {
  const [range, setRange] = useState('30d');
  const [startDate, setStartDate] = useState(() => getDefaultDateInput(-29));
  const [endDate, setEndDate] = useState(() => getDefaultDateInput(0));
  const [projectId, setProjectId] = useState('all');
  const [bucket, setBucket] = useState('day');
  const [activeSection, setActiveSection] = useState('all');
  const [findingBreakdownTab, setFindingBreakdownTab] = useState('language');

  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dateValidationError, setDateValidationError] = useState(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (range === 'custom' && startDate && endDate && startDate > endDate) {
      setDateValidationError('Start date cannot be later than end date.');
      return undefined;
    }
    setDateValidationError(null);

    const controller = new AbortController();

    async function loadAnalytics() {
      setLoading(true);
      setError(null);
      try {
        const params = {
          range,
          projectId,
          bucket,
          ...(range === 'custom'
            ? {
                ...(startDate ? { startDate } : {}),
                ...(endDate ? { endDate } : {}),
              }
            : {}),
        };
        const res = await fetchAnalyticsOverview(params, controller.signal);
        setAnalytics(res?.data || null);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to load analytics metrics from PostgreSQL.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadAnalytics();
    return () => controller.abort();
  }, [range, startDate, endDate, projectId, bucket, reloadNonce]);

  const handleRangeChange = (nextRange) => {
    setRange(nextRange);
    if (nextRange === '7d' || nextRange === '30d') {
      setBucket('day');
    } else if (nextRange === '90d' || nextRange === 'all') {
      setBucket('week');
    }
  };

  const handleResetFilters = () => {
    setRange('30d');
    setStartDate(getDefaultDateInput(-29));
    setEndDate(getDefaultDateInput(0));
    setProjectId('all');
    setBucket('day');
    setActiveSection('all');
  };

  const projectsData = analytics?.projects;
  const codeData = analytics?.codeIntelligence;
  const mlData = analytics?.ml;
  const copilotData = analytics?.copilot;
  const availableProjects = analytics?.availableProjects || [];
  const projectBreakdown = analytics?.projectBreakdown || [];
  const timeline = analytics?.recentTimeline || [];

  const totalProjects = projectsData?.summary?.totalProjects ?? 0;
  const workspaceCompletelyEmpty =
    !loading &&
    !error &&
    availableProjects.length === 0 &&
    (mlData?.summary?.totalPredictions ?? 0) === 0;

  const showSection = (id) => activeSection === 'all' || activeSection === id;

  return (
    <div className="space-y-6">
      {/* Header + Filters */}
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6">
        <div className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/12 px-3 py-1 text-[11px] font-medium text-indigo-200">
                <BarChart3 className="h-3.5 w-3.5 text-cyan-300" />
                <span>PostgreSQL Live Telemetry</span>
              </div>
              <h2 className="mt-3 text-xl font-semibold tracking-tight text-slate-50 sm:text-2xl">
                Developer Analytics Dashboard
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                Unified engineering telemetry across ForgeFlow Projects, Semgrep
                Code Intelligence, C Vulnerability Risk ML, and AI Copilot usage.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/75 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-blue-400/40 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                disabled={loading}
                className="ff-gradient-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                />
                Refresh
              </button>
            </div>
          </div>

          {/* Filter Toolbar */}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-800/85 bg-[#080f22]/80 p-3.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
            {/* Date Range Presets */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                <Calendar className="h-3.5 w-3.5 text-cyan-300" />
                Range
              </span>
              <div className="inline-flex flex-wrap rounded-lg border border-slate-800 bg-slate-950/70 p-0.5">
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleRangeChange(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      range === opt.id
                        ? 'bg-gradient-to-r from-blue-600/80 to-indigo-600/80 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {range === 'custom' && (
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <input
                    type="date"
                    aria-label="Start date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-100 focus:border-blue-400 focus:outline-none sm:w-auto"
                  />
                  <span className="text-xs text-slate-500">to</span>
                  <input
                    type="date"
                    aria-label="End date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-100 focus:border-blue-400 focus:outline-none sm:w-auto"
                  />
                </div>
              )}
            </div>

            {/* Project Filter + Bucket */}
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Project
                </span>
                <select
                  aria-label="Filter analytics by project"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-400 focus:outline-none"
                >
                  <option value="all">All Projects ({availableProjects.length})</option>
                  {availableProjects.map((proj) => (
                    <option key={proj.id} value={String(proj.id)}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="inline-flex items-center gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Trend
                </span>
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/70 p-0.5">
                  {['day', 'week'].map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setBucket(b)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        bucket === b
                          ? 'bg-slate-800 text-cyan-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {dateValidationError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{dateValidationError}</span>
            </div>
          )}
        </div>
      </section>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="ff-glass-card flex flex-col items-start justify-between gap-3 rounded-2xl border-rose-500/35 bg-rose-950/25 p-5 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <h3 className="text-sm font-semibold text-rose-200">
                Unable to Load Analytics Data
              </h3>
              <p className="mt-1 text-xs text-rose-200/80">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/25"
          >
            Retry Query
          </button>
        </div>
      )}

      {/* Initial Loading State */}
      {loading && !analytics && (
        <div className="ff-glass-card flex flex-col items-center justify-center rounded-2xl py-16">
          <Loader2 className="h-8 w-8 animate-spin text-cyan-400" />
          <p className="mt-3 text-sm font-medium text-slate-200">
            Aggregating PostgreSQL Workspace Telemetry...
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Computing project, Semgrep, ML risk, and Copilot metrics
          </p>
        </div>
      )}

      {/* Completely Empty Workspace */}
      {workspaceCompletelyEmpty && (
        <EmptyState
          icon={BarChart3}
          title="No Workspace Telemetry Yet"
          description="Create your first project, run a Semgrep code scan, evaluate a C function with the ML predictor, or start an AI Copilot session to populate analytics."
          actionLabel={onNavigateProjects ? 'Go to Projects' : undefined}
          onAction={onNavigateProjects}
        />
      )}

      {/* Main Analytics Content */}
      {analytics && !workspaceCompletelyEmpty && (
        <>
          {/* Summary KPI Cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Projects Tracked"
              value={totalProjects}
              statusLabel={`${projectsData?.summary?.activeProjects ?? 0} in progress • ${projectsData?.summary?.completedProjects ?? 0} completed`}
              icon={FolderKanban}
              accent="blue"
            />
            <StatCard
              title="Semgrep Findings"
              value={codeData?.summary?.totalFindings ?? 0}
              statusLabel={`${codeData?.summary?.completedScans ?? 0}/${codeData?.summary?.totalScans ?? 0} scans • ${codeData?.summary?.errorFindings ?? 0} ERROR`}
              icon={ShieldAlert}
              accent="cyan"
            />
            <StatCard
              title="ML Risk Predictions"
              value={mlData?.summary?.totalPredictions ?? 0}
              statusLabel={`${mlData?.summary?.potentiallyInsecureCount ?? 0} flagged • Probabilistic model score`}
              icon={Brain}
              accent="violet"
            />
            <StatCard
              title="Copilot Messages"
              value={copilotData?.summary?.totalMessages ?? 0}
              statusLabel={`${copilotData?.summary?.totalConversations ?? 0} conversations • Metadata only`}
              icon={Sparkles}
              accent="purple"
            />
          </section>

          {/* Section Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap gap-1.5 rounded-xl border border-slate-800/80 bg-[#0b1326]/90 p-1">
              {SECTION_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSection(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    activeSection === tab.id
                      ? 'bg-gradient-to-r from-blue-600/85 to-indigo-600/85 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {analytics?.filters?.appliedProjectName && (
              <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-500/12 px-3 py-1 text-xs text-cyan-200">
                Filtered to Project:{' '}
                <strong>{analytics.filters.appliedProjectName}</strong>
              </span>
            )}
          </div>

          {/* 1. PROJECT ANALYTICS */}
          {showSection('projects') && (
            <section className="ff-glass-card space-y-5 rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-2 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-blue-400/30 bg-blue-500/12 text-blue-300">
                    <FolderKanban className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-100">
                      Project Portfolio Analytics
                    </h3>
                    <p className="text-xs text-slate-400">
                      Status distribution, primary languages, and creation/update cadence
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Created in range: {projectsData?.summary?.createdInRange ?? 0}
                  </span>
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Updated in range: {projectsData?.summary?.updatedInRange ?? 0}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Projects by Status
                  </h4>
                  <DonutDistributionChart
                    centerLabel="Projects"
                    segments={(projectsData?.byStatus || []).map((item) => ({
                      key: item.status,
                      label: item.label,
                      value: item.count,
                      color: STATUS_COLORS[item.status] || '#3b82f6',
                    }))}
                    emptyMessage="No projects registered yet."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Projects by Primary Language
                  </h4>
                  <HorizontalBreakdownChart
                    items={(projectsData?.byLanguage || []).map((item, idx) => ({
                      key: item.language,
                      label: item.language,
                      value: item.count,
                      color: LANGUAGE_COLORS[idx % LANGUAGE_COLORS.length],
                    }))}
                    emptyMessage="No project language metadata available."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Project Activity Trends ({bucket === 'week' ? 'Weekly' : 'Daily'})
                  </h4>
                  <InteractiveTrendChart
                    data={projectsData?.activityTrends || []}
                    series={[
                      { key: 'createdCount', label: 'Created', color: '#3b82f6' },
                      { key: 'updatedCount', label: 'Updated', color: '#22d3ee' },
                    ]}
                    emptyMessage="No project creations or updates occurred in this date window."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Recently Updated & Created Projects
                  </h4>
                  {(projectsData?.recentProjects || []).length === 0 ? (
                    <div className="flex h-44 items-center justify-center text-xs text-slate-400">
                      No recent project activity available.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {projectsData.recentProjects.map((proj) => {
                        const statusMeta = getStatusMeta(proj.status);
                        return (
                          <div
                            key={proj.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#080f22]/75 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => onViewProject?.(proj.id)}
                                className="truncate font-medium text-slate-100 hover:text-cyan-300"
                              >
                                {proj.name}
                              </button>
                              <p className="mt-0.5 text-[11px] text-slate-400">
                                {proj.primary_language} • Created{' '}
                                {formatProjectDate(proj.created_at)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.pill}`}
                              >
                                {statusMeta.label}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 2. CODE INTELLIGENCE ANALYTICS */}
          {showSection('code_intelligence') && (
            <section className="ff-glass-card space-y-5 rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-2 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/12 text-cyan-300">
                    <ScanSearch className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-100">
                      Code Intelligence (Semgrep) Analytics
                    </h3>
                    <p className="text-xs text-slate-400">
                      Static analysis scans, finding severities, rule categories, and scan history
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Uploads: {codeData?.summary?.totalUploads ?? 0}
                  </span>
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Avg findings/scan: {codeData?.summary?.avgFindingsPerScan ?? 0}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Findings by Severity
                  </h4>
                  <DonutDistributionChart
                    centerLabel="Findings"
                    segments={(codeData?.findingsBySeverity || []).map((item) => ({
                      key: item.severity,
                      label: item.severity,
                      value: item.count,
                      color: SEVERITY_COLORS[item.severity] || '#38bdf8',
                    }))}
                    emptyMessage="No Semgrep findings recorded in this date window."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Findings by{' '}
                      {findingBreakdownTab === 'language'
                        ? 'Language (File Extension)'
                        : 'Rule Category'}
                    </h4>
                    <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950/70 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setFindingBreakdownTab('language')}
                        className={`rounded-md px-2 py-0.5 font-medium ${
                          findingBreakdownTab === 'language'
                            ? 'bg-slate-800 text-cyan-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Language
                      </button>
                      <button
                        type="button"
                        onClick={() => setFindingBreakdownTab('category')}
                        className={`rounded-md px-2 py-0.5 font-medium ${
                          findingBreakdownTab === 'category'
                            ? 'bg-slate-800 text-cyan-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Category
                      </button>
                    </div>
                  </div>
                  <HorizontalBreakdownChart
                    items={(findingBreakdownTab === 'language'
                      ? codeData?.findingsByLanguage || []
                      : codeData?.findingsByCategory || []
                    ).map((item, idx) => ({
                      key: item.language || item.category,
                      label: item.language || item.category,
                      value: item.count,
                      sublabel:
                        item.error_count > 0 ? `${item.error_count} ERR` : undefined,
                      color: LANGUAGE_COLORS[idx % LANGUAGE_COLORS.length],
                    }))}
                    emptyMessage="No findings categorized for this selection."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Scan & Finding Trends ({bucket === 'week' ? 'Weekly' : 'Daily'})
                  </h4>
                  <InteractiveTrendChart
                    data={codeData?.scanTrends || []}
                    series={[
                      { key: 'scanCount', label: 'Scans', color: '#38bdf8' },
                      { key: 'findingsCount', label: 'Findings', color: '#8b5cf6' },
                      { key: 'errorFindings', label: 'ERRORs', color: '#f43f5e' },
                    ]}
                    emptyMessage="No Semgrep scans executed during the selected window."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Recent Semgrep Scans
                  </h4>
                  {(codeData?.recentScans || []).length === 0 ? (
                    <div className="flex h-44 items-center justify-center text-xs text-slate-400">
                      No scan runs recorded in this date window.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {codeData.recentScans.map((scan) => (
                        <div
                          key={scan.id}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#080f22]/75 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenCodeIntelligence?.(scan.project_id, scan.id)
                              }
                              className="truncate font-medium text-slate-100 hover:text-cyan-300"
                            >
                              {scan.project_name} • Run #{scan.id}
                            </button>
                            <p className="mt-0.5 truncate text-[11px] text-slate-400">
                              {scan.original_filename || 'Uploaded Archive'} •{' '}
                              {formatProjectDateTime(scan.created_at)}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                            <span
                              className={`rounded-full border px-2 py-0.5 capitalize ${
                                scan.status === 'completed'
                                  ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                                  : scan.status === 'failed'
                                    ? 'border-rose-400/30 bg-rose-500/12 text-rose-300'
                                    : 'border-amber-400/30 bg-amber-500/12 text-amber-300'
                              }`}
                            >
                              {scan.status}
                            </span>
                            <span className="text-slate-200">
                              {scan.total_findings} found
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 3. ML VULNERABILITY RISK ANALYTICS */}
          {showSection('ml') && (
            <section className="ff-glass-card space-y-5 rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-2 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/30 bg-violet-500/12 text-violet-300">
                    <Brain className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-100">
                      ML Vulnerability Risk Prediction Analytics
                    </h3>
                    <p className="text-xs text-slate-400">
                      TF-IDF + Logistic Regression classification split, risk probability buckets, and prediction trends
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Avg risk score:{' '}
                    {Math.round(
                      Number(mlData?.summary?.avgInsecureProbability || 0) * 100
                    )}
                    %
                  </span>
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    &ge;75% risk: {mlData?.summary?.highProbabilityCount ?? 0}
                  </span>
                </div>
              </div>

              {/* Explicit Probabilistic Disclaimer */}
              <div
                role="note"
                className="flex items-start gap-2.5 rounded-xl border border-violet-400/25 bg-violet-950/30 px-4 py-3 text-xs text-violet-100"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
                <p className="leading-relaxed">
                  <strong>Model Estimate Notice:</strong>{' '}
                  {mlData?.disclaimer ||
                    'ML predictions are probabilistic risk estimates generated by TF-IDF + Logistic Regression on C code snippets and must not be treated as confirmed security vulnerabilities.'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Secure vs Potentially Insecure Predictions
                  </h4>
                  <DonutDistributionChart
                    centerLabel="Evaluations"
                    segments={[
                      {
                        key: 'secure',
                        label: 'Predicted Secure (ML)',
                        value: mlData?.summary?.secureCount ?? 0,
                        color: '#10b981',
                      },
                      {
                        key: 'potentially_insecure',
                        label: 'Potentially Insecure (ML)',
                        value: mlData?.summary?.potentiallyInsecureCount ?? 0,
                        color: '#f59e0b',
                      },
                    ]}
                    emptyMessage="No C function predictions recorded in this date window."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Insecure Risk Probability Distribution
                  </h4>
                  <ProbabilityHistogram
                    buckets={mlData?.probabilityDistribution || []}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Prediction Volume Trends ({bucket === 'week' ? 'Weekly' : 'Daily'})
                  </h4>
                  <InteractiveTrendChart
                    data={mlData?.trends || []}
                    series={[
                      { key: 'secureCount', label: 'Predicted Secure', color: '#10b981' },
                      {
                        key: 'potentiallyInsecureCount',
                        label: 'Potentially Insecure',
                        color: '#f59e0b',
                      },
                    ]}
                    emptyMessage="No ML predictions recorded in this date window."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Project-Wise ML Statistics
                  </h4>
                  {(mlData?.projectStats || []).length === 0 ? (
                    <div className="flex h-44 items-center justify-center text-xs text-slate-400">
                      No ML prediction history recorded in this window.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {mlData.projectStats.map((item) => (
                        <div
                          key={String(item.project_id ?? 'standalone')}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#080f22]/75 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-100">
                              {item.project_name}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-400">
                              Avg risk:{' '}
                              {Math.round(
                                Number(item.avg_insecure_probability || 0) * 100
                              )}
                              % • Last check{' '}
                              {formatProjectDate(item.last_predicted_at)}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                            <span className="rounded border border-emerald-400/30 bg-emerald-500/12 px-2 py-0.5 text-emerald-300">
                              {item.secure_count} safe
                            </span>
                            <span className="rounded border border-amber-400/30 bg-amber-500/12 px-2 py-0.5 text-amber-300">
                              {item.potentially_insecure_count} risk
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 4. AI COPILOT ANALYTICS */}
          {showSection('copilot') && (
            <section className="ff-glass-card space-y-5 rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-2 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-400/30 bg-indigo-500/12 text-indigo-300">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-100">
                      AI Copilot Usage Analytics
                    </h3>
                    <p className="text-xs text-slate-400">
                      Conversation counts, AI workflow modes, and usage trends
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    Conversations: {copilotData?.summary?.totalConversations ?? 0}
                  </span>
                  <span className="rounded-lg border border-slate-800 bg-[#080f22] px-2.5 py-1">
                    User/Assistant: {copilotData?.summary?.userMessages ?? 0}/
                    {copilotData?.summary?.assistantMessages ?? 0}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 rounded-xl border border-blue-400/20 bg-blue-950/25 px-4 py-2.5 text-xs text-blue-100/90">
                <Lock className="h-4 w-4 shrink-0 text-cyan-300" />
                <span>
                  {copilotData?.privacyNotice ||
                    'Aggregated Copilot metadata only. API keys, source code, and conversation messages are never exposed.'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Conversations & Turns by AI Mode
                  </h4>
                  <HorizontalBreakdownChart
                    items={(copilotData?.conversationsByMode || []).map(
                      (item, idx) => ({
                        key: item.mode,
                        label: item.label,
                        value: item.conversationCount,
                        sublabel: `${item.messageCount} msg`,
                        color: LANGUAGE_COLORS[idx % LANGUAGE_COLORS.length],
                      })
                    )}
                    emptyMessage="No Copilot message turns recorded in this date window yet."
                  />
                </div>

                <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Copilot Activity Trends ({bucket === 'week' ? 'Weekly' : 'Daily'})
                  </h4>
                  <InteractiveTrendChart
                    data={copilotData?.usageTrends || []}
                    series={[
                      {
                        key: 'conversationsStarted',
                        label: 'Conversations',
                        color: '#6366f1',
                      },
                      {
                        key: 'totalMessages',
                        label: 'Messages',
                        color: '#22d3ee',
                      },
                    ]}
                    emptyMessage="No Copilot usage recorded in this date window."
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-800/80 bg-[#0a1226]/70 p-4">
                <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Recent Copilot Sessions (Metadata Only)
                </h4>
                {(copilotData?.recentActivity || []).length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    No Copilot sessions recorded in the active date window.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {copilotData.recentActivity.map((item) => (
                      <div
                        key={item.conversationId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#080f22]/75 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-100">
                            {item.projectName} • Session #{item.conversationId}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">
                            Mode: {item.latestModeLabel}
                            {item.modelName ? ` • ${item.modelName}` : ''}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px]">
                          <p className="text-cyan-200">{item.messageCount} msg</p>
                          <p className="text-slate-500">
                            {formatProjectDate(item.lastActivityAt)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* PROJECT-WISE ANALYTICS MATRIX */}
          {activeSection === 'all' && (
            <section className="ff-glass-card space-y-4 rounded-2xl p-5 sm:p-6">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  Project-Wise Workspace Matrix
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Cross-module comparison of Semgrep scans, findings, ML risk predictions, and AI Copilot sessions per project
                </p>
              </div>
              <ProjectAnalyticsTable
                rows={projectBreakdown}
                selectedProjectId={projectId}
                onSelectProjectFilter={setProjectId}
                onViewProject={onViewProject}
                onOpenCodeIntelligence={onOpenCodeIntelligence}
              />
            </section>
          )}

          {/* RECENT ACTIVITY TIMELINE */}
          <section className="ff-glass-card space-y-4 rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-400/30 bg-blue-500/12 text-blue-300">
                  <Activity className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    Recent Activity Timeline
                  </h3>
                  <p className="text-xs text-slate-400">
                    Chronological events across all ForgeFlow workspace modules
                  </p>
                </div>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                {timeline.length} event{timeline.length === 1 ? '' : 's'}
              </span>
            </div>

            <AnalyticsTimeline events={timeline} onViewProject={onViewProject} />
          </section>
        </>
      )}
    </div>
  );
}
