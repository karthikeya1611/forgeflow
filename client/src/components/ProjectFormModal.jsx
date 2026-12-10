import { useEffect, useState } from 'react';
import {
  AlertCircle,
  FolderPlus,
  Loader2,
  Pencil,
  X,
} from 'lucide-react';
import {
  createProject,
  fetchProjectById,
  updateProject,
} from '../services/api';
import {
  isValidHttpUrl,
  PROGRAMMING_LANGUAGES,
  PROJECT_STATUS_OPTIONS,
} from '../utils/projectHelpers';

const INITIAL_FORM = {
  name: '',
  description: '',
  primary_language: 'JavaScript',
  status: 'planning',
  repository_url: '',
};

export default function ProjectFormModal({
  isOpen,
  mode = 'create',
  projectId = null,
  onClose,
  onSuccess,
}) {
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const isEdit = mode === 'edit';

  useEffect(() => {
    if (!isOpen) return undefined;

    setFieldErrors({});
    setSubmitError(null);
    setLoadError(null);

    if (!isEdit) {
      setFormData(INITIAL_FORM);
      setLoadingInitial(false);
      return undefined;
    }

    const controller = new AbortController();

    async function loadProjectDetails() {
      setLoadingInitial(true);
      try {
        const result = await fetchProjectById(projectId, controller.signal);
        const project = result?.data;
        if (!project) {
          setLoadError('Project record could not be loaded.');
          return;
        }
        setFormData({
          name: project.name || '',
          description: project.description || '',
          primary_language: PROGRAMMING_LANGUAGES.includes(
            project.primary_language
          )
            ? project.primary_language
            : 'Other',
          status: project.status || 'planning',
          repository_url: project.repository_url || '',
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          setLoadError(
            err.message || 'Failed to load project details for editing.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingInitial(false);
        }
      }
    }

    loadProjectDetails();
    return () => controller.abort();
  }, [isOpen, isEdit, projectId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const validate = () => {
    const errors = {};
    const trimmedName = formData.name.trim();

    if (!trimmedName) {
      errors.name = 'Project name is required.';
    } else if (trimmedName.length > 120) {
      errors.name = 'Project name must be 120 characters or fewer.';
    }

    if (formData.description.length > 2000) {
      errors.description = 'Description must be 2000 characters or fewer.';
    }

    const trimmedUrl = formData.repository_url.trim();
    if (trimmedUrl && !isValidHttpUrl(trimmedUrl)) {
      errors.repository_url =
        'Enter a valid URL starting with http:// or https://.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting || loadingInitial) return;
    if (!validate()) return;

    setSubmitting(true);
    setSubmitError(null);

    const payload = {
      name: formData.name.trim(),
      description: formData.description.trim(),
      primary_language: formData.primary_language,
      status: formData.status,
      repository_url: formData.repository_url.trim() || null,
    };

    try {
      const response = isEdit
        ? await updateProject(projectId, payload)
        : await createProject(payload);

      onSuccess?.(response?.data, mode);
    } catch (err) {
      const detailText =
        Array.isArray(err.errors) && err.errors.length > 0
          ? err.errors.join(' ')
          : err.message;
      setSubmitError(
        detailText ||
          `Unable to ${isEdit ? 'update' : 'create'} project. Please try again.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-modal-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#040711]/80 backdrop-blur-sm"
        onClick={() => !submitting && onClose()}
        aria-hidden="true"
      />

      {/* Modal Panel */}
      <div className="ff-glass-card relative z-10 w-full max-w-lg overflow-hidden rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#0b1326]/90 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-blue-400/30 bg-gradient-to-br from-blue-600/25 to-violet-600/25 text-cyan-300">
              {isEdit ? (
                <Pencil className="h-4 w-4" aria-hidden="true" />
              ) : (
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2
                id="project-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                {isEdit ? 'Edit Project' : 'Create Project'}
              </h2>
              <p className="text-xs text-slate-400">
                {isEdit
                  ? 'Update repository metadata stored in PostgreSQL.'
                  : 'Register a new development project in ForgeFlow.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        {loadingInitial ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <Loader2
              className="h-6 w-6 animate-spin text-blue-400"
              aria-hidden="true"
            />
            <p className="mt-3 text-sm font-medium text-slate-200">
              Loading project details...
            </p>
          </div>
        ) : loadError ? (
          <div className="space-y-4 px-6 py-8 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300">
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-slate-100">
              Unable to Load Project
            </p>
            <p className="text-xs text-slate-400">{loadError}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-[#0f172a] px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
            >
              Close
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4 p-6">
            {submitError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
                <span>{submitError}</span>
              </div>
            )}

            {/* Project Name */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="project-name"
                  className="text-xs font-medium text-slate-200"
                >
                  Project Name <span className="text-rose-400">*</span>
                </label>
                <span className="font-mono text-[11px] text-slate-500">
                  {formData.name.length}/120
                </span>
              </div>
              <input
                id="project-name"
                type="text"
                maxLength={120}
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                placeholder="e.g. ForgeFlow API Gateway"
                className={`h-10 w-full rounded-xl border bg-[#080d1a]/90 px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:ring-2 focus:outline-none ${
                  fieldErrors.name
                    ? 'border-rose-500/60 focus:border-rose-400 focus:ring-rose-500/20'
                    : 'border-slate-800 focus:border-blue-500/60 focus:ring-blue-500/15'
                }`}
              />
              {fieldErrors.name && (
                <p className="mt-1 text-xs text-rose-400">{fieldErrors.name}</p>
              )}
            </div>

            {/* Project Description */}
            <div>
              <label
                htmlFor="project-description"
                className="mb-1.5 block text-xs font-medium text-slate-200"
              >
                Project Description
              </label>
              <textarea
                id="project-description"
                rows={3}
                maxLength={2000}
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                placeholder="Summarize the project scope, architecture, or goals..."
                className={`w-full rounded-xl border bg-[#080d1a]/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:ring-2 focus:outline-none ${
                  fieldErrors.description
                    ? 'border-rose-500/60 focus:border-rose-400 focus:ring-rose-500/20'
                    : 'border-slate-800 focus:border-blue-500/60 focus:ring-blue-500/15'
                }`}
              />
              {fieldErrors.description && (
                <p className="mt-1 text-xs text-rose-400">
                  {fieldErrors.description}
                </p>
              )}
            </div>

            {/* Language & Status */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="project-language"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Primary Language
                </label>
                <select
                  id="project-language"
                  value={formData.primary_language}
                  onChange={(e) =>
                    handleChange('primary_language', e.target.value)
                  }
                  className="h-10 w-full rounded-xl border border-slate-800 bg-[#080d1a]/90 px-3 text-sm text-slate-100 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
                >
                  {PROGRAMMING_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="project-status"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Project Status
                </label>
                <select
                  id="project-status"
                  value={formData.status}
                  onChange={(e) => handleChange('status', e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-800 bg-[#080d1a]/90 px-3 text-sm text-slate-100 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
                >
                  {PROJECT_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* GitHub Repository URL */}
            <div>
              <label
                htmlFor="project-repo-url"
                className="mb-1.5 block text-xs font-medium text-slate-200"
              >
                GitHub Repository URL{' '}
                <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="project-repo-url"
                type="url"
                value={formData.repository_url}
                onChange={(e) => handleChange('repository_url', e.target.value)}
                placeholder="https://github.com/username/repository"
                className={`h-10 w-full rounded-xl border bg-[#080d1a]/90 px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:ring-2 focus:outline-none ${
                  fieldErrors.repository_url
                    ? 'border-rose-500/60 focus:border-rose-400 focus:ring-rose-500/20'
                    : 'border-slate-800 focus:border-blue-500/60 focus:ring-blue-500/15'
                }`}
              />
              {fieldErrors.repository_url && (
                <p className="mt-1 text-xs text-rose-400">
                  {fieldErrors.repository_url}
                </p>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="flex flex-col-reverse gap-2.5 border-t border-slate-800/80 pt-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-[#0f172a] px-4 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="ff-gradient-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
              >
                {submitting && (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {submitting
                    ? isEdit
                      ? 'Saving Changes...'
                      : 'Creating Project...'
                    : isEdit
                      ? 'Save Changes'
                      : 'Create Project'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
