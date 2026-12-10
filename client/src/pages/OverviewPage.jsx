import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Brain,
  Clock,
  Code2,
  FolderGit2,
  FolderKanban,
  FolderPlus,
  Layers,
  Loader2,
  ScanSearch,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import StatCard from '../components/StatCard';
import EmptyState from '../components/EmptyState';
import QuickActions from '../components/QuickActions';
import ProjectFormModal from '../components/ProjectFormModal';
import { fetchAnalyticsOverview } from '../services/api';
import {
  computeProjectStats,
  formatProjectDate,
  formatProjectDateTime,
  getStatusMeta,
} from '../utils/projectHelpers';

export default function OverviewPage({
  onTriggerAction,
  onNavigateProjects,
  onOpenCodeIntelligence,
  onOpenAnalytics,
  onViewProject,
  onNotify,
}) {
  const [overviewData, setOverviewData] = useState(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectsError, setProjectsError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboardOverview() {
      setLoadingProjects(true);
      setProjectsError(null);
      try {
        const result = await fetchAnalyticsOverview(
          { range: 'all' },
          controller.signal
        );
        setOverviewData(result?.data || null);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setProjectsError(
            err.message || 'Unable to load workspace metrics from backend.'
          );
          setOverviewData(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingProjects(false);
        }
      }
    }

    loadDashboardOverview();
    return () => controller.abort();
  }, [reloadToken]);

  const projects = overviewData?.projects?.recentProjects || [];
  const projectSummary = overviewData?.projects?.summary || {};
  const codeSummary = overviewData?.codeIntelligence?.summary || {};
  const recentTimeline = Array.isArray(overviewData?.recentTimeline)
    ? overviewData.recentTimeline.slice(0, 5)
    : [];
  const stats = computeProjectStats(projects);
  const totalProjects = projectSummary.totalProjects ?? stats.total;
  const activeProjects = projectSummary.activeProjects ?? stats.inProgress;
  const metricsAvailable = !loadingProjects && !projectsError && Boolean(overviewData);
  const recentProjects = projects.slice(0, 4);

  const handleQuickAction = (actionId) => {
    if (actionId === 'create-project') {
      setCreateOpen(true);
      return;
    }
    if (actionId === 'analyze-code' && onOpenCodeIntelligence) {
      onOpenCodeIntelligence(null, null);
      return;
    }
    onTriggerAction?.(actionId);
  };

  const handleProjectCreated = (createdProject) => {
    setCreateOpen(false);
    setReloadToken((n) => n + 1);
    onNotify?.({
      variant: 'success',
      title: 'Project Created',
      message: `"${createdProject?.name || 'Project'}" has been saved to PostgreSQL.`,
    });
  };

  const overviewCards = [
    {
      title: 'Total Projects',
      value: metricsAvailable ? totalProjects : '—',
      statusLabel: loadingProjects
        ? 'Loading from PostgreSQL...'
        : projectsError
          ? 'Database unavailable'
          : 'Synced with PostgreSQL',
      icon: FolderKanban,
      accent: 'blue',
    },
    {
      title: 'Active Projects',
      value: metricsAvailable ? activeProjects : '—',
      statusLabel: loadingProjects
        ? 'Loading active count...'
        : projectsError
          ? 'Database unavailable'
          : 'Projects currently in progress',
      icon: Layers,
      accent: 'cyan',
    },
    {
      title: 'Code Analyses',
      value: metricsAvailable ? codeSummary.totalScans ?? 0 : '—',
      statusLabel: metricsAvailable
        ? `${codeSummary.completedScans ?? 0} completed Semgrep runs`
        : loadingProjects
          ? 'Loading scan count...'
          : 'Database unavailable',
      icon: ScanSearch,
      accent: 'violet',
    },
    {
      title: 'Issues Detected',
      value: metricsAvailable ? codeSummary.totalFindings ?? 0 : '—',
      statusLabel: metricsAvailable
        ? `${codeSummary.errorFindings ?? 0} high-severity ERROR findings`
        : loadingProjects
          ? 'Loading finding count...'
          : 'Database unavailable',
      icon: ShieldAlert,
      accent: 'purple',
    },
  ];

  return (
    <div className="space-y-7">
      {/* Hero Section */}
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl px-6 py-7 sm:px-9 sm:py-9 lg:px-10 lg:py-10">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 320"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
        >
          <defs>
            <linearGradient
              id="ff-hero-wave-1"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#2563EB" stopOpacity="0.18" />
              <stop offset="50%" stopColor="#4F46E5" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.2" />
            </linearGradient>
            <linearGradient
              id="ff-hero-stroke"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.3" />
              <stop offset="55%" stopColor="#60A5FA" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#A78BFA" stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <path
            d="M0,235 C260,165 480,285 760,195 C960,130 1095,160 1200,125 L1200,320 L0,320 Z"
            fill="url(#ff-hero-wave-1)"
          />
          <path
            d="M0,235 C260,165 480,285 760,195 C960,130 1095,160 1200,125"
            fill="none"
            stroke="url(#ff-hero-stroke)"
            strokeWidth="1.25"
          />
        </svg>

        <div className="relative z-10 max-w-3xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/12 px-3 py-1 text-[11px] font-medium text-cyan-200">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
            AI-Powered Developer Workspace
          </span>

          <h2 className="mt-4 text-2xl font-bold tracking-tight text-white sm:text-3xl lg:text-[36px] lg:leading-[1.15]">
            Welcome to ForgeFlow
          </h2>

          <p className="mt-2 bg-gradient-to-r from-cyan-200 via-blue-200 to-violet-200 bg-clip-text text-base font-medium text-transparent sm:text-lg">
            Build smarter. Inspect deeper. Ship safer code faster.
          </p>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300/90">
            Manage repositories, run automated Semgrep static analysis, score C/C++
            functions with machine learning risk estimation, and collaborate with
            your context-grounded Gemini AI Copilot from one unified workspace.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="ff-gradient-btn group inline-flex w-full items-center justify-center gap-2.5 rounded-xl px-5 py-2.5 text-sm font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:w-auto"
            >
              <FolderPlus className="h-4 w-4 text-cyan-200" aria-hidden="true" />
              <span>Create Project</span>
              <ArrowRight
                className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>

            {onOpenCodeIntelligence && (
              <button
                type="button"
                onClick={() => onOpenCodeIntelligence(null, null)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-[#0b1328]/85 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-blue-400/45 hover:text-white sm:w-auto"
              >
                <ScanSearch className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                <span>Analyze Codebase</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Overview Statistic Cards */}
      <section aria-label="Workspace overview metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {overviewCards.map((card) => (
            <StatCard
              key={card.title}
              title={card.title}
              value={card.value}
              statusLabel={card.statusLabel}
              icon={card.icon}
              accent={card.accent}
            />
          ))}
        </div>
      </section>

      {/* Quick Actions */}
      <section aria-label="Quick actions">
        <div className="mb-3.5 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-slate-100">
              Quick Actions
            </h3>
            <p className="text-xs text-slate-400">
              Launch core workspace workflows
            </p>
          </div>
          <span className="hidden rounded-full border border-slate-800 bg-[#0d1526] px-2.5 py-0.5 text-[11px] text-slate-400 sm:inline-flex">
            Shortcuts
          </span>
        </div>
        <QuickActions onTriggerAction={handleQuickAction} />
      </section>

      {/* Recent Projects & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section
          aria-label="Recent projects"
          className="ff-glass-card rounded-2xl p-5 sm:p-6 lg:col-span-7"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-slate-100">
                Recent Projects
              </h3>
              <p className="text-xs text-slate-400">
                Connected repositories stored in PostgreSQL
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-lg border border-blue-400/20 bg-blue-500/10 px-2.5 py-1 text-[11px] font-medium text-blue-300">
                {metricsAvailable ? `${totalProjects} total` : '—'}
              </span>
              {projects.length > 0 && onNavigateProjects && (
                <button
                  type="button"
                  onClick={onNavigateProjects}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0d1527] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-blue-400/40 hover:text-white"
                >
                  View all
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {loadingProjects ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-6 py-12 text-center">
              <Loader2
                className="h-6 w-6 animate-spin text-blue-400"
                aria-hidden="true"
              />
              <p className="mt-2.5 text-xs text-slate-400">
                Loading recent projects...
              </p>
            </div>
          ) : projectsError ? (
            <EmptyState
              icon={FolderGit2}
              title="Unable to reach project database"
              description={projectsError}
              actionLabel="Retry Connection"
              onAction={() => setReloadToken((n) => n + 1)}
            />
          ) : recentProjects.length === 0 ? (
            <EmptyState
              icon={FolderGit2}
              title="No projects in your workspace yet"
              description="Create or connect a software project to start organizing repositories, running Semgrep scans, ML risk checks, and AI Copilot workflows."
              actionLabel="Create Your First Project"
              onAction={() => setCreateOpen(true)}
            />
          ) : (
            <div className="space-y-3">
              {recentProjects.map((project) => {
                const badge = getStatusMeta(project.status);
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => onViewProject?.(project.id)}
                    className="group flex w-full flex-col gap-2 rounded-xl border border-slate-800/85 bg-[#080e1e]/75 p-4 text-left transition-all duration-150 hover:border-blue-400/40 hover:bg-[#0d162e]/85 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span className="truncate text-sm font-medium text-slate-100 group-hover:text-cyan-200">
                          {project.name}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.pill}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${badge.dot}`}
                          />
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-400">
                        {project.description || 'No project description provided.'}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-4 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-1.5 text-slate-300">
                        <Code2
                          className="h-3.5 w-3.5 text-cyan-300"
                          aria-hidden="true"
                        />
                        {project.primary_language || 'Unspecified'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatProjectDate(project.updated_at)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section
          aria-label="Recent activity"
          className="ff-glass-card rounded-2xl p-5 sm:p-6 lg:col-span-5"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-slate-100">
                Recent Activity
              </h3>
              <p className="text-xs text-slate-400">
                Scans, copilot runs, and workspace events
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                  recentTimeline.length > 0
                    ? 'border-cyan-400/25 bg-cyan-500/10 text-cyan-200'
                    : 'border-slate-800 bg-slate-900/80 text-slate-400'
                }`}
              >
                {recentTimeline.length > 0 ? 'Live' : 'Idle'}
              </span>
              {onOpenAnalytics && (
                <button
                  type="button"
                  onClick={onOpenAnalytics}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0d1527] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-blue-400/40 hover:text-white"
                >
                  Analytics
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {loadingProjects ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-6 py-12 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-400" aria-hidden="true" />
              <p className="mt-2.5 text-xs text-slate-400">Loading workspace activity...</p>
            </div>
          ) : recentTimeline.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No activity recorded yet"
              description="Upload code, run Semgrep scans, evaluate C functions with ML, or start an AI Copilot conversation to track activity here."
            />
          ) : (
            <ul className="space-y-2.5">
              {recentTimeline.map((event) => {
                const Icon =
                  event.module === 'ml'
                    ? Brain
                    : event.module === 'copilot'
                      ? Sparkles
                      : event.module === 'code_intelligence'
                        ? ShieldAlert
                        : FolderKanban;
                return (
                  <li
                    key={event.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-800/85 bg-[#080e1e]/75 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-100">
                          {event.action} · {event.projectName}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {event.detail}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                      {formatProjectDateTime(event.timestamp)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Functional Create Project Modal */}
      <ProjectFormModal
        isOpen={createOpen}
        mode="create"
        onClose={() => setCreateOpen(false)}
        onSuccess={handleProjectCreated}
      />
    </div>
  );
}
