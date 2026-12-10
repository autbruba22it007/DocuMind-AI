import { supabase, isSupabaseConfigured } from '../lib/supabase'
import {
  SAMPLE_METRICS,
  CHART_DATA_7D,
  CHART_DATA_30D,
  CHART_DATA_90D,
} from '../data/sampleData'
import type { IMetricsService, ServiceResponse } from './types'
import type { MetricCardData, ProcessingChartPoint } from '../types'
import type {
  DocumentFileType,
  DocumentProcessingStatus,
  ExtractionMethod,
  ExtractionStatus,
} from '../types/database'

const PAGE_SIZE = 1000
const MAX_ANALYTICS_SCAN_ROWS = 25_000

const ALL_FILE_TYPES: DocumentFileType[] = ['PDF', 'DOCX', 'XLSX', 'SCAN', 'IMAGE']
const ALL_EXTRACTION_METHODS: ExtractionMethod[] = [
  'pdf_native',
  'docx_xml',
  'xlsx_sheet',
  'gemini_ocr',
  'tiff_ocr',
]

export type AnalyticsTimeRange = '7d' | '30d' | '90d' | 'all' | 'custom'

export interface AnalyticsDateRange {
  range: AnalyticsTimeRange
  startDate?: string
  endDate?: string
}

export interface ResolvedDateWindow {
  range: AnalyticsTimeRange
  startIso: string | null
  endIso: string | null
  label: string
  bucketGranularity: 'day' | 'week' | 'month'
}

export interface FileTypeDistributionItem {
  fileType: DocumentFileType
  documentCount: number
  percentage: number
  totalBytes: number
  storagePercentage: number
}

export interface ExtractionMethodBreakdownItem {
  method: ExtractionMethod
  count: number
  percentage: number
}

export interface AnalyticsActivityPoint {
  label: string
  periodStartIso: string
  periodEndIso: string
  uploads: number
  extractionsCompleted: number
}

export interface PeakActivityPeriod {
  label: string
  count: number
  periodStartIso: string
  periodEndIso: string
}

export interface AnalyticsSummary {
  organizationId: string
  window: ResolvedDateWindow
  cohortKpis: {
    totalDocuments: number
    processedDocuments: number
    pendingDocuments: number
    reviewRequiredDocuments: number
    failedDocuments: number
    processingSuccessRate: number | null
    terminalOutcomeCount: number
  }
  workspaceStorage: {
    totalDocuments: number
    validSizedDocumentCount: number
    totalBytes: number
    averageBytes: number | null
    fileTypeDistribution: FileTypeDistributionItem[]
  }
  extraction: {
    totalWithContents: number
    completedCount: number
    failedCount: number
    inProgressCount: number
    documentsWithoutContents: number
    completedInWindowCount: number
    methodBreakdown: ExtractionMethodBreakdownItem[]
  }
  activity: {
    totalUploadsInWindow: number
    totalExtractionsInWindow: number
    series: AnalyticsActivityPoint[]
    peakUploadPeriod: PeakActivityPeriod | null
    peakExtractionPeriod: PeakActivityPeriod | null
  }
  limits: {
    documentsScanned: number
    contentsScanned: number
    truncated: boolean
    maxRowsPerScan: number
  }
}

export interface CatalogStorageSummary {
  totalBytes: number
  documentCount: number
}

function formatShortDay(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatShortMonth(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

function parseLocalDateStart(value: string): Date | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number)
    const dt = new Date(y, m - 1, d, 0, 0, 0, 0)
    return Number.isNaN(dt.getTime()) ? null : dt
  }
  const dt = new Date(trimmed)
  return Number.isNaN(dt.getTime()) ? null : dt
}

