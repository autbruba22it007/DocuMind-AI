import { useState, useEffect } from 'react'
import { Sparkles, Building2, Loader2 } from 'lucide-react'
import { AuthProvider, useAuth, OrganizationProvider, useOrganization } from './contexts'
import { AuthView } from './components/auth/AuthView'
import { NoOrganizationView } from './components/auth/NoOrganizationView'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { GlobalSearchModal } from './components/layout/GlobalSearchModal'
import { OverviewPage } from './components/overview/OverviewPage'
import { DocumentsPage } from './components/documents/DocumentsPage'
import { AiAssistantPage } from './components/ai-assistant/AiAssistantPage'
import { CollectionsPage } from './components/collections/CollectionsPage'
import { ExtractionStudioPage } from './components/extraction/ExtractionStudioPage'
import { ComparisonsPage } from './components/comparisons/ComparisonsPage'
import { AnalyticsPage } from './components/analytics/AnalyticsPage'
import { FeaturePlaceholder } from './components/placeholder/FeaturePlaceholder'
import { DocumentDetailModal } from './components/overview/DocumentDetailModal'
import { metricsService, type CatalogStorageSummary } from './services/metricsService'
import type { NavigationTab, DocumentItem } from './types'

function AppShell() {
  const { user, session, isLoading: isAuthLoading, isConfigured } = useAuth()
  const { currentOrganization, organizations, isLoading: isOrgLoading } = useOrganization()

  const [currentTab, setCurrentTab] = useState<NavigationTab>('overview')
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [searchedDoc, setSearchedDoc] = useState<DocumentItem | null>(null)
  const [pendingAssistantPrompt, setPendingAssistantPrompt] = useState<string | null>(null)
  const [overviewRefreshKey, setOverviewRefreshKey] = useState(0)
  const [pendingReviewCount, setPendingReviewCount] = useState<number | null>(null)
  const [pendingReviewLoading, setPendingReviewLoading] = useState(false)
  const [pendingReviewError, setPendingReviewError] = useState<string | null>(null)
  const [storageSummary, setStorageSummary] = useState<CatalogStorageSummary | null>(null)
  const [storageLoading, setStorageLoading] = useState(false)
  const [storageError, setStorageError] = useState<string | null>(null)

  const activeOrgId = currentOrganization?.id

  useEffect(() => {
    let cancelled = false

    const timer = setTimeout(() => {
      if (cancelled) return

      // Reset stale counts immediately on org switch or unauthenticated state
      setPendingReviewCount(null)
      setPendingReviewError(null)
      setStorageSummary(null)
      setStorageError(null)

      if (!isConfigured || !activeOrgId || !session) {
        setPendingReviewLoading(false)
        setStorageLoading(false)
        return
      }

      setPendingReviewLoading(true)
      setStorageLoading(true)

      Promise.all([
        metricsService.getPendingReviewCount(activeOrgId),
        metricsService.getCatalogStorageSummary(activeOrgId),
      ]).then(([reviewRes, storageRes]) => {
        if (cancelled) return

        if (reviewRes.status === 'error') {
          setPendingReviewCount(null)
          setPendingReviewError(reviewRes.error || 'Failed to load pending review count.')
        } else {
          setPendingReviewCount(reviewRes.data ?? 0)
          setPendingReviewError(null)
        }
        setPendingReviewLoading(false)

        if (storageRes.status === 'error') {
          setStorageSummary(null)
          setStorageError(storageRes.error || 'Failed to load storage estimate.')
        } else {
          setStorageSummary(storageRes.data)
          setStorageError(null)
        }
        setStorageLoading(false)
      })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [isConfigured, activeOrgId, session, overviewRefreshKey])

  // Listen for global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setIsSearchOpen((prev) => !prev)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const handleSelectDocumentFromSearch = (doc: DocumentItem) => {
    setSearchedDoc(doc)
  }

  // 1. Session restoration & initial loading state
  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-4 selection:bg-indigo-500 selection:text-white">
        <div className="w-12 h-12 rounded-2xl bg-indigo-600/20 border border-indigo-400/30 flex items-center justify-center text-indigo-400 mb-4 animate-pulse">
          <Sparkles className="w-6 h-6" />
        </div>
        <div className="text-sm font-semibold text-white tracking-wide">
          DocuMind AI
        </div>
        <div className="text-xs text-slate-400 mt-2 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
          <span>Restoring authenticated session...</span>
        </div>
      </div>
    )
  }

  // 2. Unauthenticated state (or unverified account without active session)
  // When Supabase is configured, an active session JWT is strictly required.
  // Unverified users have no session and must remain in the authentication flow.
  const isAuthenticated = isConfigured ? Boolean(user && session) : Boolean(user)
  if (!isAuthenticated) {
    return <AuthView />
  }

  // 3. User authenticated, but workspace memberships are resolving
  if (isOrgLoading && organizations.length === 0) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 selection:bg-indigo-500 selection:text-white">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-4 animate-pulse shadow-xs">
          <Building2 className="w-6 h-6" />
        </div>
        <div className="text-sm font-semibold text-slate-900">
          Connecting to Workspace...
        </div>
        <div className="text-xs text-slate-500 mt-2 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
          <span>Validating organization membership & security policies</span>
        </div>
      </div>
    )
  }

  // 4. Authenticated, but user belongs to zero organizations (new account onboarding)
  if (!currentOrganization && organizations.length === 0) {
    return <NoOrganizationView />
  }

  // 5. Authenticated with active organization: render dashboard
  return (
    <div className="min-h-screen bg-slate-50 flex flex-row text-slate-800 font-sans selection:bg-indigo-500 selection:text-white">
      {/* Collapsible Left Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        pendingReviewCount={pendingReviewCount}
        pendingReviewLoading={pendingReviewLoading}
        pendingReviewError={pendingReviewError}
        storageSummary={storageSummary}
        storageLoading={storageLoading}
        storageError={storageError}
        isConfigured={isConfigured}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-hidden">
        {/* Top Header */}
        <Header
          currentTab={currentTab}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          onOpenSearch={() => setIsSearchOpen(true)}
          onSelectTab={setCurrentTab}
        />

        {/* Dynamic Page Content */}
        <main className="flex-1">
          {currentTab === 'overview' ? (
            <OverviewPage
              onNavigateTab={setCurrentTab}
              onAskAiPrompt={(prompt) => {
                setPendingAssistantPrompt(prompt)
                setCurrentTab('ai-assistant')
              }}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
            />
          ) : currentTab === 'documents' ? (
            <DocumentsPage
              key={currentOrganization?.id ?? 'no-org'}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
              onNavigateTab={setCurrentTab}
            />
          ) : currentTab === 'ai-assistant' ? (
            <AiAssistantPage
              key={`${user?.id ?? 'anon'}:${currentOrganization?.id ?? 'no-org'}`}
              orgId={currentOrganization?.id}
              initialPrompt={pendingAssistantPrompt}
              onConsumeInitialPrompt={() => setPendingAssistantPrompt(null)}
              onNavigateTab={setCurrentTab}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
            />
          ) : currentTab === 'collections' ? (
            <CollectionsPage
              key={currentOrganization?.id ?? 'no-org'}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
              onNavigateTab={setCurrentTab}
            />
          ) : currentTab === 'extraction-studio' ? (
            <ExtractionStudioPage
              key={currentOrganization?.id ?? 'no-org'}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
            />
          ) : currentTab === 'comparisons' ? (
            <ComparisonsPage
              key={currentOrganization?.id ?? 'no-org'}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onWorkspaceDataChanged={() => setOverviewRefreshKey((k) => k + 1)}
              onNavigateTab={setCurrentTab}
            />
          ) : currentTab === 'analytics' ? (
            <AnalyticsPage
              key={currentOrganization?.id ?? 'no-org'}
              orgId={currentOrganization?.id}
              refreshTrigger={overviewRefreshKey}
              onNavigateTab={setCurrentTab}
            />
          ) : (
            <FeaturePlaceholder
              tab={currentTab}
              onBackToOverview={() => setCurrentTab('overview')}
            />
          )}
        </main>
      </div>

      {/* Global Command & Search Modal */}
      <GlobalSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectTab={setCurrentTab}
        onSelectDocument={handleSelectDocumentFromSearch}
      />

      {/* Document Detail Inspection Modal (from Search) */}
      <DocumentDetailModal
        document={searchedDoc}
        isOpen={Boolean(searchedDoc)}
        onClose={() => setSearchedDoc(null)}
        onOpenExtractionStudio={() => setCurrentTab('extraction-studio')}
        onDeleted={() => {
          setSearchedDoc(null)
          setOverviewRefreshKey((k) => k + 1)
        }}
        onExtracted={() => setOverviewRefreshKey((k) => k + 1)}
      />
    </div>
  )
}

export function App() {
  return (
    <AuthProvider>
      <OrganizationProvider>
        <AppShell />
      </OrganizationProvider>
    </AuthProvider>
  )
}

export default App
