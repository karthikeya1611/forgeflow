import { useEffect, useState } from 'react';
import DashboardLayout from './layouts/DashboardLayout';
import { NAV_ITEMS } from './data/navigation';
import { fetchAnalyticsOverview, fetchHealth } from './services/api';
import OverviewPage from './pages/OverviewPage';
import ProjectsPage from './pages/ProjectsPage';
import ProjectDetailsPage from './pages/ProjectDetailsPage';
import CodeIntelligencePage from './pages/CodeIntelligencePage';
import AiCopilotPage from './pages/AiCopilotPage';
import AnalyticsPage from './pages/AnalyticsPage';
import SettingsPage from './pages/SettingsPage';

function parseHashRoute() {
  const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
  if (!rawHash) {
    return { page: 'overview', projectId: null };
  }

  if (rawHash.startsWith('projects/')) {
    const idSegment = rawHash.slice('projects/'.length);
    if (idSegment) {
      return { page: 'projects', projectId: idSegment };
    }
    return { page: 'projects', projectId: null };
  }

  const matched = NAV_ITEMS.find((item) => item.id === rawHash);
  return {
    page: matched ? matched.id : 'overview',
    projectId: null,
  };
}

export default function App() {
  const initialRoute = parseHashRoute();
  const [activePage, setActivePage] = useState(initialRoute.page);
  const [selectedProjectId, setSelectedProjectId] = useState(
    initialRoute.projectId
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [apiStatus, setApiStatus] = useState('checking');
  const [recentEvents, setRecentEvents] = useState([]);
  const [projectsSearchSeed, setProjectsSearchSeed] = useState({
    query: '',
    seq: 0,
  });
  const [intelligenceContext, setIntelligenceContext] = useState({
    projectId: null,
    runId: null,
  });

  useEffect(() => {
    const controller = new AbortController();

    async function checkBackendHealth() {
      try {
        const [data, analyticsRes] = await Promise.all([
          fetchHealth(controller.signal),
          fetchAnalyticsOverview({ range: 'all' }, controller.signal).catch(
            () => null
          ),
        ]);
        setApiStatus(data?.status === 'ok' ? 'connected' : 'offline');
        if (Array.isArray(analyticsRes?.data?.recentTimeline)) {
          setRecentEvents(analyticsRes.data.recentTimeline.slice(0, 5));
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setApiStatus('offline');
        }
      }
    }

    checkBackendHealth();
    return () => controller.abort();
  }, [activePage]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = parseHashRoute();
      setActivePage(next.page);
      setSelectedProjectId(next.projectId);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const navigateTo = (pageId, projectId = null) => {
    setActivePage(pageId);
    setSelectedProjectId(projectId);
    const targetHash =
      pageId === 'projects' && projectId !== null
        ? `#projects/${projectId}`
        : `#${pageId}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  };

  const handleSelectPage = (pageId) => {
    if (pageId === 'code-intelligence') {
      setIntelligenceContext({ projectId: null, runId: null });
    }
    navigateTo(pageId, null);
    setNotice(null);
  };

  const handleViewProject = (projectId) => {
    navigateTo('projects', projectId);
    setNotice(null);
  };

  const handleOpenCodeIntelligence = (projectId = null, runId = null) => {
    setIntelligenceContext({ projectId, runId });
    navigateTo('code-intelligence', null);
    setNotice(null);
  };

  const handleTriggerAction = (actionId) => {
    if (actionId === 'analyze-code') {
      handleOpenCodeIntelligence(null, null);
      return;
    }
    if (actionId === 'open-copilot') {
      handleSelectPage('ai-copilot');
      return;
    }
  };

  const handleSearchPlaceholder = (query) => {
    const trimmed = String(query || '').trim();
    setProjectsSearchSeed((prev) => ({
      query: trimmed,
      seq: (prev?.seq || 0) + 1,
    }));
    navigateTo('projects', null);
    setNotice(
      trimmed
        ? {
            variant: 'info',
            title: 'Filtered Projects',
            message: `Showing projects matching "${trimmed}".`,
          }
        : null
    );
  };

  const navPageMeta =
    NAV_ITEMS.find((item) => item.id === activePage) || NAV_ITEMS[0];

  const currentPage =
    activePage === 'projects' && selectedProjectId !== null
      ? {
          id: 'project-details',
          label: 'Project Details',
          description: 'Repository overview and workspace integration status',
        }
      : navPageMeta;

  const renderPage = () => {
    if (activePage === 'projects' && selectedProjectId !== null) {
      return (
        <ProjectDetailsPage
          projectId={selectedProjectId}
          onBack={() => navigateTo('projects', null)}
          onDeletedRedirect={() => navigateTo('projects', null)}
          onOpenCodeIntelligence={handleOpenCodeIntelligence}
          onOpenCopilot={() => handleSelectPage('ai-copilot')}
          onOpenAnalytics={() => handleSelectPage('analytics')}
          onNotify={setNotice}
        />
      );
    }

    switch (activePage) {
      case 'overview':
        return (
          <OverviewPage
            onTriggerAction={handleTriggerAction}
            onNavigateProjects={() => handleSelectPage('projects')}
            onOpenCodeIntelligence={handleOpenCodeIntelligence}
            onOpenAnalytics={() => handleSelectPage('analytics')}
            onViewProject={handleViewProject}
            onNotify={setNotice}
          />
        );
      case 'projects':
        return (
          <ProjectsPage
            searchSeed={projectsSearchSeed}
            onViewProject={handleViewProject}
            onNotify={setNotice}
          />
        );
      case 'code-intelligence':
        return (
          <CodeIntelligencePage
            preselectedProjectId={intelligenceContext.projectId}
            preselectedRunId={intelligenceContext.runId}
            onNavigateProjects={() => handleSelectPage('projects')}
            onNotify={setNotice}
          />
        );
      case 'ai-copilot':
        return (
          <AiCopilotPage
            onNavigateProjects={() => handleSelectPage('projects')}
            onNotify={setNotice}
          />
        );
      case 'analytics':
        return (
          <AnalyticsPage
            onViewProject={handleViewProject}
            onOpenCodeIntelligence={handleOpenCodeIntelligence}
            onNavigateProjects={() => handleSelectPage('projects')}
          />
        );
      case 'settings':
        return <SettingsPage />;
      default:
        return (
          <OverviewPage
            onTriggerAction={handleTriggerAction}
            onNavigateProjects={() => handleSelectPage('projects')}
            onOpenCodeIntelligence={handleOpenCodeIntelligence}
            onOpenAnalytics={() => handleSelectPage('analytics')}
            onViewProject={handleViewProject}
            onNotify={setNotice}
          />
        );
    }
  };

  return (
    <DashboardLayout
      activePage={activePage}
      currentPage={currentPage}
      onSelectPage={handleSelectPage}
      sidebarCollapsed={sidebarCollapsed}
      onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
      mobileMenuOpen={mobileMenuOpen}
      onOpenMobileMenu={() => setMobileMenuOpen(true)}
      onCloseMobileMenu={() => setMobileMenuOpen(false)}
      apiStatus={apiStatus}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
      onSearchPlaceholder={handleSearchPlaceholder}
      recentEvents={recentEvents}
    >
      {renderPage()}
    </DashboardLayout>
  );
}
