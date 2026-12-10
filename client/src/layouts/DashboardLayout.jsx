import Sidebar from '../components/Sidebar';
import TopNav from '../components/TopNav';
import PlaceholderNotice from '../components/PlaceholderNotice';

export default function DashboardLayout({
  activePage,
  currentPage,
  onSelectPage,
  sidebarCollapsed,
  onToggleSidebar,
  mobileMenuOpen,
  onOpenMobileMenu,
  onCloseMobileMenu,
  apiStatus,
  notice,
  onDismissNotice,
  onSearchPlaceholder,
  recentEvents,
  children,
}) {
  return (
    <div className="ff-app-backdrop flex min-h-screen w-full text-slate-100">
      <Sidebar
        activePage={activePage}
        onSelectPage={onSelectPage}
        collapsed={sidebarCollapsed}
        onToggleCollapse={onToggleSidebar}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={onCloseMobileMenu}
        apiStatus={apiStatus}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopNav
          currentPage={currentPage}
          onOpenMobileMenu={onOpenMobileMenu}
          onSearchPlaceholder={onSearchPlaceholder}
          recentEvents={recentEvents}
          onSelectPage={onSelectPage}
        />

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          {notice && (
            <div className="mb-6">
              <PlaceholderNotice notice={notice} onDismiss={onDismissNotice} />
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
