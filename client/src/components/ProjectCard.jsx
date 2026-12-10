import {
  Calendar,
  Clock,
  Code2,
  ExternalLink,
  Eye,
  Pencil,
  Trash2,
} from 'lucide-react';
import { formatProjectDate, getStatusMeta } from '../utils/projectHelpers';

export default function ProjectCard({
  project,
  viewMode = 'grid',
  onView,
  onEdit,
  onDelete,
}) {
  const badge = getStatusMeta(project.status);
  const isList = viewMode === 'list';

  return (
    <article
      className={`ff-glass-card ff-glass-card-hover rounded-2xl p-5 ${
        isList
          ? 'flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between'
          : 'flex h-full flex-col justify-between'
      }`}
    >
      {/* Primary Info */}
      <div className={isList ? 'min-w-0 flex-1' : ''}>
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onView(project.id)}
            className="min-w-0 text-left focus:outline-none focus-visible:underline"
          >
            <h3 className="truncate text-sm font-semibold text-slate-100 transition-colors hover:text-cyan-200">
              {project.name}
            </h3>
          </button>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.pill}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
            {badge.label}
          </span>
        </div>

        <p
          className={`mt-2 text-xs leading-relaxed text-slate-400 ${
            isList ? 'line-clamp-2 lg:max-w-2xl' : 'line-clamp-2'
          }`}
        >
          {project.description || 'No project description provided.'}
        </p>

        {/* Metadata row */}
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <Code2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            {project.primary_language || 'Unspecified'}
          </span>
          <span
            className="inline-flex items-center gap-1.5"
            title="Created date"
          >
            <Calendar className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Created {formatProjectDate(project.created_at)}
          </span>
          <span
            className="inline-flex items-center gap-1.5"
            title="Last updated date"
          >
            <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Updated {formatProjectDate(project.updated_at)}
          </span>
        </div>

        {project.repository_url && (
          <div className="mt-2.5">
            <a
              href={project.repository_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-blue-300 transition-colors hover:text-cyan-200"
            >
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{project.repository_url}</span>
            </a>
          </div>
        )}
      </div>

      {/* Actions */}
      <div
        className={`flex flex-wrap items-center gap-2 ${
          isList
            ? 'shrink-0 border-t border-slate-800/75 pt-3.5 lg:border-t-0 lg:pt-0'
            : 'mt-5 border-t border-slate-800/75 pt-3.5'
        }`}
      >
        <button
          type="button"
          onClick={() => onView(project.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/25 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-200 transition-colors hover:border-blue-400/45 hover:bg-blue-500/20"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          View Project
        </button>

        <button
          type="button"
          onClick={() => onEdit(project.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#0d1527] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit Project
        </button>

        <button
          type="button"
          onClick={() => onDelete(project)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/45 hover:bg-rose-500/20"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete Project
        </button>
      </div>
    </article>
  );
}
