import React from 'react'
import {
  LayoutDashboard,
  FileText,
  Sparkles,
  FolderTree,
  ScanText,
  GitCompare,
  GitBranch,
  BarChart3,
  ClipboardCheck,
  Settings,
  ChevronLeft,
  ChevronRight,
  Database,
  Layers,
  HelpCircle,
  ExternalLink,
} from 'lucide-react'
import type { NavigationTab } from '../../types'
import type { CatalogStorageSummary } from '../../services/metricsService'
import { formatBytes } from '../../services/mappers'
import { cn } from '../../utils/cn'

interface SidebarProps {
  currentTab: NavigationTab
  onSelectTab: (tab: NavigationTab) => void
  isCollapsed: boolean
  onToggleCollapse: () => void
  isMobileOpen: boolean
  onCloseMobile: () => void
  pendingReviewCount?: number | null
  pendingReviewLoading?: boolean
  pendingReviewError?: string | null
  storageSummary?: CatalogStorageSummary | null
  storageLoading?: boolean
  storageError?: string | null
  isConfigured?: boolean
}

interface NavItemConfig {
  id: NavigationTab
  label: string
  icon: React.ElementType
  comingSoon?: boolean
  group: 'core' | 'ai-ops' | 'system'
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'core' },
  { id: 'documents', label: 'Documents', icon: FileText, comingSoon: true, group: 'core' },
  { id: 'ai-assistant', label: 'AI Assistant', icon: Sparkles, comingSoon: true, group: 'core' },
  { id: 'collections', label: 'Collections', icon: FolderTree, comingSoon: true, group: 'core' },

  { id: 'extraction-studio', label: 'Extraction Studio', icon: ScanText, comingSoon: true, group: 'ai-ops' },
  { id: 'comparisons', label: 'Comparisons', icon: GitCompare, comingSoon: true, group: 'ai-ops' },
  { id: 'workflows', label: 'Workflows', icon: GitBranch, comingSoon: true, group: 'ai-ops' },
  { id: 'review-queue', label: 'Review Queue', icon: ClipboardCheck, comingSoon: true, group: 'ai-ops' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, comingSoon: true, group: 'ai-ops' },

  { id: 'settings', label: 'Settings', icon: Settings, comingSoon: true, group: 'system' },
]

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
  pendingReviewCount = null,
  pendingReviewLoading = false,
  pendingReviewError = null,
  storageSummary = null,
  storageLoading = false,
  storageError = null,
  isConfigured = false,
}) => {
  const coreItems = NAV_ITEMS.filter((item) => item.group === 'core')
  const opsItems = NAV_ITEMS.filter((item) => item.group === 'ai-ops')
  const systemItems = NAV_ITEMS.filter((item) => item.group === 'system')

  const renderNavGroup = (title: string, items: NavItemConfig[]) => (
    <div className="py-2">
      {!isCollapsed && (
        <div className="px-3 mb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          {title}
        </div>
      )}
      <ul className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon
          const isActive = currentTab === item.id
          const isReviewQueue = item.id === 'review-queue'
          const hasReviewCount =
            isReviewQueue && typeof pendingReviewCount === 'number' && pendingReviewCount > 0

          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onSelectTab(item.id)
                  onCloseMobile()
                }}
                title={isCollapsed ? item.label : undefined}
                className={cn(
                  'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all group relative',
                  isActive
                    ? 'bg-indigo-50/80 text-indigo-700 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                )}
              >
                {isActive && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-1 bg-indigo-600 rounded-r-full" />
                )}
                <Icon
                  className={cn(
                    'w-4 h-4 shrink-0 transition-colors',
                    isActive ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-600'
                  )}
                />
                {!isCollapsed && (
                  <span className="truncate flex-1 text-left">{item.label}</span>
                )}
                {!isCollapsed && isReviewQueue && pendingReviewLoading && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 bg-slate-100 text-slate-400">
                    ...
                  </span>
                )}
                {!isCollapsed && isReviewQueue && !pendingReviewLoading && pendingReviewError && (
                  <span
                    title={pendingReviewError}
                    className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 bg-rose-100 text-rose-700"
                  >
                    !
                  </span>
                )}
                {!isCollapsed &&
                  isReviewQueue &&
                  !pendingReviewLoading &&
                  !pendingReviewError &&
                  hasReviewCount && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 bg-amber-100 text-amber-800">
                      {pendingReviewCount}
                    </span>
                  )}
                {!isCollapsed &&
                  item.comingSoon &&
                  !(isReviewQueue && (pendingReviewLoading || pendingReviewError || hasReviewCount)) && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 bg-slate-100 text-slate-500">
                      Soon
                    </span>
                  )}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 select-none">
      {/* Brand Header */}
      <div className="h-16 flex items-center justify-between px-4 border-b border-slate-100">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-600 to-indigo-800 flex items-center justify-center text-white shadow-xs shrink-0 ring-2 ring-indigo-500/10">
            <Layers className="w-4 h-4 text-white" />
          </div>
          {!isCollapsed && (
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-bold text-slate-900 tracking-tight leading-none flex items-center gap-1.5">
                DocuMind <span className="text-indigo-600">AI</span>
              </span>
              <span className="text-[10px] text-slate-400 font-medium tracking-wide uppercase mt-0.5">
                Intelligence Platform
              </span>
            </div>
          )}
        </div>

        {/* Desktop Collapse Toggle */}
        <button
          onClick={onToggleCollapse}
          className="hidden lg:flex p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md transition-colors"
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Navigation Links */}
      <div className="flex-1 overflow-y-auto px-2 py-3 divide-y divide-slate-100">
        {renderNavGroup('Workspace', coreItems)}
        {renderNavGroup('Intelligence & Ops', opsItems)}
        {renderNavGroup('Administration', systemItems)}
      </div>

      {/* Storage & Environment Footer */}
      {!isCollapsed ? (
        <div className="p-3 border-t border-slate-100 bg-slate-50/50">
          <div className="bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-slate-700 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-indigo-500" />
                Document Size (Est.)
              </span>
              <span
                className={cn(
                  'font-semibold text-[11px]',
                  storageError ? 'text-rose-600' : 'text-slate-800'
                )}
                title={storageError ?? undefined}
              >
                {!isConfigured
                  ? 'Demo Mode'
                  : storageLoading
                    ? 'Loading...'
                    : storageError
                      ? 'Unavailable'
                      : storageSummary
                        ? formatBytes(storageSummary.totalBytes)
                        : '0 B'}
              </span>
            </div>
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
              <span className="font-medium">
                {!isConfigured
                  ? 'Sample metadata'
                  : storageError
                    ? 'Metadata query failed'
                    : storageSummary
                      ? `${storageSummary.documentCount} cataloged file${storageSummary.documentCount === 1 ? '' : 's'}`
                      : 'Sum of file_size_bytes'}
              </span>
              <a
                href="#docs"
                onClick={(e) => e.preventDefault()}
                className="text-indigo-600 hover:text-indigo-700 font-medium flex items-center gap-0.5"
              >
                Docs <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-2 border-t border-slate-100 flex flex-col items-center gap-2 py-3">
          <div
            className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-emerald-200"
            title="System Operational: Enterprise Plan"
          />
          <button
            onClick={() => onSelectTab('settings')}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            title="Workspace Settings"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  )

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:block h-screen sticky top-0 shrink-0 transition-all duration-200 z-30',
          isCollapsed ? 'w-16' : 'w-64'
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Backdrop */}
      {isMobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Mobile Drawer */}
      <div
        className={cn(
          'lg:hidden fixed inset-y-0 left-0 z-50 w-72 bg-white transform transition-transform duration-200 ease-in-out shadow-2xl',
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {sidebarContent}
      </div>
    </>
  )
}