function resolveAnalyticsWindow(
  input: AnalyticsDateRange = { range: '30d' }
): { window: ResolvedDateWindow; error: string | null } {
  const now = new Date()
  const tomorrowMidnight = new Date(now)
  tomorrowMidnight.setHours(0, 0, 0, 0)
  tomorrowMidnight.setDate(tomorrowMidnight.getDate() + 1)

  if (input.range === '7d' || input.range === '30d' || input.range === '90d') {
    const days = input.range === '7d' ? 7 : input.range === '30d' ? 30 : 90
    const start = new Date(tomorrowMidnight)
    start.setDate(start.getDate() - days)
    return {
      window: {
        range: input.range,
        startIso: start.toISOString(),
        endIso: tomorrowMidnight.toISOString(),
        label: `Last ${days} days`,
        bucketGranularity: days <= 14 ? 'day' : 'week',
      },
      error: null,
    }
  }

  if (input.range === 'custom') {
    if (!input.startDate || !input.endDate) {
      return {
        window: {
          range: 'custom',
          startIso: null,
          endIso: null,
          label: 'Custom range',
          bucketGranularity: 'day',
        },
        error: 'Both start date and end date are required for a custom date range.',
      }
    }
    const start = parseLocalDateStart(input.startDate)
    const endStart = parseLocalDateStart(input.endDate)
    if (!start || !endStart) {
      return {
        window: {
          range: 'custom',
          startIso: null,
          endIso: null,
          label: 'Custom range',
          bucketGranularity: 'day',
        },
        error: 'Invalid custom date range.',
      }
    }
    const endExclusive = new Date(endStart)
    endExclusive.setDate(endExclusive.getDate() + 1)
    if (start.getTime() >= endExclusive.getTime()) {
      return {
        window: {
          range: 'custom',
          startIso: null,
          endIso: null,
          label: 'Custom range',
          bucketGranularity: 'day',
        },
        error: 'Start date must be on or before end date.',
      }
    }
    const spanDays = Math.ceil((endExclusive.getTime() - start.getTime()) / (24 * 60 * 60 * 1000))
    const granularity: 'day' | 'week' | 'month' =
      spanDays <= 14 ? 'day' : spanDays <= 120 ? 'week' : 'month'
    return {
      window: {
        range: 'custom',
        startIso: start.toISOString(),
        endIso: endExclusive.toISOString(),
        label: `${formatShortDay(start)} – ${formatShortDay(endStart)}`,
        bucketGranularity: granularity,
      },
      error: null,
    }
  }

  return {
    window: {
      range: 'all',
      startIso: null,
      endIso: null,
      label: 'All time',
      bucketGranularity: 'month',
    },
    error: null,
  }
}

