import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Code2,
  FolderKanban,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import EmptyState from '../components/EmptyState';
import CodeUploadSection from '../components/code-intelligence/CodeUploadSection';
import AnalysisResultsSection from '../components/code-intelligence/AnalysisResultsSection';
import AnalysisHistorySection from '../components/code-intelligence/AnalysisHistorySection';
import MlPredictionSection from '../components/code-intelligence/MlPredictionSection';
import {
  fetchAnalysisFindings,
  fetchAnalysisRun,
  fetchProjectAnalysisRuns,
  fetchProjects,
  fetchProjectUploads,
  startCodeAnalysis,
  uploadProjectCodebase,
} from '../services/api';

export default function CodeIntelligencePage({
  preselectedProjectId = null,
  preselectedRunId = null,
  onNavigateProjects,
  onNotify,
}) {
  const [projects, setProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectsError, setProjectsError] = useState(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');

  const [latestUpload, setLatestUpload] = useState(null);
  const [analysisRuns, setAnalysisRuns] = useState([]);
  const [activeRun, setActiveRun] = useState(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState(null);
  const [uploadConfirmation, setUploadConfirmation] = useState(null);

  const [startingAnalysis, setStartingAnalysis] = useState(false);

  const [findings, setFindings] = useState([]);
  const [loadingFindings, setLoadingFindings] = useState(false);
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortBy, setSortBy] = useState('severity');
  const [sortOrder, setSortOrder] = useState('asc');

  const [reloadCounter, setReloadCounter] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Load projects list
  useEffect(() => {
    const controller = new AbortController();

    async function loadProjectsList() {
      setLoadingProjects(true);
      setProjectsError(null);
      try {
        const res = await fetchProjects(
          { sortBy: 'updated_at', sortOrder: 'desc' },
          controller.signal
        );
        const list = Array.isArray(res?.data) ? res.data : [];
        setProjects(list);

        if (list.length > 0) {
          const preferred =
            preselectedProjectId &&
            list.find((p) => String(p.id) === String(preselectedProjectId));
          setSelectedProjectId((prev) => {
            if (preferred) return String(preferred.id);
            if (prev && list.some((p) => String(p.id) === String(prev))) {
              return prev;
            }
            return String(list[0].id);
          });
        } else {
          setSelectedProjectId('');
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setProjectsError(err.message || 'Failed to load projects.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingProjects(false);
        }
      }
    }

    loadProjectsList();
    return () => controller.abort();
  }, [preselectedProjectId]);

  // Load uploads & analysis history for selected project
  useEffect(() => {
    if (!selectedProjectId) {
      setLatestUpload(null);
      setAnalysisRuns([]);
      setActiveRun(null);
      return undefined;
    }

    const controller = new AbortController();

    async function loadProjectIntelligence() {
      setLoadingWorkspace(true);
      setUploadError(null);
      try {
        const [uploadsRes, runsRes] = await Promise.all([
          fetchProjectUploads(selectedProjectId, controller.signal),
          fetchProjectAnalysisRuns(selectedProjectId, controller.signal),
        ]);

        const uploads = Array.isArray(uploadsRes?.data) ? uploadsRes.data : [];
        const runs = Array.isArray(runsRes?.data) ? runsRes.data : [];

        setLatestUpload(uploads[0] || null);
        setAnalysisRuns(runs);

        setActiveRun((prev) => {
          if (preselectedRunId) {
            const requested = runs.find(
              (r) => String(r.id) === String(preselectedRunId)
            );
            if (requested) return requested;
          }
          if (prev && runs.some((r) => r.id === prev.id)) {
            return runs.find((r) => r.id === prev.id);
          }
          return runs[0] || null;
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          onNotify?.({
            variant: 'error',
            title: 'Code Intelligence Error',
            message: err.message || 'Unable to load project uploads or runs.',
          });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingWorkspace(false);
        }
      }
    }

    loadProjectIntelligence();
    return () => controller.abort();
  }, [selectedProjectId, preselectedRunId, reloadCounter, onNotify]);

  // Poll active scan run while pending or running
  useEffect(() => {
    if (
      !activeRun ||
      (activeRun.status !== 'pending' && activeRun.status !== 'running')
    ) {
      return undefined;
    }

    const controller = new AbortController();
    const intervalId = setInterval(async () => {
      try {
        const res = await fetchAnalysisRun(activeRun.id, controller.signal);
        const updated = res?.data;
        if (!updated) return;

        setActiveRun(updated);
        setAnalysisRuns((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      } catch {
        // Retry on next poll interval unless aborted
      }
    }, 2000);

    return () => {
      clearInterval(intervalId);
      controller.abort();
    };
  }, [activeRun?.id, activeRun?.status]);

  // Load findings when active run is completed or filters change
  useEffect(() => {
    if (!activeRun || activeRun.status !== 'completed') {
      setFindings([]);
      return undefined;
    }

    const controller = new AbortController();

    async function loadFindings() {
      setLoadingFindings(true);
      try {
        const res = await fetchAnalysisFindings(
          activeRun.id,
          {
            severity: severityFilter,
            search: debouncedSearch,
            sortBy,
            sortOrder,
          },
          controller.signal
        );
        setFindings(Array.isArray(res?.data) ? res.data : []);
      } catch (err) {
        if (err.name !== 'AbortError') {
          onNotify?.({
            variant: 'error',
            title: 'Unable to Load Findings',
            message: err.message || 'Failed to retrieve scan findings.',
          });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingFindings(false);
        }
      }
    }

    loadFindings();
    return () => controller.abort();
  }, [
    activeRun?.id,
    activeRun?.status,
    severityFilter,
    debouncedSearch,
    sortBy,
    sortOrder,
    onNotify,
  ]);

  const handleUploadFile = async (file) => {
    if (!selectedProjectId || uploading) return;

    setUploading(true);
    setUploadProgress(0);
    setUploadError(null);
    setUploadConfirmation(null);

    try {
      const response = await uploadProjectCodebase(
        selectedProjectId,
        file,
        setUploadProgress
      );
      const uploadedRecord = response?.data;
      setLatestUpload(uploadedRecord || null);
      setUploadProgress(100);
      setUploadConfirmation(
        `Extracted ${uploadedRecord?.supported_files ?? 0} supported files from "${file.name}". Ready to run Semgrep analysis.`
      );
      onNotify?.({
        variant: 'success',
        title: 'Codebase Uploaded',
        message: `"${file.name}" was securely extracted and indexed.`,
      });
    } catch (err) {
      setUploadError(
        err.message || 'Failed to upload and extract ZIP archive.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleStartAnalysis = async (uploadId) => {
    if (!uploadId || startingAnalysis) return;
    setStartingAnalysis(true);

    try {
      const response = await startCodeAnalysis(uploadId);
      const run = response?.data;
      if (run) {
        setActiveRun(run);
        setAnalysisRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      }
    } catch (err) {
      onNotify?.({
        variant: 'error',
        title: 'Analysis Failed to Start',
        message: err.message || 'Unable to trigger static code analysis.',
      });
    } finally {
      setStartingAnalysis(false);
    }
  };

  const isRunInProgress =
    startingAnalysis ||
    activeRun?.status === 'pending' ||
    activeRun?.status === 'running';

  return (
    <div className="space-y-7">
      {/* Page Header & Project Selector */}
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />

        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/12 px-3 py-1 text-[11px] font-medium text-cyan-200">
              <Code2 className="h-3.5 w-3.5 text-blue-300" />
              Semgrep Community Edition · Local Static Analysis
            </span>
            <h2 className="mt-3 text-xl font-bold tracking-tight text-white sm:text-2xl">
              Code Intelligence
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300/90">
              Understand your codebase, identify potential issues and improve
              code quality.
            </p>
          </div>

          {/* Project Selection Control */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-[230px]">
              <label
                htmlFor="ci-project-select"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Active Project
              </label>
              <select
                id="ci-project-select"
                value={selectedProjectId}
                disabled={loadingProjects || projects.length === 0 || uploading}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  setUploadConfirmation(null);
                  setUploadError(null);
                }}
                className="h-10 w-full rounded-xl border border-slate-700/90 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-100 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none disabled:opacity-60"
              >
                {projects.length === 0 ? (
                  <option value="">No projects available</option>
                ) : (
                  projects.map((proj) => (
                    <option key={proj.id} value={String(proj.id)}>
                      {proj.name} ({proj.primary_language || 'Unspecified'})
                    </option>
                  ))
                )}
              </select>
            </div>

            {selectedProjectId && (
              <button
                type="button"
                onClick={() => setReloadCounter((c) => c + 1)}
                disabled={loadingWorkspace}
                className="mt-auto inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0d1527]/90 px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-blue-400/40 hover:text-white disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingWorkspace ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            )}
          </div>
        </div>
      </section>

      {loadingProjects ? (
        <div className="ff-glass-card flex flex-col items-center justify-center rounded-2xl py-16 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
          <p className="mt-3 text-sm font-medium text-slate-200">
            Loading workspace projects...
          </p>
        </div>
      ) : projectsError ? (
        <div
          role="alert"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl border-rose-500/30 px-6 py-12 text-center"
        >
          <AlertCircle className="h-7 w-7 text-rose-400" />
          <p className="mt-3 text-sm font-semibold text-slate-100">
            Unable to Load Projects
          </p>
          <p className="mt-1 text-xs text-slate-400">{projectsError}</p>
        </div>
      ) : projects.length === 0 ? (
        <div className="ff-glass-card rounded-2xl p-6">
          <EmptyState
            icon={FolderKanban}
            badge="Project Required"
            title="Create a project before running Code Intelligence"
            description="Every uploaded ZIP archive and static analysis scan is associated with a ForgeFlow project."
            actionLabel="Go to My Projects"
            onAction={onNavigateProjects}
          />
        </div>
      ) : (
        <>
          <CodeUploadSection
            key={selectedProjectId || 'none'}
            projectSelected={Boolean(selectedProjectId)}
            latestUpload={latestUpload}
            uploading={uploading}
            uploadProgress={uploadProgress}
            uploadError={uploadError}
            uploadConfirmation={uploadConfirmation}
            analyzing={isRunInProgress}
            onUploadFile={handleUploadFile}
            onStartAnalysis={handleStartAnalysis}
          />

          <AnalysisResultsSection
            activeRun={activeRun}
            findings={findings}
            loadingFindings={loadingFindings}
            severityFilter={severityFilter}
            onSeverityFilterChange={setSeverityFilter}
            searchQuery={searchInput}
            onSearchQueryChange={setSearchInput}
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortOrder={sortOrder}
            onSortOrderChange={setSortOrder}
          />

          <AnalysisHistorySection
            runs={analysisRuns}
            activeRunId={activeRun?.id || null}
            onSelectRun={(run) => {
              setActiveRun(run);
              setSeverityFilter('ALL');
              setSearchInput('');
            }}
          />
        </>
      )}

      <MlPredictionSection selectedProjectId={selectedProjectId || null} />
    </div>
  );
}
