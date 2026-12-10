import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Calendar,
  Clock,
  Code2,
  ExternalLink,
  Eye,
  GitBranch,
  History,
  Loader2,
  Pencil,
  Play,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import ProjectFormModal from '../components/ProjectFormModal';
import DeleteProjectDialog from '../components/DeleteProjectDialog';
import {
  fetchProjectAnalysisRuns,
  fetchProjectById,
  fetchProjectUploads,
} from '../services/api';
import {
  formatProjectDateTime,
  getStatusMeta,
} from '../utils/projectHelpers';

export default function ProjectDetailsPage({
  projectId,
  onBack,
  onDeletedRedirect,
  onOpenCodeIntelligence,
  onOpenCopilot,
  onOpenAnalytics,
  onNotify,
}) {
  const [project, setProject] = useState(null);
  const [uploads, setUploads] = useState([]);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadProject() {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchProjectById(projectId, controller.signal);
        if (!result?.data) {
          setError('Project not found.');
          setProject(null);
          return;
        }
        setProject(result.data);

        const [uploadsRes, runsRes] = await Promise.all([
          fetchProjectUploads(projectId, controller.signal).catch(() => ({
            data: [],
          })),
          fetchProjectAnalysisRuns(projectId, controller.signal).catch(() => ({
            data: [],
          })),
        ]);

        setUploads(Array.isArray(uploadsRes?.data) ? uploadsRes.data : []);
        setRuns(Array.isArray(runsRes?.data) ? runsRes.data : []);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to load project details.');
          setProject(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadProject();
    return () => controller.abort();
  }, [projectId, reloadToken]);

  const handleEditSuccess = (updatedProject) => {
    setEditOpen(false);
    if (updatedProject) {
      setProject(updatedProject);
    } else {
      setReloadToken((n) => n + 1);
    }
    onNotify?.({
      variant: 'success',
      title: 'Project Updated',
      message: `"${updatedProject?.name || 'Project'}" has been updated in PostgreSQL.`,
    });
  };

  const handleDeleted = (deletedProject) => {
    setDeleteOpen(false);
    onNotify?.({
      variant: 'success',
      title: 'Project Deleted',
      message: `"${deletedProject?.name || 'Project'}" was permanently removed.`,
    });
    onDeletedRedirect?.();
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-blue-400/40 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Projects
        </button>

        <div
          role="status"
          aria-live="polite"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center"
        >
          <Loader2
            className="h-7 w-7 animate-spin text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-200">
            Loading project details...
          </p>
        </div>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-blue-400/40 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Projects
        </button>

        <div
          role="alert"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl border-rose-500/30 px-6 py-14 text-center"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/10 text-rose-300">
            <AlertCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-100">
            Project Unavailable
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
            {error || 'The requested project could not be found.'}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="ff-gradient-btn mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Return to My Projects
          </button>
        </div>
      </div>
    );
  }

  const badge = getStatusMeta(project.status);
  const latestUpload = uploads[0] || null;
  const latestRun = runs[0] || null;

  return (
    <div className="space-y-7">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-blue-400/40 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Projects
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/45 hover:text-white"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit Project
          </button>

          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete Project
          </button>
        </div>
      </div>

      {/* Project Overview Card */}
      <section
        aria-label="Project overview"
        className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-8"
      >
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />

        <div className="relative z-10 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded-md border border-blue-400/25 bg-blue-500/10 px-2 py-0.5 font-mono text-[11px] text-cyan-200">
                  ID #{project.id}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.pill}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                  {badge.label}
                </span>
              </div>

              <h2 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {project.name}
              </h2>

              <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-slate-300/90">
                {project.description ||
                  'No description has been added for this project yet.'}
              </p>
            </div>
          </div>

          {/* Structured Metadata Grid */}
          <div className="grid grid-cols-1 gap-4 border-t border-slate-800/80 pt-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/75 p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Primary Language
              </p>
              <p className="mt-1.5 inline-flex items-center gap-2 text-sm font-medium text-slate-100">
                <Code2 className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                {project.primary_language || 'Unspecified'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/75 p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Repository URL
              </p>
              {project.repository_url ? (
                <a
                  href={project.repository_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-blue-300 transition-colors hover:text-cyan-200"
                >
                  <GitBranch className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{project.repository_url}</span>
                  <ExternalLink
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                </a>
              ) : (
                <p className="mt-1.5 text-sm text-slate-400">Not linked</p>
              )}
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/75 p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Created Date
              </p>
              <p className="mt-1.5 inline-flex items-center gap-2 text-sm font-medium text-slate-100">
                <Calendar className="h-4 w-4 text-blue-400" aria-hidden="true" />
                {formatProjectDateTime(project.created_at)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/75 p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Last Updated
              </p>
              <p className="mt-1.5 inline-flex items-center gap-2 text-sm font-medium text-slate-100">
                <Clock className="h-4 w-4 text-violet-400" aria-hidden="true" />
                {formatProjectDateTime(project.updated_at)}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Project Workspace */}
      <section aria-label="Project workspace modules" className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-slate-100">
            Project Workspace
          </h3>
          <p className="text-xs text-slate-400">
            Active static analysis tools and integrated workspace modules
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Actionable Code Intelligence Entry Point */}
          <div className="ff-glass-card ff-glass-card-hover flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-400/25 bg-blue-500/12 text-blue-300">
                  <Code2 className="h-[18px] w-[18px]" aria-hidden="true" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Code Intelligence
                  </h4>
                  <span className="mt-0.5 inline-block rounded-full border border-cyan-400/25 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
                    {latestUpload
                      ? `${latestUpload.supported_files} files extracted`
                      : 'Ready for ZIP upload'}
                  </span>
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-slate-400">
                Upload a ZIP archive of this project to inventory languages and
                run local Semgrep Community Edition static analysis.
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenCodeIntelligence?.(project.id, null)}
                className="ff-gradient-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white"
              >
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                Upload Codebase
              </button>

              <button
                type="button"
                onClick={() => onOpenCodeIntelligence?.(project.id, null)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/30 bg-blue-500/10 px-3.5 py-2 text-xs font-medium text-blue-200 transition-colors hover:bg-blue-500/20"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Analyze Project
              </button>

              <button
                type="button"
                disabled={!latestRun}
                onClick={() =>
                  latestRun &&
                  onOpenCodeIntelligence?.(project.id, latestRun.id)
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-400/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                View Latest Analysis
              </button>
            </div>
          </div>

          {/* Code Analysis History Summary Card */}
          <div className="ff-glass-card ff-glass-card-hover flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-400/25 bg-cyan-500/12 text-cyan-300">
                  <History className="h-[18px] w-[18px]" aria-hidden="true" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Code Analysis History
                  </h4>
                  <span className="mt-0.5 inline-block rounded-full border border-slate-700/80 bg-slate-800/70 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {runs.length} {runs.length === 1 ? 'scan' : 'scans'} recorded
                  </span>
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-slate-400">
                {latestRun
                  ? `Latest scan (Run #${latestRun.id}) is "${latestRun.status}"${
                      latestRun.status === 'completed'
                        ? ` with ${latestRun.total_findings} potential finding(s).`
                        : '.'
                    }`
                  : 'No static analysis runs have been recorded for this project yet.'}
              </p>
            </div>

            {latestRun && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() =>
                    onOpenCodeIntelligence?.(project.id, latestRun.id)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-blue-400/45 hover:text-white"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Inspect Run #{latestRun.id}
                </button>
              </div>
            )}
          </div>

          {/* Live Workspace Module Links: AI Copilot & Analytics */}
          <div className="ff-glass-card ff-glass-card-hover flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/12 text-violet-300">
                  <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    AI Copilot
                  </h4>
                  <span className="mt-0.5 inline-block rounded-full border border-violet-400/30 bg-violet-500/12 px-2 py-0.5 text-[10px] font-medium text-violet-200">
                    Gemini Assistant Ready
                  </span>
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-slate-400">
                Ask architecture questions, explain Semgrep findings, generate fix suggestions, and create unit tests or docs grounded in uploaded files.
              </p>
            </div>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => onOpenCopilot?.()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/30 bg-violet-500/12 px-3.5 py-2 text-xs font-medium text-violet-200 transition-colors hover:bg-violet-500/20"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Open AI Copilot
              </button>
            </div>
          </div>

          <div className="ff-glass-card ff-glass-card-hover flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-purple-400/25 bg-purple-500/12 text-purple-300">
                  <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Project Analytics
                  </h4>
                  <span className="mt-0.5 inline-block rounded-full border border-cyan-400/30 bg-cyan-500/12 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
                    PostgreSQL Telemetry
                  </span>
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-slate-400">
                Inspect Semgrep severity trends, ML vulnerability risk score distributions, and AI Copilot usage metrics across your projects.
              </p>
            </div>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => onOpenAnalytics?.()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/12 px-3.5 py-2 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20"
              >
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                Open Analytics Dashboard
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Edit Modal */}
      <ProjectFormModal
        isOpen={editOpen}
        mode="edit"
        projectId={project.id}
        onClose={() => setEditOpen(false)}
        onSuccess={handleEditSuccess}
      />

      {/* Delete Dialog */}
      <DeleteProjectDialog
        isOpen={deleteOpen}
        project={project}
        onClose={() => setDeleteOpen(false)}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
