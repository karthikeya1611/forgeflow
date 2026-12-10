import { useState, useRef, useEffect } from 'react';
import { Bell, Menu, Search, User } from 'lucide-react';
import { formatProjectDateTime } from '../utils/projectHelpers';

export default function TopNav({
  currentPage,
  onOpenMobileMenu,
  onSearchPlaceholder,
  recentEvents = [],
  onSelectPage,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState(null); // 'notifications' | 'profile' | null
  const menuContainerRef = useRef(null);

  const searchInputRef = useRef(null);
  const mobileSearchInputRef = useRef(null);

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target)
      ) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const tag = event.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    onSearchPlaceholder(searchQuery.trim());
    setMobileSearchOpen(false);
  };

  return (
    <div className="sticky top-0 z-30 border-b border-slate-800/75 bg-[#0a1020]/85 backdrop-blur-xl">
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
      {/* Left: Mobile Trigger + Current Page Title */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800/80 bg-[#0f172a] text-slate-300 transition-colors hover:border-blue-500/40 hover:text-white lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-base font-semibold tracking-tight text-slate-50 sm:text-lg">
              {currentPage?.label || 'Overview'}
            </h1>
          </div>
          <p className="hidden truncate text-xs text-slate-400 md:block">
            {currentPage?.description}
          </p>
        </div>
      </div>

      {/* Right: Search, Notifications, User Profile */}
      <div
        ref={menuContainerRef}
        className="flex items-center gap-2 sm:gap-3"
      >
        <form
          onSubmit={handleSearchSubmit}
          className="relative hidden sm:block sm:w-56 md:w-72"
        >
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search workspace..."
            aria-label="Search workspace"
            className="h-9 w-full rounded-xl border border-slate-800/90 bg-[#080d1a]/85 pr-11 pl-9 text-xs text-slate-100 placeholder:text-slate-500 transition-all focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
          />
          <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded-md border border-slate-800 bg-[#0f172a] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 md:inline-block">
            /
          </kbd>
        </form>

        {/* Compact mobile search button */}
        <button
          type="button"
          onClick={() => {
            setMobileSearchOpen((prev) => !prev);
            setTimeout(() => mobileSearchInputRef.current?.focus(), 0);
          }}
          aria-label="Toggle workspace search"
          aria-expanded={mobileSearchOpen}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800/80 bg-[#0f172a] text-slate-300 transition-colors hover:border-blue-500/40 hover:text-white sm:hidden"
        >
          <Search className="h-4 w-4" />
        </button>

        {/* Notification Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) =>
                prev === 'notifications' ? null : 'notifications'
              )
            }
            aria-label="Notifications"
            aria-expanded={openMenu === 'notifications'}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800/80 bg-[#0f172a] text-slate-300 transition-colors hover:border-blue-500/40 hover:text-white"
          >
            <Bell className="h-4 w-4" />
          </button>

          {openMenu === 'notifications' && (
            <div className="ff-glass-card absolute right-0 mt-2.5 w-80 rounded-xl p-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
                <p className="text-xs font-semibold text-slate-100">
                  Recent Workspace Events
                </p>
                <span className="rounded-full border border-slate-700/80 bg-slate-800/70 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
                  {recentEvents.length}
                </span>
              </div>
              {recentEvents.length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-slate-400">
                  No recent events recorded yet. Activity from Projects, Semgrep scans, ML checks, and AI Copilot will appear here.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {recentEvents.slice(0, 4).map((ev) => (
                    <li
                      key={ev.id}
                      className="rounded-lg border border-slate-800/80 bg-[#080d1a]/75 px-2.5 py-2 text-xs"
                    >
                      <p className="truncate font-medium text-slate-100">
                        {ev.action} · {ev.projectName}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {ev.detail}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-slate-500">
                        {formatProjectDateTime(ev.timestamp)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {onSelectPage && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onSelectPage('analytics');
                  }}
                  className="mt-3 w-full rounded-lg border border-slate-800 bg-slate-900/70 py-1.5 text-[11px] font-medium text-cyan-200 transition-colors hover:border-blue-400/40"
                >
                  Open Analytics Timeline
                </button>
              )}
            </div>
          )}
        </div>

        {/* User Profile */}
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'profile' ? null : 'profile'))
            }
            aria-label="User profile"
            aria-expanded={openMenu === 'profile'}
            className="flex items-center gap-2.5 rounded-xl border border-slate-800/80 bg-[#0f172a] py-1.5 pr-3 pl-1.5 transition-colors hover:border-blue-500/40"
          >
            <div className="flex h-6 w-6 items-center justify-center rounded-lg border border-blue-400/35 bg-gradient-to-br from-blue-500/25 to-violet-500/25 text-cyan-200">
              <User className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="hidden text-left sm:block">
              <p className="text-xs font-medium leading-none text-slate-100">
                Developer
              </p>
              <p className="mt-0.5 text-[10px] leading-none text-slate-400">
                Local Workspace
              </p>
            </div>
          </button>

          {openMenu === 'profile' && (
            <div className="ff-glass-card absolute right-0 mt-2.5 w-64 rounded-xl p-4 shadow-2xl">
              <p className="text-xs font-semibold text-slate-100">
                Local Developer Session
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                Single-developer workspace mode. Account login and multi-user permissions are not enabled in this release.
              </p>
            </div>
          )}
        </div>
      </div>
      </header>

      {mobileSearchOpen && (
        <form
          onSubmit={handleSearchSubmit}
          className="flex items-center gap-2 border-t border-slate-800/75 px-4 py-2.5 sm:hidden"
        >
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              ref={mobileSearchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects by name..."
              aria-label="Search projects"
              className="h-9 w-full rounded-xl border border-slate-800/90 bg-[#080d1a] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="ff-gradient-btn h-9 rounded-xl px-3.5 text-xs font-medium text-white"
          >
            Go
          </button>
        </form>
      )}
    </div>
  );
}
