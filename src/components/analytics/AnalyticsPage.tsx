import React, { useState, useEffect, useRef } from 'react'
import {
  BarChart3,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  FileText,
  CheckCircle2,
  Clock,
  Eye,
  XCircle,
  TrendingUp,
  HardDrive,
  Sparkles,
  Calendar,
  Layers,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { useAuth, useOrganization } from '../../contexts'
import {
  metricsService,
  type AnalyticsSummary,
  type AnalyticsTimeRange,
  type AnalyticsDateRange,
} from '../../services/metricsService'
import type { DocumentFileType, ExtractionMethod } from '../../types/database'
import type { NavigationTab } from '../../types'
import { cn } from '../../utils/cn'

interface AnalyticsPageProps {
  orgId?: string
  refreshTrigger?: number
  onNavigateTab: (tab: NavigationTab) => void
}

const RANGE_OPTIONS: { id: AnalyticsTimeRange; label: string }[] = [
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '90d', label: '90 Days' },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom' },
]

const FILE_TYPE_META: Record<
  DocumentFileType,
  { label: string; colorClass: string; hex: string }
> = {
  PDF: { label: 'PDF', colorClass: 'bg-indigo-600', hex: '#4f46e5' },
  DOCX: { label: 'DOCX', colorClass: 'bg-blue-500', hex: '#3b82f6' },
  XLSX: { label: 'XLSX', colorClass: 'bg-emerald-500', hex: '#10b981' },
  SCAN: { label: 'SCAN', colorClass: 'bg-amber-500', hex: '#f59e0b' },
  IMAGE: { label: 'IMAGE', colorClass: 'bg-violet-500', hex: '#8b5cf6' },
}