function buildActivityBuckets(
  uploadTimestamps: number[],
  completionTimestamps: number[],
  window: ResolvedDateWindow
): {
  series: AnalyticsActivityPoint[]
  granularity: 'day' | 'week' | 'month'
  peakUploadPeriod: PeakActivityPeriod | null
  peakExtractionPeriod: PeakActivityPeriod | null
} {
  let startMs: number
  let endMs: number

  if (window.startIso && window.endIso) {
    startMs = Date.parse(window.startIso)
    endMs = Date.parse(window.endIso)
  } else {
    const allTs = [...uploadTimestamps, ...completionTimestamps]
    if (allTs.length === 0) {
      return {
        series: [],
        granularity: window.bucketGranularity,
        peakUploadPeriod: null,
        peakExtractionPeriod: null,
      }
    }
    const minTs = Math.min(...allTs)
    const maxTs = Math.max(...allTs)
    const minDate = new Date(minTs)
    minDate.setHours(0, 0, 0, 0)
    const maxDate = new Date(maxTs)
    maxDate.setHours(0, 0, 0, 0)
    maxDate.setDate(maxDate.getDate() + 1)
    startMs = minDate.getTime()
    endMs = maxDate.getTime()
  }

  const spanDays = Math.max(1, Math.ceil((endMs - startMs) / (24 * 60 * 60 * 1000)))
  const granularity: 'day' | 'week' | 'month' =
    spanDays <= 14 ? 'day' : spanDays <= 120 ? 'week' : 'month'

  const series: AnalyticsActivityPoint[] = []

  if (granularity === 'month') {
    const cursor = new Date(startMs)
    cursor.setDate(1)
    cursor.setHours(0, 0, 0, 0)

    while (cursor.getTime() < endMs) {
      const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 0, 0, 0, 0)
      const bStartMs = Math.max(startMs, cursor.getTime())
      const bEndMs = Math.min(endMs, next.getTime())

      let uploads = 0
      for (const ts of uploadTimestamps) {
        if (ts >= bStartMs && ts < bEndMs) uploads += 1
      }
      let extractionsCompleted = 0
      for (const ts of completionTimestamps) {
        if (ts >= bStartMs && ts < bEndMs) extractionsCompleted += 1
      }

      series.push({
        label: formatShortMonth(cursor),
        periodStartIso: new Date(bStartMs).toISOString(),
        periodEndIso: new Date(bEndMs).toISOString(),
        uploads,
        extractionsCompleted,
      })

      cursor.setTime(next.getTime())
    }
  } else {
    const stepDays = granularity === 'day' ? 1 : Math.max(1, Math.ceil(spanDays / 12))
    const cursor = new Date(startMs)

    while (cursor.getTime() < endMs) {
      const next = new Date(cursor)
      next.setDate(cursor.getDate() + stepDays)
      const bStartMs = cursor.getTime()
      const bEndMs = Math.min(endMs, next.getTime())

      let uploads = 0
      for (const ts of uploadTimestamps) {
        if (ts >= bStartMs && ts < bEndMs) uploads += 1
      }
      let extractionsCompleted = 0
      for (const ts of completionTimestamps) {
        if (ts >= bStartMs && ts < bEndMs) extractionsCompleted += 1
      }

      series.push({
        label: formatShortDay(cursor),
        periodStartIso: new Date(bStartMs).toISOString(),
        periodEndIso: new Date(bEndMs).toISOString(),
        uploads,
        extractionsCompleted,
      })

      cursor.setTime(next.getTime())
    }
  }

  let peakUploadPeriod: PeakActivityPeriod | null = null
  let peakExtractionPeriod: PeakActivityPeriod | null = null

  for (const point of series) {
    if (point.uploads > 0 && (!peakUploadPeriod || point.uploads > peakUploadPeriod.count)) {
      peakUploadPeriod = {
        label: point.label,
        count: point.uploads,
        periodStartIso: point.periodStartIso,
        periodEndIso: point.periodEndIso,
      }
    }
    if (
      point.extractionsCompleted > 0 &&
      (!peakExtractionPeriod || point.extractionsCompleted > peakExtractionPeriod.count)
    ) {
      peakExtractionPeriod = {
        label: point.label,
        count: point.extractionsCompleted,
        periodStartIso: point.periodStartIso,
        periodEndIso: point.periodEndIso,
      }
    }
  }

  return { series, granularity, peakUploadPeriod, peakExtractionPeriod }
}

