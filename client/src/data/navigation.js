import {
  LayoutDashboard,
  FolderKanban,
  Code2,
  Sparkles,
  BarChart3,
  Settings,
} from 'lucide-react';

export const NAV_ITEMS = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Workspace summary, quick actions, and recent status',
    icon: LayoutDashboard,
  },
  {
    id: 'projects',
    label: 'Projects',
    description: 'Repository connections and project management',
    icon: FolderKanban,
  },
  {
    id: 'code-intelligence',
    label: 'Code Intelligence',
    description: 'Codebase structure, bug detection, and quality checks',
    icon: Code2,
  },
  {
    id: 'ai-copilot',
    label: 'AI Copilot',
    description: 'Contextual codebase Q&A, refactoring, and test generation',
    icon: Sparkles,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    description: 'Engineering velocity, quality trends, and workflow insights',
    icon: BarChart3,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Workspace preferences and environment configuration',
    icon: Settings,
  },
];