const EXTRACTION_METHOD_LABELS: Record<ExtractionMethod, string> = {
  pdf_native: 'Native PDF',
  docx_xml: 'DOCX XML',
  xlsx_sheet: 'XLSX Sheet',
  gemini_ocr: 'Gemini OCR',
  tiff_ocr: 'TIFF OCR',
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / Math.pow(1024, idx)
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`
}

function defaultCustomDates(): { start: string; end: string } {
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - 29)
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { start: fmt(start), end: fmt(end) }
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  orgId: propOrgId,
  refreshTrigger = 0,
  onNavigateTab,
}) => {
  const { isConfigured } = useAuth()
  const { currentOrganization } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''

  const initialCustom = defaultCustomDates()
  const [selectedRange, setSelectedRange] = useState<AnalyticsTimeRange>('30d')
  const [customStart, setCustomStart] = useState(initialCustom.start)
  const [customEnd, setCustomEnd] = useState(initialCustom.end)
  const [appliedDateRange, setAppliedDateRange] = useState<AnalyticsDateRange>({ range: '30d' })

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [manualRefreshKey, setManualRefreshKey] = useState(0)

  const [hoveredBucketIdx, setHoveredBucketIdx] = useState<number | null>(null)
  const activeRequestIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const requestId = ++activeRequestIdRef.current

    async function loadAnalytics() {
      if (isConfigured && !activeOrgId) {
        setSummary(null)
        setIsFromDatabase(false)
        setError('Select an active organization to view workspace analytics.')
        setIsLoading(false)
        return
      }

      setIsLoading(true)
      setError(null)
      setHoveredBucketIdx(null)

      const res = await metricsService.getAnalyticsSummary(activeOrgId, appliedDateRange)
      if (cancelled || requestId !== activeRequestIdRef.current) return

      if (res.status === 'error' || !res.data) {
        setSummary(null)
        setIsFromDatabase(false)
        setError(res.error || 'Failed to load workspace analytics.')
      } else {
        setSummary(res.data)
        setIsFromDatabase(res.isFromDatabase)
        setError(null)
      }
      setIsLoading(false)
    }

    void loadAnalytics()
    return () => {
      cancelled = true
    }
  }, [activeOrgId, isConfigured, appliedDateRange, refreshTrigger, manualRefreshKey])

  const handleSelectRange = (range: AnalyticsTimeRange) => {
    setSelectedRange(range)
    if (range !== 'custom') {
      setAppliedDateRange({ range })
    }
  }

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault()
    setSelectedRange('custom')
    setAppliedDateRange({
      range: 'custom',
      startDate: customStart,
      endDate: customEnd,
    })
  }

  const activitySeries = summary?.activity.series ?? []
  const hasAnyActivity =
    (summary?.activity.totalUploadsInWindow ?? 0) > 0 ||
    (summary?.activity.totalExtractionsInWindow ?? 0) > 0
  const maxActivityValue = Math.max(
    1,
    ...activitySeries.map((pt) => Math.max(pt.uploads, pt.extractionsCompleted))
  )

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* A. Header & Date Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Workspace Analytics
            </h1>
            {!isLoading && !error && (
              <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm" dot={isFromDatabase}>
                {isFromDatabase ? 'Supabase Live' : 'Demo Sample'}
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Organization-scoped document volume, extraction performance, and storage telemetry
            {currentOrganization ? ` for ${currentOrganization.name}` : ''}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80"
            role="group"
            aria-label="Analytics date range"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectRange(opt.id)}
                className={cn(
                  'px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap',
                  selectedRange === opt.id
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            leftIcon={RefreshCw}
            disabled={isLoading}
            onClick={() => setManualRefreshKey((k) => k + 1)}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Custom Date Range Picker */}
      {selectedRange === 'custom' && (
        <form
          onSubmit={handleApplyCustomRange}
          className="flex flex-wrap items-end gap-3 p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 self-center mr-1">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <span>Custom Window:</span>
          </div>
          <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-500">
            Start Date
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              required
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-500">
            End Date
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              required
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </label>
          <Button type="submit" variant="primary" size="sm" disabled={isLoading}>
            Apply Range
          </Button>
        </form>
      )}

      {/* Scan Limit Disclosure */}
      {summary?.limits.truncated && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <span className="font-semibold">Scan Limit Reached:</span> Analytics were computed from
            a capped scan of up to {summary.limits.maxRowsPerScan.toLocaleString()} records per table (
            {summary.limits.documentsScanned.toLocaleString()} documents,{' '}
            {summary.limits.contentsScanned.toLocaleString()} extraction records) and may not
            represent the entire workspace.
          </div>
        </div>
      )}

      {/* Loading State */}
      {isLoading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="p-4 rounded-xl border border-slate-200 bg-white animate-pulse space-y-3"
              >
                <div className="h-3 bg-slate-200 rounded w-24" />
                <div className="h-7 bg-slate-200 rounded w-16" />
                <div className="h-3 bg-slate-100 rounded w-28" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 h-80 rounded-xl border border-slate-200 bg-white animate-pulse" />
            <div className="h-80 rounded-xl border border-slate-200 bg-white animate-pulse" />
          </div>
        </div>
      ) : error ? (
        <Card>
          <CardContent className="py-10">
            <div className="max-w-md mx-auto text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-600">
                <AlertCircle className="w-5 h-5" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">Unable to load analytics</h2>
              <p className="text-xs text-rose-700">{error}</p>
              <Button
                variant="outline"
                size="sm"
                leftIcon={RefreshCw}
                onClick={() => setManualRefreshKey((k) => k + 1)}
              >
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : !summary || summary.workspaceStorage.totalDocuments === 0 ? (
        <Card>
          <CardContent className="py-12">
            <EmptyState
              icon={BarChart3}
              title="No documents in this workspace yet"
              description="Upload documents in Overview or Documents to unlock upload trends, extraction analytics, and storage telemetry."
              actionLabel="Go to Documents"
              onAction={() => onNavigateTab('documents')}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* B. Cohort KPI Cards */}
          <section aria-label="Document cohort metrics" className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">
                Document Cohort Metrics ({summary.window.label})
              </span>
              <span className="text-[11px] text-slate-400">
                Grouped by document creation date
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Total Docs
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center">
                    <FileText className="w-4 h-4 text-indigo-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.totalDocuments.toLocaleString()}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {summary.workspaceStorage.totalDocuments.toLocaleString()} total in workspace
                </p>
              </Card>

              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Processed
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.processedDocuments.toLocaleString()}
                </div>
                <p className="text-[11px] text-emerald-700 mt-1">
                  {summary.cohortKpis.totalDocuments > 0
                    ? `${Math.round(
                        (summary.cohortKpis.processedDocuments /
                          summary.cohortKpis.totalDocuments) *
                          100
                      )}% of cohort`
                    : '—'}
                </p>
              </Card>

              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Pending
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center">
                    <Clock className="w-4 h-4 text-blue-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.pendingDocuments.toLocaleString()}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Uploading or processing</p>
              </Card>

              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Needs Review
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-amber-50 border border-amber-100 flex items-center justify-center">
                    <Eye className="w-4 h-4 text-amber-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.reviewRequiredDocuments.toLocaleString()}
                </div>
                <p className="text-[11px] text-amber-700 mt-1">Flagged for verification</p>
              </Card>

              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Failed
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center">
                    <XCircle className="w-4 h-4 text-rose-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.failedDocuments.toLocaleString()}
                </div>
                <p className="text-[11px] text-rose-700 mt-1">
                  {summary.cohortKpis.totalDocuments > 0
                    ? `${Math.round(
                        (summary.cohortKpis.failedDocuments / summary.cohortKpis.totalDocuments) *
                          100
                      )}% of cohort`
                    : '—'}
                </p>
              </Card>

              <Card className="p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Success Rate
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4 text-emerald-600" />
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900">
                  {summary.cohortKpis.processingSuccessRate !== null
                    ? `${summary.cohortKpis.processingSuccessRate}%`
                    : '—'}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {summary.cohortKpis.terminalOutcomeCount > 0
                    ? `${summary.cohortKpis.processedDocuments} of ${summary.cohortKpis.terminalOutcomeCount} terminal`
                    : 'No terminal outcomes'}
                </p>
              </Card>
            </div>
          </section>

          {/* C. Document Activity SVG Chart & G. Usage Insights */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2 flex flex-col">
              <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-semibold text-slate-900">
                    Document Uploads vs. Completed Extractions
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Uploads (created_at) vs. completed extractions (processed_at) •{' '}
                    {summary.window.label} ({summary.window.bucketGranularity} buckets)
                  </CardDescription>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600" />
                    Uploads ({summary.activity.totalUploadsInWindow.toLocaleString()})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Extracted ({summary.activity.totalExtractionsInWindow.toLocaleString()})
                  </span>
                </div>
              </CardHeader>

              <CardContent className="flex-1 flex flex-col justify-between pt-1">
                {!hasAnyActivity || activitySeries.length === 0 ? (
                  <div className="h-64 flex flex-col items-center justify-center text-center text-xs text-slate-500 px-4">
                    <BarChart3 className="w-8 h-8 text-slate-300 mb-2" />
                    <p className="font-medium text-slate-700">
                      No upload or extraction activity in {summary.window.label}
                    </p>
                    <p className="text-slate-400 mt-0.5">
                      Try expanding the date range or selecting All Time.
                    </p>
                  </div>
                ) : (
                  <div className="relative">
                    {/* Tooltip */}
                    {hoveredBucketIdx !== null && activitySeries[hoveredBucketIdx] && (
                      <div className="mb-2 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs flex flex-wrap items-center justify-between gap-3">
                        <span className="font-semibold">
                          {activitySeries[hoveredBucketIdx].label}
                        </span>
                        <div className="flex items-center gap-4">
                          <span className="text-indigo-300">
                            Uploads:{' '}
                            <strong className="text-white">
                              {activitySeries[hoveredBucketIdx].uploads}
                            </strong>
                          </span>
                          <span className="text-emerald-300">
                            Extractions:{' '}
                            <strong className="text-white">
                              {activitySeries[hoveredBucketIdx].extractionsCompleted}
                            </strong>
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="w-full overflow-x-auto">
                      <svg
                        viewBox="0 0 680 220"
                        className="w-full h-56 min-w-[460px]"
                        role="img"
                        aria-label="Document uploads and completed extractions chart"
                      >
                        <title>Document Uploads vs. Completed Extractions</title>
                        {/* Horizontal grid lines */}
                        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                          const y = 180 - ratio * 150
                          const val = Math.round(maxActivityValue * ratio)
                          return (
                            <g key={ratio}>
                              <line
                                x1={40}
                                y1={y}
                                x2={665}
                                y2={y}
                                stroke={ratio === 0 ? '#cbd5e1' : '#e2e8f0'}
                                strokeDasharray={ratio === 0 ? undefined : '4 4'}
                              />
                              <text
                                x={32}
                                y={y + 3}
                                textAnchor="end"
                                className="fill-slate-400 text-[10px]"
                              >
                                {val}
                              </text>
                            </g>
                          )
                        })}

                        {/* Grouped bars */}
                        {activitySeries.map((pt, idx) => {
                          const plotW = 620
                          const groupW = plotW / activitySeries.length
                          const barW = Math.max(4, Math.min(18, groupW * 0.34))
                          const centerX = 44 + idx * groupW + groupW / 2
                          const uploadH = (pt.uploads / maxActivityValue) * 150
                          const extractH = (pt.extractionsCompleted / maxActivityValue) * 150
                          const showLabel =
                            activitySeries.length <= 12 ||
                            idx % Math.ceil(activitySeries.length / 8) === 0 ||
                            idx === activitySeries.length - 1

                          return (
                            <g
                              key={`${pt.periodStartIso}-${idx}`}
                              className="cursor-pointer"
                              onMouseEnter={() => setHoveredBucketIdx(idx)}
                              onMouseLeave={() => setHoveredBucketIdx(null)}
                            >
                              <rect
                                x={44 + idx * groupW}
                                y={20}
                                width={groupW}
                                height={165}
                                fill={hoveredBucketIdx === idx ? '#f1f5f9' : 'transparent'}
                                rx={4}
                              />
                              <rect
                                x={centerX - barW - 1}
                                y={180 - uploadH}
                                width={barW}
                                height={Math.max(0, uploadH)}
                                fill="#4f46e5"
                                rx={2}
                              >
                                <title>{`${pt.label}: ${pt.uploads} uploads`}</title>
                              </rect>
                              <rect
                                x={centerX + 1}
                                y={180 - extractH}
                                width={barW}
                                height={Math.max(0, extractH)}
                                fill="#10b981"
                                rx={2}
                              >
                                <title>{`${pt.label}: ${pt.extractionsCompleted} extractions`}</title>
                              </rect>
                              {showLabel && (
                                <text
                                  x={centerX}
                                  y={202}
                                  textAnchor="middle"
                                  className="fill-slate-500 text-[10px]"
                                >
                                  {pt.label}
                                </text>
                              )}
                            </g>
                          )
                        })}
                      </svg>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* G. Usage Insights & F. Storage Summary Card */}
            <div className="space-y-6">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base font-semibold text-slate-900">
                      Usage Insights
                    </CardTitle>
                    <Badge variant="neutral" size="sm">
                      {summary.window.label}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs">
                    Peak activity periods within the selected window
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-100">
                    <span className="text-[11px] font-medium text-indigo-700 block">
                      Peak Upload Period
                    </span>
                    {summary.activity.peakUploadPeriod ? (
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="text-sm font-bold text-slate-900">
                          {summary.activity.peakUploadPeriod.label}
                        </span>
                        <span className="text-xs font-semibold text-indigo-700">
                          {summary.activity.peakUploadPeriod.count.toLocaleString()} uploads
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500 mt-1 block">
                        — (no uploads in window)
                      </span>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-100">
                    <span className="text-[11px] font-medium text-emerald-700 block">
                      Peak Extraction Period
                    </span>
                    {summary.activity.peakExtractionPeriod ? (
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="text-sm font-bold text-slate-900">
                          {summary.activity.peakExtractionPeriod.label}
                        </span>
                        <span className="text-xs font-semibold text-emerald-700">
                          {summary.activity.peakExtractionPeriod.count.toLocaleString()} completed
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500 mt-1 block">
                        — (no extractions in window)
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                      <HardDrive className="w-4 h-4 text-indigo-600" />
                      Storage Overview
                    </CardTitle>
                    <Badge variant="neutral" size="sm">
                      All Retained Docs
                    </Badge>
                  </div>
                  <CardDescription className="text-xs">
                    Current organization storage (independent of date filter)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                      <span className="text-[11px] text-slate-500 block">Total Used</span>
                      <span className="text-lg font-bold text-slate-900">
                        {formatBytes(summary.workspaceStorage.totalBytes)}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                      <span className="text-[11px] text-slate-500 block">Avg Doc Size</span>
                      <span className="text-lg font-bold text-slate-900">
                        {formatBytes(summary.workspaceStorage.averageBytes)}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Computed from {summary.workspaceStorage.validSizedDocumentCount.toLocaleString()}{' '}
                    of {summary.workspaceStorage.totalDocuments.toLocaleString()} retained documents
                    with recorded file sizes.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* D. File Type Distribution & E. Extraction Analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* D. File Type & Storage Distribution */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>File Type &amp; Storage Distribution</span>
                  </CardTitle>
                  <Badge variant="neutral" size="sm" className="shrink-0 whitespace-nowrap">
                    All Retained Docs
                  </Badge>
                </div>
                <CardDescription className="text-xs">
                  Document count and storage share across all currently retained organization files
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Stacked bar by document count */}
                <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  {summary.workspaceStorage.fileTypeDistribution.map((item) =>
                    item.percentage > 0 ? (
                      <div
                        key={item.fileType}
                        className={cn(FILE_TYPE_META[item.fileType].colorClass, 'h-full')}
                        style={{ width: `${item.percentage}%` }}
                        title={`${item.fileType}: ${item.documentCount} docs (${item.percentage}%)`}
                      />
                    ) : null
                  )}
                </div>

                <div className="divide-y divide-slate-100">
                  {summary.workspaceStorage.fileTypeDistribution.map((item) => {
                    const meta = FILE_TYPE_META[item.fileType]
                    return (
                      <div
                        key={item.fileType}
                        className="py-2.5 flex items-center justify-between text-xs gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={cn('w-2.5 h-2.5 rounded-xs shrink-0', meta.colorClass)} />
                          <span className="font-semibold text-slate-800">{meta.label}</span>
                        </div>
                        <div className="flex items-center gap-4 text-right shrink-0">
                          <span className="text-slate-700 font-medium">
                            {item.documentCount.toLocaleString()} docs ({item.percentage}%)
                          </span>
                          <span className="text-slate-500 w-28">
                            {formatBytes(item.totalBytes)} ({item.storagePercentage}%)
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>

            {/* E. Extraction Analytics */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    Extraction Analytics
                  </CardTitle>
                  <Badge variant="neutral" size="sm">
                    Status + Methods
                  </Badge>
                </div>
                <CardDescription className="text-xs">
                  Workspace-wide extraction state vs. {summary.window.label} completed method mix
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {/* Workspace-wide status breakdown */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                    <span className="font-semibold text-slate-700">
                      Current Extraction Status (All Retained Docs)
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                      {summary.extraction.totalWithContents.toLocaleString()} with records
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-100">
                      <span className="text-[11px] text-emerald-700 block">Completed</span>
                      <span className="text-base font-bold text-emerald-900">
                        {summary.extraction.completedCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-100">
                      <span className="text-[11px] text-blue-700 block">In Progress</span>
                      <span className="text-base font-bold text-blue-900">
                        {summary.extraction.inProgressCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-100">
                      <span className="text-[11px] text-rose-700 block">Failed</span>
                      <span className="text-base font-bold text-rose-900">
                        {summary.extraction.failedCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-[11px] text-slate-600 block">Not Extracted</span>
                      <span className="text-base font-bold text-slate-900">
                        {summary.extraction.documentsWithoutContents.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Windowed extraction method breakdown */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">
                      Extraction Methods ({summary.window.label})
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {summary.extraction.completedInWindowCount.toLocaleString()} completed
                    </span>
                  </div>

                  {summary.extraction.completedInWindowCount === 0 ? (
                    <p className="text-xs text-slate-400 py-2">
                      No completed extractions recorded in {summary.window.label}.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {summary.extraction.methodBreakdown.map((m) => (
                        <div key={m.method} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-700 font-medium">
                              {EXTRACTION_METHOD_LABELS[m.method]}
                            </span>
                            <span className="text-slate-600">
                              {m.count.toLocaleString()} ({m.percentage}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-indigo-600"
                              style={{ width: `${m.percentage}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