function buildDemoAnalyticsSummary(
  orgId: string,
  window: ResolvedDateWindow
): AnalyticsSummary {
  const now = Date.now()
  const dayMs = 24 * 60 * 60 * 1000
  const series: AnalyticsActivityPoint[] = CHART_DATA_7D.map((pt, idx) => {
    const start = new Date(now - (CHART_DATA_7D.length - 1 - idx) * dayMs)
    start.setHours(0, 0, 0, 0)
    const end = new Date(start.getTime() + dayMs)
    return {
      label: pt.day,
      periodStartIso: start.toISOString(),
      periodEndIso: end.toISOString(),
      uploads: pt.ingested,
      extractionsCompleted: pt.processed,
    }
  })

  const totalUploads = series.reduce((acc, s) => acc + s.uploads, 0)
  const totalExtractions = series.reduce((acc, s) => acc + s.extractionsCompleted, 0)

  return {
    organizationId: orgId || 'demo-org',
    window,
    cohortKpis: {
      totalDocuments: 24,
      processedDocuments: 19,
      pendingDocuments: 2,
      reviewRequiredDocuments: 2,
      failedDocuments: 1,
      processingSuccessRate: 95,
      terminalOutcomeCount: 20,
    },
    workspaceStorage: {
      totalDocuments: 24,
      validSizedDocumentCount: 24,
      totalBytes: 48_600_000,
      averageBytes: 2_025_000,
      fileTypeDistribution: [
        { fileType: 'PDF', documentCount: 14, percentage: 58, totalBytes: 31_200_000, storagePercentage: 64 },
        { fileType: 'DOCX', documentCount: 5, percentage: 21, totalBytes: 6_400_000, storagePercentage: 13 },
        { fileType: 'XLSX', documentCount: 3, percentage: 13, totalBytes: 4_800_000, storagePercentage: 10 },
        { fileType: 'IMAGE', documentCount: 2, percentage: 8, totalBytes: 6_200_000, storagePercentage: 13 },
        { fileType: 'SCAN', documentCount: 0, percentage: 0, totalBytes: 0, storagePercentage: 0 },
      ],
    },
    extraction: {
      totalWithContents: 22,
      completedCount: 19,
      failedCount: 1,
      inProgressCount: 2,
      documentsWithoutContents: 2,
      completedInWindowCount: 19,
      methodBreakdown: [
        { method: 'pdf_native', count: 11, percentage: 58 },
        { method: 'docx_xml', count: 4, percentage: 21 },
        { method: 'xlsx_sheet', count: 2, percentage: 11 },
        { method: 'gemini_ocr', count: 2, percentage: 11 },
        { method: 'tiff_ocr', count: 0, percentage: 0 },
      ],
    },
    activity: {
      totalUploadsInWindow: totalUploads,
      totalExtractionsInWindow: totalExtractions,
      series,
      peakUploadPeriod: series[4]
        ? {
            label: series[4].label,
            count: series[4].uploads,
            periodStartIso: series[4].periodStartIso,
            periodEndIso: series[4].periodEndIso,
          }
        : null,
      peakExtractionPeriod: series[4]
        ? {
            label: series[4].label,
            count: series[4].extractionsCompleted,
            periodStartIso: series[4].periodStartIso,
            periodEndIso: series[4].periodEndIso,
          }
        : null,
    },
    limits: {
      documentsScanned: 24,
      contentsScanned: 22,
      truncated: false,
      maxRowsPerScan: MAX_ANALYTICS_SCAN_ROWS,
    },
  }
}

