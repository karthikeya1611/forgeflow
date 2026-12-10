export default function Logo({ collapsed = false, size = 'md' }) {
  const iconBoxSize = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9';
  const svgSize = size === 'sm' ? 18 : 22;

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        className={`relative flex ${iconBoxSize} shrink-0 items-center justify-center rounded-xl border border-blue-400/30 bg-gradient-to-br from-[#102046] via-[#0d1734] to-[#19153f] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12),0_4px_14px_-4px_rgba(37,99,235,0.4)]`}
      >
        <svg
          width={svgSize}
          height={svgSize}
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id="ff-mark-hex"
              x1="12"
              y1="10"
              x2="52"
              y2="54"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="50%" stopColor="#3B82F6" />
              <stop offset="100%" stopColor="#8B5CF6" />
            </linearGradient>
            <linearGradient
              id="ff-mark-flow"
              x1="18"
              y1="20"
              x2="46"
              y2="44"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#67E8F9" />
              <stop offset="55%" stopColor="#60A5FA" />
              <stop offset="100%" stopColor="#A78BFA" />
            </linearGradient>
          </defs>
          <path
            d="M32 9L51 19.5V44.5L32 55L13 44.5V19.5L32 9Z"
            stroke="url(#ff-mark-hex)"
            strokeWidth="3.2"
            strokeLinejoin="round"
            fill="#0A1228"
            fillOpacity="0.65"
          />
          <path
            d="M23.5 23.5H40.5M23.5 23.5V41M23.5 32.5H36"
            stroke="url(#ff-mark-flow)"
            strokeWidth="4.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="40.5" cy="40" r="3.8" fill="#38BDF8" />
          <circle cx="40.5" cy="23.5" r="2.5" fill="#A78BFA" />
        </svg>
      </div>

      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold tracking-tight text-slate-50">
              ForgeFlow
            </span>
            <span className="rounded border border-blue-400/25 bg-blue-500/12 px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase tracking-wider text-cyan-300">
              AI
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            Developer Platform
          </p>
        </div>
      )}
    </div>
  );
}
