export const PROJECT_STATUS_OPTIONS = [
  { value: 'planning', label: 'Planning' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'on_hold', label: 'On Hold' },
];

export const PROGRAMMING_LANGUAGES = [
  'JavaScript',
  'Python',
  'Java',
  'C++',
  'TypeScript',
  'HTML/CSS',
  'Other',
];

const STATUS_META = {
  planning: {
    label: 'Planning',
    pill: 'border-blue-400/30 bg-blue-500/12 text-blue-300',
    dot: 'bg-blue-400',
  },
  in_progress: {
    label: 'In Progress',
    pill: 'border-cyan-400/30 bg-cyan-500/12 text-cyan-200',
    dot: 'bg-cyan-400',
  },
  completed: {
    label: 'Completed',
    pill: 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  on_hold: {
    label: 'On Hold',
    pill: 'border-amber-400/30 bg-amber-500/12 text-amber-300',
    dot: 'bg-amber-400',
  },
};

export function getStatusMeta(status) {
  return STATUS_META[status] || STATUS_META.planning;
}

export function formatProjectDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatProjectDateTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function computeProjectStats(projects = []) {
  const stats = {
    total: projects.length,
    planning: 0,
    inProgress: 0,
    completed: 0,
    onHold: 0,
  };

  for (const project of projects) {
    if (project.status === 'planning') stats.planning += 1;
    else if (project.status === 'in_progress') stats.inProgress += 1;
    else if (project.status === 'completed') stats.completed += 1;
    else if (project.status === 'on_hold') stats.onHold += 1;
  }

  return stats;
}
