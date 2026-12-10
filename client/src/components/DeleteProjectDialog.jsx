import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { deleteProject } from '../services/api';

export default function DeleteProjectDialog({
  isOpen,
  project,
  onClose,
  onDeleted,
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setDeleting(false);
    }
  }, [isOpen, project]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !deleting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, deleting, onClose]);

  if (!isOpen || !project) return null;

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);

    try {
      await deleteProject(project.id);
      onDeleted?.(project);
    } catch (err) {
      setError(err.message || 'Unable to delete project. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-dialog-title"
    >
      <div
        className="fixed inset-0 bg-[#040711]/80 backdrop-blur-sm"
        onClick={() => !deleting && onClose()}
        aria-hidden="true"
      />

      <div className="ff-glass-card relative z-10 w-full max-w-md overflow-hidden rounded-2xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/12 text-rose-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="delete-dialog-title"
                className="text-base font-semibold text-slate-100"
              >
                Are you sure you want to delete this project?
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                This will permanently remove{' '}
                <span className="font-semibold text-slate-200">
                  {project.name}
                </span>{' '}
                from PostgreSQL. This action cannot be undone.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-[#0f172a] px-4 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmDelete}
            disabled={deleting}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-gradient-to-r from-rose-600 to-red-600 px-4 py-2.5 text-xs font-medium text-white shadow-[0_6px_18px_-6px_rgba(225,29,72,0.55)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{deleting ? 'Deleting...' : 'Delete Project'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
