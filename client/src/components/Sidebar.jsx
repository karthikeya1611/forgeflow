import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import Logo from './Logo';
import { NAV_ITEMS } from '../data/navigation';

export default function Sidebar({
  activePage,
  onSelectPage,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  apiStatus,
}) {
  const handleNavClick = (pageId) => {
    onSelectPage(pageId);
    onCloseMobile();
  };

  const renderNavContent = (isMobile = false) => {
    const isCollapsed = !isMobile && collapsed;

    return (
      <div className="relative flex h-full flex-col overflow-hidden bg-[#0a1020]">
        {/* Subtle top blue-violet ambient sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-blue-600/8 via-violet-600/5 to-transparent"
        />

        {/* Header / Branding */}
        <div
          className={`relative z-10 flex h-16 shrink-0 items-center border-b border-slate-800/75 ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <Logo collapsed={isCollapsed} />

          {isMobile ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            !isCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )
          )}
        </div>

        {/* Navigation Links */}
        <nav
          aria-label="Primary navigation"
          className="relative z-10 flex-1 space-y-1.5 overflow-y-auto px-3 py-5"
        >
          {!isCollapsed && (
            <p className="mb-2.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </p>
          )}
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                title={isCollapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium transition-all duration-150 ${
                  isCollapsed ? 'justify-center px-2' : ''
                } ${
                  isActive
                    ? 'border-blue-400/30 bg-gradient-to-r from-blue-600/85 via-indigo-600/85 to-violet-600/85 text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.16),0_6px_16px_-6px_rgba(79,70,229,0.5)]'
                    : 'border-transparent text-slate-400 hover:border-slate-800/80 hover:bg-slate-800/45 hover:text-slate-100'
                }`}
              >
                {isActive && !isCollapsed && (
                  <span
                    aria-hidden="true"
                    className="absolute left-1 top-2 bottom-2 w-0.5 rounded-full bg-cyan-300"
                  />
                )}
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
                    isActive
                      ? 'text-cyan-200'
                      : 'text-slate-400 group-hover:text-blue-400'
                  }`}
                  aria-hidden="true"
                />
                {!isCollapsed && (
                  <span className="truncate">{item.label}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer / Expand Toggle + API Health Status */}
        <div className="relative z-10 shrink-0 border-t border-slate-800/75 p-3">
          {!isMobile && isCollapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="mb-2.5 flex w-full items-center justify-center rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <div
            className={`flex items-center rounded-xl border border-slate-800/80 bg-[#0d1527]/90 px-3 py-2.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)] ${
              isCollapsed ? 'justify-center px-2' : 'justify-between gap-2'
            }`}
            title={
              apiStatus === 'connected'
                ? 'Backend API reachable (/api/health)'
                : apiStatus === 'offline'
                  ? 'Backend API offline'
                  : 'Checking backend API'
            }
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  apiStatus === 'connected'
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                    : apiStatus === 'offline'
                      ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]'
                      : 'bg-slate-500'
                }`}
              />
              {!isCollapsed && (
                <span className="truncate text-xs font-medium text-slate-300">
                  {apiStatus === 'connected'
                    ? 'API Connected'
                    : apiStatus === 'offline'
                      ? 'API Offline'
                      : 'Checking API...'}
                </span>
              )}
            </div>
            {!isCollapsed && (
              <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300/90">
                {apiStatus === 'connected' ? 'Live' : 'Local'}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-slate-800/75 transition-all duration-200 ease-out lg:block ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderNavContent(false)}</div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#040711]/75 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] border-r border-slate-800/80 shadow-2xl">
            {renderNavContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}