class MetricsService implements IMetricsService {
  async getDashboardMetrics(orgId?: string): Promise<ServiceResponse<MetricCardData[]>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: SAMPLE_METRICS,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to load workspace metrics.',
      }
    }

    try {
      const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

      const [totalRes, recentRes, processedRes, reviewRes, jobsRes] = await Promise.all([
        supabase
          .from('documents')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', orgId),
        supabase
          .from('documents')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .gte('created_at', sevenDaysAgoIso),
        supabase
          .from('documents')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'processed'),
        supabase
          .from('documents')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'review_required'),
        supabase
          .from('processing_jobs')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'running'),
      ])

      const firstError =
        totalRes.error || recentRes.error || processedRes.error || reviewRes.error || jobsRes.error
      if (firstError) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load workspace metrics: ${firstError.message}`,
        }
      }

      const totalCount = totalRes.count ?? 0
      const recentCount = recentRes.count ?? 0
      const processedCount = processedRes.count ?? 0
      const reviewCount = reviewRes.count ?? 0
      const activeJobsCount = jobsRes.count ?? 0
      const processedRate =
        totalCount > 0 ? `${Math.round((processedCount / totalCount) * 100)}%` : '0%'

      const computedMetrics: MetricCardData[] = [
        {
          id: 'total-docs',
          title: 'Total Documents',
          value: totalCount.toLocaleString(),
          change: {
            value: `+${recentCount}`,
            positive: true,
            label: 'uploaded last 7d',
          },
          description: 'Cataloged documents in current workspace',
          iconName: 'files',
          subtext: `${totalCount} records live`,
        },
        {
          id: 'processed-docs',
          title: 'Processed Documents',
          value: processedCount.toLocaleString(),
          change: {
            value: processedRate,
            positive: totalCount === 0 || processedCount > 0,
            label: 'currently processed',
          },
          description: 'Extracted and ready in workspace',
          iconName: 'checkCircle',
          subtext: totalCount > 0 ? `${processedCount} of ${totalCount}` : 'No documents yet',
        },
        {
          id: 'active-workflows',
          title: 'Active Workflows',
          value: activeJobsCount.toString(),
          change: {
            value: `${activeJobsCount} running`,
            positive: true,
            label: 'execution status',
          },
          description: 'Automated extraction & routing rules',
          iconName: 'gitBranch',
          subtext: 'Pipeline jobs',
        },
        {
          id: 'pending-reviews',
          title: 'Pending Reviews',
          value: reviewCount.toString(),
          change: {
            value: `${reviewCount} queued`,
            positive: reviewCount === 0,
            label: 'requires verification',
          },
          description: 'Documents flagged for human validation',
          iconName: 'alertCircle',
          subtext: reviewCount === 0 ? 'Queue clear' : 'Review required',
        },
      ]

      return {
        data: computedMetrics,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Metrics calculation error',
      }
    }
  }

  async getPendingReviewCount(orgId?: string): Promise<ServiceResponse<number | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: 0,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to check pending reviews.',
      }
    }

    try {
      const { count, error } = await supabase
        .from('documents')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('status', 'review_required')

      if (error) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: error.message,
        }
      }

      return {
        data: count ?? 0,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to load pending review count.',
      }
    }
  }

  async getCatalogStorageSummary(
    orgId?: string
  ): Promise<ServiceResponse<CatalogStorageSummary | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to estimate document storage.',
      }
    }

    try {
      const seenIds = new Set<string>()
      let totalBytes = 0
      let lastId: string | null = null

      while (true) {
        let query = supabase
          .from('documents')
          .select('id, file_size_bytes')
          .eq('organization_id', orgId)
          .order('id', { ascending: true })
          .limit(PAGE_SIZE)

        if (lastId !== null) {
          query = query.gt('id', lastId)
        }

        const { data, error } = await query

        if (error) {
          return {
            data: null,
            status: 'error',
            isFromDatabase: false,
            error: `Failed to estimate document storage: ${error.message}`,
          }
        }

        const rows = data ?? []
        for (const row of rows) {
          if (seenIds.has(row.id)) continue
          seenIds.add(row.id)
          if (
            typeof row.file_size_bytes === 'number' &&
            Number.isFinite(row.file_size_bytes) &&
            row.file_size_bytes > 0
          ) {
            totalBytes += row.file_size_bytes
          }
        }

        if (rows.length < PAGE_SIZE) {
          break
        }
        lastId = rows[rows.length - 1].id
      }

      return {
        data: {
          totalBytes,
          documentCount: seenIds.size,
        },
        status: seenIds.size > 0 ? 'success' : 'empty',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to estimate document storage.',
      }
    }
  }

  async getProcessingActivity(
    timeRange: '7d' | '30d' | '90d',
    orgId?: string
  ): Promise<ServiceResponse<ProcessingChartPoint[]>> {
    if (!isSupabaseConfigured || !supabase) {
      let chartData = CHART_DATA_7D
      if (timeRange === '30d') chartData = CHART_DATA_30D
      if (timeRange === '90d') chartData = CHART_DATA_90D

      return {
        data: chartData,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to load ingestion and extraction activity.',
      }
    }

    try {
      const days = timeRange === '7d' ? 7 : timeRange === '30d' ? 30 : 90
      const now = new Date()
      const startDate = new Date(now)
      startDate.setHours(0, 0, 0, 0)
      startDate.setDate(startDate.getDate() - (days - 1))
      const startIso = startDate.toISOString()

      // Series 1: Documents uploaded (documents.created_at) using (created_at, id) keyset cursor
      const uploadTimestamps: number[] = []
      const seenUploadIds = new Set<string>()
      let uploadCursor: { ts: string; id: string } | null = null

      while (true) {
        let query = supabase
          .from('documents')
          .select('id, created_at')
          .eq('organization_id', orgId)
          .gte('created_at', startIso)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(PAGE_SIZE)

        if (uploadCursor !== null) {
          query = query.or(
            `created_at.gt."${uploadCursor.ts}",and(created_at.eq."${uploadCursor.ts}",id.gt.${uploadCursor.id})`
          )
        }

        const { data, error } = await query

        if (error) {
          return {
            data: [],
            status: 'error',
            isFromDatabase: false,
            error: `Failed to load uploaded document activity: ${error.message}`,
          }
        }

        const rows = data ?? []
        for (const row of rows) {
          if (seenUploadIds.has(row.id)) continue
          seenUploadIds.add(row.id)
          const ts = Date.parse(row.created_at)
          if (!Number.isNaN(ts)) uploadTimestamps.push(ts)
        }

        if (rows.length < PAGE_SIZE) break
        const lastRow = rows[rows.length - 1]
        uploadCursor = { ts: lastRow.created_at, id: lastRow.id }
      }

      // Series 2: Extractions completed (document_contents.processed_at) using (processed_at, document_id) keyset cursor
      const completionTimestamps: number[] = []
      const seenContentIds = new Set<string>()
      let contentCursor: { ts: string; id: string } | null = null

      while (true) {
        let query = supabase
          .from('document_contents')
          .select('document_id, processed_at, extraction_status')
          .eq('organization_id', orgId)
          .eq('extraction_status', 'completed')
          .not('processed_at', 'is', null)
          .gte('processed_at', startIso)
          .order('processed_at', { ascending: true })
          .order('document_id', { ascending: true })
          .limit(PAGE_SIZE)

        if (contentCursor !== null) {
          query = query.or(
            `processed_at.gt."${contentCursor.ts}",and(processed_at.eq."${contentCursor.ts}",document_id.gt.${contentCursor.id})`
          )
        }

        const { data, error } = await query

        if (error) {
          return {
            data: [],
            status: 'error',
            isFromDatabase: false,
            error: `Failed to load extraction completion activity: ${error.message}`,
          }
        }

        const rows = data ?? []
        for (const row of rows) {
          if (seenContentIds.has(row.document_id)) continue
          seenContentIds.add(row.document_id)
          if (row.extraction_status !== 'completed' || !row.processed_at) continue
          const ts = Date.parse(row.processed_at)
          if (!Number.isNaN(ts)) completionTimestamps.push(ts)
        }

        if (rows.length < PAGE_SIZE) break
        const lastRow = rows[rows.length - 1]
        if (!lastRow.processed_at) break
        contentCursor = { ts: lastRow.processed_at, id: lastRow.document_id }
      }

      if (uploadTimestamps.length === 0 && completionTimestamps.length === 0) {
        return {
          data: [],
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      const bucketCount = timeRange === '7d' ? 7 : 6
      const bucketDays = Math.ceil(days / bucketCount)
      const buckets: ProcessingChartPoint[] = []

      for (let i = 0; i < bucketCount; i++) {
        const bStart = new Date(startDate)
        bStart.setDate(startDate.getDate() + i * bucketDays)
        const bEnd = new Date(bStart)
        bEnd.setDate(bStart.getDate() + bucketDays)
        const bStartMs = bStart.getTime()
        const bEndMs = bEnd.getTime()

        let ingested = 0
        for (const ts of uploadTimestamps) {
          if (ts >= bStartMs && ts < bEndMs) ingested += 1
        }

        let processed = 0
        for (const ts of completionTimestamps) {
          if (ts >= bStartMs && ts < bEndMs) processed += 1
        }

        buckets.push({
          day: formatShortDay(bStart),
          ingested,
          processed,
          accuracy: ingested > 0 ? Math.round((processed / ingested) * 100) : 0,
        })
      }

      return {
        data: buckets,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to load ingestion and extraction activity.',
      }
    }
  }

  async getAnalyticsSummary(
    orgId?: string,
    dateRange: AnalyticsDateRange = { range: '30d' }
  ): Promise<ServiceResponse<AnalyticsSummary | null>> {
    const { window: resolvedWindow, error: rangeError } = resolveAnalyticsWindow(dateRange)
    if (rangeError) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: rangeError,
      }
    }

    if (!isSupabaseConfigured || !supabase) {
      return {
        data: buildDemoAnalyticsSummary(orgId || 'demo-org', resolvedWindow),
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to load workspace analytics.',
      }
    }

    try {
      const startMs = resolvedWindow.startIso ? Date.parse(resolvedWindow.startIso) : null
      const endMs = resolvedWindow.endIso ? Date.parse(resolvedWindow.endIso) : null
      const inWindow = (iso: string | null): number | null => {
        if (!iso) return null
        const ts = Date.parse(iso)
        if (Number.isNaN(ts)) return null
        if (startMs !== null && ts < startMs) return null
        if (endMs !== null && ts >= endMs) return null
        return ts
      }

      // 1. Keyset-paginated narrow scan of ALL currently retained org documents
      const seenDocIds = new Set<string>()
      let lastDocId: string | null = null
      let docsTruncated = false

      let totalBytes = 0
      let validSizedDocumentCount = 0
      const fileTypeCounts = new Map<DocumentFileType, { count: number; bytes: number }>()
      for (const ft of ALL_FILE_TYPES) {
        fileTypeCounts.set(ft, { count: 0, bytes: 0 })
      }

      let cohortTotal = 0
      let cohortProcessed = 0
      let cohortPending = 0
      let cohortReviewRequired = 0
      let cohortFailed = 0
      const uploadTimestamps: number[] = []

      while (true) {
        let query = supabase
          .from('documents')
          .select('id, file_type, file_size_bytes, status, created_at')
          .eq('organization_id', orgId)
          .order('id', { ascending: true })
          .limit(PAGE_SIZE)

        if (lastDocId !== null) {
          query = query.gt('id', lastDocId)
        }

        const { data, error } = await query

        if (error) {
          return {
            data: null,
            status: 'error',
            isFromDatabase: false,
            error: `Failed to load document analytics: ${error.message}`,
          }
        }

        const rows = data ?? []
        for (const row of rows) {
          if (seenDocIds.has(row.id)) continue
          seenDocIds.add(row.id)

          const validBytes =
            typeof row.file_size_bytes === 'number' &&
            Number.isFinite(row.file_size_bytes) &&
            row.file_size_bytes > 0
              ? row.file_size_bytes
              : 0

          if (validBytes > 0) {
            totalBytes += validBytes
            validSizedDocumentCount += 1
          }

          const ft = row.file_type as DocumentFileType
          const ftAgg = fileTypeCounts.get(ft) ?? { count: 0, bytes: 0 }
          ftAgg.count += 1
          ftAgg.bytes += validBytes
          fileTypeCounts.set(ft, ftAgg)

          const uploadTs = inWindow(row.created_at)
          if (uploadTs !== null) {
            uploadTimestamps.push(uploadTs)
            cohortTotal += 1
            const st = row.status as DocumentProcessingStatus
            if (st === 'processed') cohortProcessed += 1
            else if (st === 'failed') cohortFailed += 1
            else if (st === 'review_required') cohortReviewRequired += 1
            else if (st === 'uploading' || st === 'processing') cohortPending += 1
          }
        }

        if (rows.length < PAGE_SIZE) break
        if (seenDocIds.size >= MAX_ANALYTICS_SCAN_ROWS) {
          docsTruncated = true
          break
        }
        lastDocId = rows[rows.length - 1].id
      }

      // 2. Keyset-paginated narrow scan of org document_contents
      const seenContentIds = new Set<string>()
      let lastContentDocId: string | null = null
      let contentsTruncated = false

      let completedCount = 0
      let failedCount = 0
      let inProgressCount = 0
      let completedInWindowCount = 0
      const completionTimestamps: number[] = []
      const methodCounts = new Map<ExtractionMethod, number>()
      for (const m of ALL_EXTRACTION_METHODS) {
        methodCounts.set(m, 0)
      }

      while (true) {
        let query = supabase
          .from('document_contents')
          .select('document_id, extraction_status, extraction_method, processed_at')
          .eq('organization_id', orgId)
          .order('document_id', { ascending: true })
          .limit(PAGE_SIZE)

        if (lastContentDocId !== null) {
          query = query.gt('document_id', lastContentDocId)
        }

        const { data, error } = await query

        if (error) {
          return {
            data: null,
            status: 'error',
            isFromDatabase: false,
            error: `Failed to load extraction analytics: ${error.message}`,
          }
        }

        const rows = data ?? []
        for (const row of rows) {
          if (seenContentIds.has(row.document_id)) continue
          seenContentIds.add(row.document_id)

          const exStatus = row.extraction_status as ExtractionStatus
          if (exStatus === 'completed') completedCount += 1
          else if (exStatus === 'failed') failedCount += 1
          else if (exStatus === 'in_progress') inProgressCount += 1

          if (exStatus === 'completed') {
            const procTs = inWindow(row.processed_at)
            if (procTs !== null) {
              completionTimestamps.push(procTs)
              completedInWindowCount += 1
              if (row.extraction_method) {
                const method = row.extraction_method as ExtractionMethod
                methodCounts.set(method, (methodCounts.get(method) ?? 0) + 1)
              }
            }
          }
        }

        if (rows.length < PAGE_SIZE) break
        if (seenContentIds.size >= MAX_ANALYTICS_SCAN_ROWS) {
          contentsTruncated = true
          break
        }
        lastContentDocId = rows[rows.length - 1].document_id
      }

      let docsWithoutContents = 0
      for (const docId of seenDocIds) {
        if (!seenContentIds.has(docId)) docsWithoutContents += 1
      }

      const workspaceTotalDocs = seenDocIds.size
      const fileTypeDistribution: FileTypeDistributionItem[] = ALL_FILE_TYPES.map((ft) => {
        const agg = fileTypeCounts.get(ft) ?? { count: 0, bytes: 0 }
        return {
          fileType: ft,
          documentCount: agg.count,
          percentage:
            workspaceTotalDocs > 0 ? Math.round((agg.count / workspaceTotalDocs) * 100) : 0,
          totalBytes: agg.bytes,
          storagePercentage: totalBytes > 0 ? Math.round((agg.bytes / totalBytes) * 100) : 0,
        }
      })

      const methodBreakdown: ExtractionMethodBreakdownItem[] = ALL_EXTRACTION_METHODS.map((method) => {
        const count = methodCounts.get(method) ?? 0
        return {
          method,
          count,
          percentage:
            completedInWindowCount > 0 ? Math.round((count / completedInWindowCount) * 100) : 0,
        }
      })

      const terminalOutcomeCount = cohortProcessed + cohortFailed
      const processingSuccessRate =
        terminalOutcomeCount > 0
          ? Math.round((cohortProcessed / terminalOutcomeCount) * 100)
          : null

      const { series, granularity, peakUploadPeriod, peakExtractionPeriod } =
        buildActivityBuckets(uploadTimestamps, completionTimestamps, resolvedWindow)

      const summary: AnalyticsSummary = {
        organizationId: orgId,
        window: {
          ...resolvedWindow,
          bucketGranularity: granularity,
        },
        cohortKpis: {
          totalDocuments: cohortTotal,
          processedDocuments: cohortProcessed,
          pendingDocuments: cohortPending,
          reviewRequiredDocuments: cohortReviewRequired,
          failedDocuments: cohortFailed,
          processingSuccessRate,
          terminalOutcomeCount,
        },
        workspaceStorage: {
          totalDocuments: workspaceTotalDocs,
          validSizedDocumentCount,
          totalBytes,
          averageBytes:
            validSizedDocumentCount > 0
              ? Math.round(totalBytes / validSizedDocumentCount)
              : null,
          fileTypeDistribution,
        },
        extraction: {
          totalWithContents: seenContentIds.size,
          completedCount,
          failedCount,
          inProgressCount,
          documentsWithoutContents: docsTruncated ? 0 : docsWithoutContents,
          completedInWindowCount,
          methodBreakdown,
        },
        activity: {
          totalUploadsInWindow: uploadTimestamps.length,
          totalExtractionsInWindow: completionTimestamps.length,
          series,
          peakUploadPeriod,
          peakExtractionPeriod,
        },
        limits: {
          documentsScanned: seenDocIds.size,
          contentsScanned: seenContentIds.size,
          truncated: docsTruncated || contentsTruncated,
          maxRowsPerScan: MAX_ANALYTICS_SCAN_ROWS,
        },
      }

      return {
        data: summary,
        status: workspaceTotalDocs > 0 ? 'success' : 'empty',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to load workspace analytics.',
      }
    }
  }
}

export const metricsService = new MetricsService()
