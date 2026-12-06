import React, { useState, useRef, useEffect, useMemo } from 'react'
import {
  Menu,
  Search,
  Bell,
  ChevronRight,
  ChevronDown,
  Check,
  Building2,
  User,
  Sliders,
  LogOut,
  Sparkles,
} from 'lucide-react'
import type { NavigationTab, NotificationItem } from '../../types'
import { SAMPLE_NOTIFICATIONS } from '../../data/sampleData'
import { useAuth, useOrganization } from '../../contexts'
import { Badge } from '../ui/Badge'
import { cn } from '../../utils/cn'

interface HeaderProps {
  currentTab: NavigationTab
  onOpenMobileSidebar: () => void
  onOpenSearch: () => void
  onSelectTab: (tab: NavigationTab) => void
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  onOpenMobileSidebar,
  onOpenSearch,
  onSelectTab,
}) => {
  const [notifications, setNotifications] = useState<NotificationItem[]>(SAMPLE_NOTIFICATIONS)
  const [isNotifOpen, setIsNotifOpen] = useState(false)
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)

  const { user, signOut } = useAuth()
  const { organizations, currentOrganization, currentRole, switchOrganization } = useOrganization()

  const notifRef = useRef<HTMLDivElement>(null)
  const userMenuRef = useRef<HTMLDivElement>(null)

  const unreadCount = notifications.filter((n) => !n.read).length

  // Derived user display properties
  const userDisplayName =
    user?.user_metadata?.name ||
    user?.email?.split('@')[0].replace(/[._]/g, ' ') ||
    'Authenticated User'

  const userEmail = user?.email || 'authenticated@documind.ai'

  const userInitials = useMemo(() => {
    if (user?.user_metadata?.name) {
      const parts = user.user_metadata.name.trim().split(/\s+/)
      if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
      }
      return parts[0].slice(0, 2).toUpperCase()
    }
    if (user?.email) {
      return user.email.slice(0, 2).toUpperCase()
    }
    return 'DM'
  }, [user])

  const roleDisplay = useMemo(() => {
    switch (currentRole) {
      case 'owner':
        return 'Workspace Owner'
      case 'admin':
        return 'Workspace Admin'
      case 'analyst':
        return 'Analyst'
      case 'viewer':
        return 'Viewer'
      default:
        return 'Member'
    }
  }, [currentRole])

  // Close menus when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setIsNotifOpen(false)
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const markAllAsRead = () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })))
  }

  const formatTabTitle = (tab: NavigationTab) => {
    switch (tab) {
      case 'overview':
        return 'Overview'
      case 'documents':
        return 'Documents'
      case 'ai-assistant':
        return 'AI Assistant'
      case 'collections':
        return 'Collections'
      case 'extraction-studio':
        return 'Extraction Studio'
      case 'comparisons':
        return 'Comparisons'
      case 'workflows':
        return 'Workflows'
      case 'analytics':
        return 'Analytics'
      case 'review-queue':
        return 'Review Queue'
      case 'settings':
        return 'Settings'
      default:
        return 'Workspace'
    }
  }

  return (
    <header className="h-16 bg-white border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-20">
      {/* Left side: Hamburger + Breadcrumbs */}
      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
        <button
          onClick={onOpenMobileSidebar}
          className="lg:hidden p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Semantic Breadcrumbs */}
        <nav aria-label="Breadcrumb" className="flex items-center text-xs sm:text-sm font-medium text-slate-500 truncate">
          <span className="text-slate-400 hover:text-slate-600 transition-colors cursor-pointer hidden sm:inline">
            DocuMind AI
          </span>
          <ChevronRight className="w-3.5 h-3.5 mx-1.5 text-slate-300 hidden sm:inline" />
          <span className="text-slate-500 hover:text-slate-700 transition-colors cursor-pointer">
            Enterprise Hub
          </span>
          <ChevronRight className="w-3.5 h-3.5 mx-1.5 text-slate-300" />
          <span className="text-slate-900 font-semibold truncate">
            {formatTabTitle(currentTab)}
          </span>
        </nav>
      </div>

      {/* Right side: Search, AI Quick Trigger, Notifications, User Menu */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Global Search Trigger */}
        <button
          onClick={onOpenSearch}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-100 hover:border-slate-300 text-slate-500 hover:text-slate-800 transition-all text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 w-36 sm:w-56 md:w-64"
        >
          <Search className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          <span className="truncate text-left flex-1">Search documents, schemas...</span>
          <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-400 bg-white border border-slate-200 rounded shadow-2xs">
            ⌘K
          </kbd>
        </button>

        {/* AI Assistant Quick Pill */}
        <button
          onClick={() => onSelectTab('ai-assistant')}
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200/60 hover:bg-indigo-100/70 text-indigo-700 text-xs font-medium transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
          <span>Ask AI</span>
        </button>

        {/* Notifications Popover */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => setIsNotifOpen(!isNotifOpen)}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label={`View notifications (${unreadCount} unread)`}
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
            )}
          </button>

          {isNotifOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-xl border border-slate-200 shadow-xl py-2 z-50 animate-fade-in">
              <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900">Notifications</span>
                  {unreadCount > 0 && (
                    <Badge variant="purple" size="sm">
                      {unreadCount} new
                    </Badge>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    onClick={markAllAsRead}
                    className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" /> Mark all read
                  </button>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-50">
                {notifications.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      'p-3 hover:bg-slate-50/80 transition-colors text-xs flex gap-3',
                      !item.read && 'bg-indigo-50/20'
                    )}
                  >
                    <div
                      className={cn(
                        'w-2 h-2 rounded-full mt-1.5 shrink-0',
                        item.type === 'success' && 'bg-emerald-500',
                        item.type === 'warning' && 'bg-amber-500',
                        item.type === 'info' && 'bg-sky-500',
                        item.type === 'error' && 'bg-rose-500'
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="font-semibold text-slate-800 truncate">
                          {item.title}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {item.timestamp}
                        </span>
                      </div>
                      <p className="text-slate-600 mt-0.5 line-clamp-2 leading-relaxed">
                        {item.message}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-2 border-t border-slate-100 bg-slate-50/50 text-center">
                <button
                  onClick={() => {
                    setIsNotifOpen(false)
                    onSelectTab('review-queue')
                  }}
                  className="text-xs text-slate-600 hover:text-indigo-600 font-medium transition-colors"
                >
                  View full activity & audit log →
                </button>
              </div>
            </div>
          )}
        </div>

        {/* User Profile Menu */}
        <div className="relative" ref={userMenuRef}>
          <button
            onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            className="flex items-center gap-2 p-1 pl-1.5 pr-2 rounded-lg hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="User account and workspace options"
          >
            <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-slate-700 to-indigo-900 text-white font-semibold text-xs flex items-center justify-center ring-1 ring-slate-200">
              {userInitials}
            </div>
            <div className="hidden sm:flex flex-col text-left max-w-[120px]">
              <span className="text-xs font-semibold text-slate-800 leading-tight truncate">
                {userDisplayName}
              </span>
              <span className="text-[10px] text-slate-400 leading-tight truncate">
                {currentOrganization?.name || 'Personal Workspace'}
              </span>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {isUserMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 z-50 animate-fade-in text-xs">
              <div className="px-3 py-2 border-b border-slate-100">
                <div className="font-semibold text-slate-900 truncate">{userDisplayName}</div>
                <div className="text-[11px] text-slate-500 truncate">{userEmail}</div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <Badge variant="purple" size="sm">
                    {roleDisplay}
                  </Badge>
                  {currentOrganization && (
                    <span className="text-[10px] text-slate-400 truncate">
                      • {currentOrganization.slug}
                    </span>
                  )}
                </div>
              </div>

              {/* Workspace Switcher if member of multiple orgs */}
              {organizations.length > 1 && (
                <div className="py-1 border-b border-slate-100">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                    <span>Workspaces</span>
                    <span className="text-[9px] font-semibold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                      {organizations.length}
                    </span>
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-0.5 px-1">
                    {organizations.map((item) => {
                      const isSelected = item.organization.id === currentOrganization?.id
                      return (
                        <button
                          key={item.organization.id}
                          type="button"
                          onClick={() => {
                            switchOrganization(item.organization.id)
                            setIsUserMenuOpen(false)
                          }}
                          className={cn(
                            'w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors',
                            isSelected
                              ? 'bg-indigo-50 text-indigo-700 font-semibold'
                              : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                          )}
                        >
                          <div className="truncate pr-2">
                            <div className="truncate font-medium">{item.organization.name}</div>
                            <div className="text-[10px] text-slate-400 capitalize">{item.role}</div>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="py-1">
                <button
                  onClick={() => {
                    setIsUserMenuOpen(false)
                    onSelectTab('settings')
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors text-left"
                >
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  <span>Workspace Settings</span>
                </button>
                <button
                  onClick={() => {
                    setIsUserMenuOpen(false)
                    onSelectTab('settings')
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors text-left"
                >
                  <Sliders className="w-3.5 h-3.5 text-slate-400" />
                  <span>Model Preferences & API Keys</span>
                </button>
                <a
                  href="#status"
                  onClick={(e) => e.preventDefault()}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors text-left"
                >
                  <span className="flex items-center gap-2">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    <span>System Status</span>
                  </span>
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
                </a>
              </div>

              <div className="pt-1 border-t border-slate-100">
                <button
                  onClick={async () => {
                    setIsUserMenuOpen(false)
                    await signOut()
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-rose-600 hover:bg-rose-50 transition-colors text-left font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
