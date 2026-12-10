import { ArrowRight, Code2, FolderPlus, Sparkles } from 'lucide-react';

const ACTIONS = [
  {
    id: 'create-project',
    title: 'Create Project',
    description: 'Initialize a repository workspace for tracking and analysis.',
    buttonLabel: 'Create Project',
    icon: FolderPlus,
    iconWrap: 'border-blue-400/25 bg-blue-500/12 text-blue-300',
    btnGradient:
      'from-blue-600 via-blue-500 to-indigo-600 border-blue-400/35 shadow-[0_6px_18px_-6px_rgba(37,99,235,0.55)]',
  },
  {
    id: 'analyze-code',
    title: 'Analyze Code',
    description: 'Run static checks, bug detection, and quality inspection.',
    buttonLabel: 'Analyze Code',
    icon: Code2,
    iconWrap: 'border-cyan-400/25 bg-cyan-500/12 text-cyan-300',
    btnGradient:
      'from-cyan-600 via-blue-600 to-indigo-600 border-cyan-400/35 shadow-[0_6px_18px_-6px_rgba(8,145,178,0.5)]',
  },
  {
    id: 'open-copilot',
    title: 'Open AI Copilot',
    description: 'Ask architecture questions or generate targeted test suites.',
    buttonLabel: 'Open AI Copilot',
    icon: Sparkles,
    iconWrap: 'border-violet-400/25 bg-violet-500/12 text-violet-300',
    btnGradient:
      'from-indigo-600 via-violet-600 to-purple-600 border-violet-400/35 shadow-[0_6px_18px_-6px_rgba(124,58,237,0.55)]',
  },
];

export default function QuickActions({ onTriggerAction }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {ACTIONS.map((action) => {
        const Icon = action.icon;
        return (
          <div
            key={action.id}
            className="ff-glass-card ff-glass-card-hover flex flex-col justify-between rounded-2xl p-5"
          >
            <div>
              <div
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${action.iconWrap}`}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </div>
              <h4 className="mt-4 text-sm font-semibold text-slate-100">
                {action.title}
              </h4>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {action.description}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onTriggerAction(action.id)}
              className={`group mt-5 inline-flex w-full items-center justify-between rounded-xl border bg-gradient-to-r px-4 py-2.5 text-xs font-medium text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${action.btnGradient}`}
            >
              <span>{action.buttonLabel}</span>
              <ArrowRight
                className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          </div>
        );
      })}
    </div>
  );
}
