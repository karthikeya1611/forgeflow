import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FolderGit2,
  FolderKanban,
  FolderPlus,
  LayoutGrid,
  List,
  Loader2,
  PauseCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import StatCard from '../components/StatCard';
import EmptyState from '../components/EmptyState';
import ProjectCard from '../components/ProjectCard';
import ProjectFormModal from '../components/ProjectFormModal';
import DeleteProjectDialog from '../components/DeleteProjectDialog';
import { fetchProjects } from '../services/api';
import {
  computeProjectStats,
  PROJECT_STATUS_OPTIONS,
} from '../utils/projectHelpers';

export default function ProjectsPage({
  initialSearch = '',
  searchSeed = null,
  onViewProject,
  onNotify,
}) {
  const initialQuery = searchSeed?.query ?? initialSearch ?? '';
  const [projects, setProjects] = useState([]);
  const [allProjectsForStats, setAllProjectsForStats] = useState([]);
  const [hasLoadedStats, setHasLoadedStats] = useState(false);

  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQuery.trim());
  const [viewMode, setViewMode] = useState('grid');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Modal & dialog state
  const [formModal, setFormModal] = useState({
    isOpen: false,
    mode: 'create',
    projectId: null,
  });
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    if (searchSeed && searchSeed.seq > 0) {
      const next = searchSeed.query || '';
      setSearchInput(next);
      setDebouncedSearch(next.trim());
    }
  }, [searchSeed]);

  useEffect(() => {
    if (!searchSeed && initialSearch) {
      setSearchInput(initialSearch);
      setDebouncedSearch(initialSearch.trim());
    }
  }, [initialSearch, searchSeed]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadFilteredProjects() {
      setLoading(true);
      setError(null);
      try {
        const filteredRes = await fetchProjects(
          {
            status: statusFilter,
            search: debouncedSearch,
            sortBy: 'updated_at',
            sortOrder: 'desc',
          },
          controller.signal
        );

        const list = Array.isArray(filteredRes?.data) ? filteredRes.data : [];
        setProjects(list);

        if (statusFilter === 'all' && debouncedSearch === '') {
          setAllProjectsForStats(list);
          setHasLoadedStats(true);
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(
            err.message || 'Unable to load projects from the ForgeFlow API.'
          );
          setProjects([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadFilteredProjects();
    return () => controller.abort();
  }, [statusFilter, debouncedSearch, reloadToken]);

  // Refresh unfiltered summary stats only on initial load (when filtered) or explicit reloadToken changes
  useEffect(() => {
    if (statusFilter === 'all' && debouncedSearch === '') {
      return undefined;
    }
    if (hasLoadedStats && reloadToken === 0) {
      return undefined;
    }

    const controller = new AbortController();
    fetchProjects({ sortBy: 'updated_at', sortOrder: 'desc' }, controller.signal)
      .then((res) => {
        if (Array.isArray(res?.data)) {
          setAllProjectsForStats(res.data);
          setHasLoadedStats(true);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [reloadToken]);

  const handleResetFilters = useCallback(() => {
    setStatusFilter('all');
    setSearchInput('');
    setDebouncedSearch('');
  }, []);

  const handleOpenCreate = () => {
    setFormModal({ isOpen: true, mode: 'create', projectId: null });
  };

  const handleOpenEdit = (projectId) => {
    setFormModal({ isOpen: true, mode: 'edit', projectId });
  };

  const handleCloseFormModal = () => {
    setFormModal({ isOpen: false, mode: 'create', projectId: null });
  };

  const handleFormSuccess = (savedProject, mode) => {
    handleCloseFormModal();
    setReloadToken((n) => n + 1);
    onNotify?.({
      variant: 'success',
      title:
        mode === 'edit'
          ? 'Project Updated'
          : 'Project Created',
      message:
        mode === 'edit'
          ? `"${savedProject?.name || 'Project'}" has been updated in PostgreSQL.`
          : `"${savedProject?.name || 'Project'}" has been saved to PostgreSQL.`,
    });
  };

  const handleDeleted = (deletedProject) => {
    setDeleteTarget(null);
    setReloadToken((n) => n + 1);
    onNotify?.({
      variant: 'success',
      title: 'Project Deleted',
      message: `"${deletedProject?.name || 'Project'}" was permanently removed.`,
    });
  };

  const hasActiveFilters = statusFilter !== 'all' || debouncedSearch !== '';
  const stats = computeProjectStats(allProjectsForStats);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/12 px-3 py-1 text-[11px] font-medium text-cyan-200">
              <FolderKanban className="h-3.5 w-3.5 text-blue-300" />
              PostgreSQL Repository Workspace
            </span>
            <h2 className="mt-3 text-xl font-bold tracking-tight text-white sm:text-2xl">
              My Projects
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300/90">
              Manage, organize and track all your development projects.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setReloadToken((n) => n + 1)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-[#0d1527]/90 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-blue-400/40 hover:text-white disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={handleOpenCreate}
              className="ff-gradient-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <FolderPlus className="h-4 w-4 text-cyan-200" aria-hidden="true" />
              Create Project
            </button>
          </div>
        </div>
      </section>

      {/* Project Statistics (computed from actual PostgreSQL records) */}
      <section aria-label="Project statistics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            title="Total Projects"
            value={hasLoadedStats ? stats.total : '—'}
            statusLabel={
              hasLoadedStats
                ? 'Synced with PostgreSQL'
                : 'Loading project count...'
            }
            icon={FolderKanban}
            accent="blue"
          />
          <StatCard
            title="In Progress"
            value={hasLoadedStats ? stats.inProgress : '—'}
            statusLabel={
              hasLoadedStats
                ? 'Active development tracks'
                : 'Loading active count...'
            }
            icon={Activity}
            accent="cyan"
          />
          <StatCard
            title="Completed"
            value={hasLoadedStats ? stats.completed : '—'}
            statusLabel={
              hasLoadedStats
                ? 'Delivered repositories'
                : 'Loading completed count...'
            }
            icon={CheckCircle2}
            accent="violet"
          />
          <StatCard
            title="On Hold"
            value={hasLoadedStats ? stats.onHold : '—'}
            statusLabel={
              hasLoadedStats ? 'Paused initiatives' : 'Loading paused count...'
            }
            icon={PauseCircle}
            accent="purple"
          />
        </div>
      </section>

      {/* Controls Toolbar: Search, Status Dropdown, Grid/List Toggle */}
      <section
        aria-label="Filter and view controls"
        className="ff-glass-card flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        {/* Search Input */}
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search projects by name..."
            aria-label="Search projects by name"
            className="h-9 w-full rounded-xl border border-slate-800/90 bg-[#080d1a]/85 pr-9 pl-9 text-xs text-slate-100 placeholder:text-slate-500 transition-all focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Status Filter Dropdown + Grid/List Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:justify-end">
          <div className="flex items-center gap-2">
            <label htmlFor="projects-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="projects-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-xl border border-slate-800/90 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-200 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
            >
              <option value="all">All Projects</option>
              {PROJECT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div
            role="group"
            aria-label="Project layout view"
            className="inline-flex rounded-xl border border-slate-800/90 bg-[#080d1a]/90 p-1"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              title="Grid view"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === 'grid'
                  ? 'bg-gradient-to-r from-blue-600/85 to-violet-600/85 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              title="List view"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === 'list'
                  ? 'bg-gradient-to-r from-blue-600/85 to-violet-600/85 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">List</span>
            </button>
          </div>
        </div>
      </section>

      {/* Projects Content States */}
      {loading ? (
        <div
          role="status"
          aria-live="polite"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center"
        >
          <Loader2
            className="h-7 w-7 animate-spin text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-200">
            Loading projects from PostgreSQL...
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Querying ForgeFlow backend API
          </p>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl border-amber-500/30 px-6 py-12 text-center"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/10 text-amber-300">
            <AlertCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-sm font-semibold text-slate-100">
            Unable to Load Projects
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
            {error}
          </p>
          <button
            type="button"
            onClick={() => setReloadToken((n) => n + 1)}
            className="ff-gradient-btn mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Try Again
          </button>
        </div>
      ) : projects.length === 0 ? (
        <div className="ff-glass-card rounded-2xl p-6">
          <EmptyState
            icon={FolderGit2}
            badge={hasActiveFilters ? 'No Matches' : 'PostgreSQL Ready'}
            title={
              hasActiveFilters
                ? 'No projects match your current filters'
                : 'No projects in your workspace yet'
            }
            description={
              hasActiveFilters
                ? 'Try clearing your search query or choosing a different status filter.'
                : 'Create your first development project to start organizing repositories, running Semgrep scans, ML risk checks, and AI Copilot workflows.'
            }
            actionLabel={hasActiveFilters ? 'Clear Filters' : 'Create Project'}
            onAction={hasActiveFilters ? handleResetFilters : handleOpenCreate}
          />
        </div>
      ) : (
        <section aria-label="Projects list" className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <p className="text-xs text-slate-400">
              Showing{' '}
              <span className="font-semibold text-slate-200">
                {projects.length}
              </span>{' '}
              {projects.length === 1 ? 'project' : 'projects'}
              {hasActiveFilters ? ' (filtered)' : ''}
            </p>
          </div>

          <div
            className={
              viewMode === 'list'
                ? 'flex flex-col gap-3.5'
                : 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
            }
          >
            {projects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                viewMode={viewMode}
                onView={onViewProject}
                onEdit={handleOpenEdit}
                onDelete={(proj) => setDeleteTarget(proj)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Create / Edit Modal */}
      <ProjectFormModal
        isOpen={formModal.isOpen}
        mode={formModal.mode}
        projectId={formModal.projectId}
        onClose={handleCloseFormModal}
        onSuccess={handleFormSuccess}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteProjectDialog
        isOpen={Boolean(deleteTarget)}
        project={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
