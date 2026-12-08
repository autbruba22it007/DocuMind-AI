import React, { useState, useEffect } from 'react'
import {
  Upload,
  SlidersHorizontal,
  CheckCircle2,
} from 'lucide-react'
import { DatabaseStatusBanner } from './DatabaseStatusBanner'
import { KpiCards } from './KpiCards'
import { ProcessingChart } from './ProcessingChart'
import { AiAssistantEntry } from './AiAssistantEntry'
import { RecentDocumentsTable } from './RecentDocumentsTable'
import { RecentActivityFeed } from './RecentActivityFeed'
import { UploadModal } from './UploadModal'
import { DocumentDetailModal } from './DocumentDetailModal'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { EmptyState } from '../ui/EmptyState'
import { SAMPLE_ACTIVITIES } from '../../data/sampleData'
import {
  documentService,
  metricsService,
  activityService,
} from '../../services'
import { useOrganization } from '../../contexts'
import type { DocumentItem, NavigationTab, MetricCardData, ActivityItem } from '../../types'

interface OverviewPageProps {
  onNavigateTab: (tab: NavigationTab) => void
  onAskAiPrompt?: (prompt: string) => void
  orgId?: string
  refreshTrigger?: number
  onWorkspaceDataChanged?: () => void
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  onNavigateTab,
  onAskAiPrompt,
  orgId: propOrgId,
  refreshTrigger = 0,
  onWorkspaceDataChanged,
}) => {
  const { currentOrganization } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id

  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [metrics, setMetrics] = useState<MetricCardData[]>([])
  const [activities, setActivities] = useState<ActivityItem[]>(SAMPLE_ACTIVITIES)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [isLoadingData, setIsLoadingData] = useState(false)
  const [metricsError, setMetricsError] = useState<string | null>(null)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)
  const [chartRefreshKey, setChartRefreshKey] = useState(0)

  const [isUploadOpen, setIsUploadOpen] = useState(false)
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null)
  const [isDetailOpen, setIsDetailOpen] = useState(false)

  // Demo state switches for review & quality check
  const [viewState, setViewState] = useState<'normal' | 'loading' | 'empty'>('normal')

  // Load data through typed service layer
  useEffect(() => {
    let isMounted = true

    async function loadData() {
      setIsLoadingData(true)
      setMetricsError(null)
      try {
        const [docsRes, metricsRes, activityRes] = await Promise.all([
          documentService.getRecentDocuments(activeOrgId),
          metricsService.getDashboardMetrics(activeOrgId),
          activityService.getRecentActivity(activeOrgId),
        ])

        if (isMounted) {
          setDocuments(docsRes.data)
          if (metricsRes.status === 'error') {
            setMetrics([])
            setMetricsError(metricsRes.error || 'Failed to load workspace metrics.')
          } else {
            setMetrics(metricsRes.data)
            setMetricsError(null)
          }
          setActivities(activityRes.data)
          setIsFromDatabase(docsRes.isFromDatabase || metricsRes.isFromDatabase)
        }
      } catch (err) {
        console.error('Failed to load initial overview data:', err)
        if (isMounted) {
          setMetricsError(err instanceof Error ? err.message : 'Failed to load workspace metrics.')
        }
      } finally {
        if (isMounted) {
          setIsLoadingData(false)
        }
      }
    }

    loadData()

    return () => {
      isMounted = false
    }
  }, [activeOrgId, refreshTrigger])

  const handleRefreshData = async () => {
    if (!activeOrgId) return
    setChartRefreshKey((k) => k + 1)
    onWorkspaceDataChanged?.()
    try {
      const [docsRes, metricsRes, activityRes] = await Promise.all([
        documentService.getRecentDocuments(activeOrgId),
        metricsService.getDashboardMetrics(activeOrgId),
        activityService.getRecentActivity(activeOrgId),
      ])
      setDocuments(docsRes.data)
      if (metricsRes.status === 'error') {
        setMetrics([])
        setMetricsError(metricsRes.error || 'Failed to load workspace metrics.')
      } else {
        setMetrics(metricsRes.data)
        setMetricsError(null)
      }
      setActivities(activityRes.data)
      setIsFromDatabase(docsRes.isFromDatabase || metricsRes.isFromDatabase)
    } catch (err) {
      console.error('[OverviewPage] Failed to refresh data after upload:', err)
    }
  }

  const handleAddDocument = (newDoc: DocumentItem) => {
    setDocuments((prev) => [newDoc, ...prev.filter((d) => d.id !== newDoc.id)])
    setIsFromDatabase(true)
    setChartRefreshKey((k) => k + 1)
    onWorkspaceDataChanged?.()
  }

  const handleDocumentDeleted = async (deletedDoc: DocumentItem) => {
    setStatusBanner(`"${deletedDoc.name}" was permanently deleted from Storage and workspace catalog.`)
    await handleRefreshData()
  }

  const handleViewDocument = (doc: DocumentItem) => {
    setSelectedDoc(doc)
    setIsDetailOpen(true)
  }

  const effectiveLoading = viewState === 'loading' || isLoadingData

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {statusBanner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-800 animate-fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span className="font-medium truncate">{statusBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 font-semibold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Top Welcome & Actions Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
              Enterprise Overview
            </h1>
            <Badge variant="purple" size="md">
              DocuMind AI
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Real-time telemetry, neural document extraction pipelines, and compliance verification.
          </p>
        </div>

        {/* Primary Action & State Selector */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Engineering state tester toggle */}
          <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5 text-xs shadow-2xs">
            <span className="text-[11px] font-medium text-slate-400 px-2 flex items-center gap-1">
              <SlidersHorizontal className="w-3 h-3" />
              State:
            </span>
            <button
              onClick={() => setViewState('normal')}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                viewState === 'normal'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Normal
            </button>
            <button
              onClick={() => setViewState('loading')}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                viewState === 'loading'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Loading
            </button>
            <button
              onClick={() => setViewState('empty')}
              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                viewState === 'empty'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Empty
            </button>
          </div>

          {/* Primary Upload Action */}
          <Button
            variant="primary"
            size="md"
            leftIcon={Upload}
            onClick={() => setIsUploadOpen(true)}
            className="shadow-sm"
          >
            Upload Documents
          </Button>
        </div>
      </div>

      {/* Supabase Integration & Diagnostics Banner */}
      <DatabaseStatusBanner />

      {viewState === 'empty' ? (
        <div className="bg-white p-8 rounded-2xl border border-slate-200">
          <EmptyState
            title="No Documents Ingested Yet"
            description="Your enterprise catalog is currently empty. Upload your first batch of contracts, invoices, or compliance reports to trigger automated AI extractions."
            actionLabel="Upload Documents Now"
            onAction={() => setIsUploadOpen(true)}
            secondaryActionLabel="Return to Live Demo"
            onSecondaryAction={() => setViewState('normal')}
          />
        </div>
      ) : (
        <>
          {/* KPI Metrics Cards */}
          <section aria-label="Key Performance Indicators">
            <KpiCards
              metrics={metrics}
              isLoading={effectiveLoading}
              isFromDatabase={isFromDatabase}
              error={metricsError}
            />
          </section>

          {/* Prominent AI Assistant Entry Point */}
          <section aria-label="DocuMind AI Assistant Bar">
            <AiAssistantEntry
              onOpenAssistantTab={() => onNavigateTab('ai-assistant')}
              onPromptSubmit={onAskAiPrompt}
            />
          </section>

          {/* Dual Column: Processing Activity Chart + Recent Activity Feed */}
          <section
            aria-label="Activity & Performance"
            className="grid grid-cols-1 lg:grid-cols-3 gap-6"
          >
            <div className="lg:col-span-2">
              <ProcessingChart
                orgId={activeOrgId}
                refreshTrigger={refreshTrigger + chartRefreshKey}
              />
            </div>
            <div className="lg:col-span-1">
              <RecentActivityFeed
                activities={activities}
                onViewAllClick={() => onNavigateTab('review-queue')}
              />
            </div>
          </section>

          {/* Recent Documents Table Section */}
          <section aria-label="Recent Documents Catalog">
            <RecentDocumentsTable
              documents={documents}
              onViewDocument={handleViewDocument}
              onUploadClick={() => setIsUploadOpen(true)}
              onDocumentDeleted={handleDocumentDeleted}
              onViewAllClick={() => onNavigateTab('documents')}
              isLoading={effectiveLoading}
              isFromDatabase={isFromDatabase}
            />
          </section>
        </>
      )}

      {/* Upload Modal Dialog */}
      <UploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onAddDocument={handleAddDocument}
        onUploadSuccess={handleRefreshData}
      />

      {/* Document Detail Intelligence Modal */}
      <DocumentDetailModal
        document={selectedDoc}
        isOpen={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        onOpenExtractionStudio={() => onNavigateTab('extraction-studio')}
        onDeleted={handleDocumentDeleted}
        onExtracted={handleRefreshData}
      />
    </div>
  )
}
