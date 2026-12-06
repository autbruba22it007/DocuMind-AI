import { supabase, isSupabaseConfigured } from '../lib/supabase'
import {
  SAMPLE_METRICS,
  CHART_DATA_7D,
  CHART_DATA_30D,
  CHART_DATA_90D,
} from '../data/sampleData'
import type { IMetricsService, ServiceResponse } from './types'
import type { MetricCardData, ProcessingChartPoint } from '../types'

const PAGE_SIZE = 1000

export interface CatalogStorageSummary {
  totalBytes: number
  documentCount: number
}

function formatShortDay(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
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
}

export const metricsService = new MetricsService()
