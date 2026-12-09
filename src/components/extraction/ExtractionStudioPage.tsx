import React, { useState, useEffect, useCallback } from 'react'
import {
  ScanText,
  Search,
  RefreshCw,
  Copy,
  Check,
  Download,
  Eye,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Play,
  FileText,
  Clock,
  Info,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { DocumentDetailModal } from '../overview/DocumentDetailModal'
import { useAuth, useOrganization } from '../../contexts'
import {
  documentService,
  isExtractionLeaseActive,
  type DocumentContentRecord,
  type DocumentPaginationMeta,
  type DocumentSortDirection,
  type ExtractionRecord,
  type ExtractionSortField,
  type ExtractionStatusFilter,
} from '../../services/documentService'
import { aiService } from '../../services/aiService'
import { cn } from '../../utils/cn'
import type { DocumentItem } from '../../types'
import type { ExtractionMethod } from '../../types/database'

interface ExtractionStudioPageProps {
  orgId?: string
  refreshTrigger?: number
  onWorkspaceDataChanged?: () => void
}

interface SummaryCounts {
  completed: number
  inProgress: number
  failed: number
  notExtracted: number
}

const PAGE_SIZE = 20

const STATUS_FILTERS: Array<{ value: ExtractionStatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'completed', label: 'Completed' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'failed', label: 'Failed' },
  { value: 'not_extracted', label: 'Not Extracted' },
]

const METHOD_FILTERS: Array<{ value: ExtractionMethod | 'all'; label: string }> = [
  { value: 'all', label: 'All Methods' },
  { value: 'pdf_native', label: 'PDF Native' },
  { value: 'docx_xml', label: 'DOCX XML' },
  { value: 'xlsx_sheet', label: 'XLSX Sheet' },
  { value: 'gemini_ocr', label: 'Gemini OCR' },
  { value: 'tiff_ocr', label: 'TIFF OCR' },
]

type SortOptionKey =
  | 'created_at:desc'
  | 'created_at:asc'
  | 'processed_at:desc'
  | 'name:asc'
  | 'status:asc'

const SORT_OPTIONS: Array<{ value: SortOptionKey; label: string }> = [
  { value: 'created_at:desc', label: 'Newest Upload' },
  { value: 'created_at:asc', label: 'Oldest Upload' },
  { value: 'processed_at:desc', label: 'Recently Processed' },
  { value: 'name:asc', label: 'Name (A–Z)' },
  { value: 'status:asc', label: 'Document Status' },
]

const EMPTY_PAGINATION: DocumentPaginationMeta = {
  page: 1,
  pageSize: PAGE_SIZE,
  totalCount: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPreviousPage: false,
}

function formatMethodLabel(method: ExtractionMethod | string | null): string {
  switch (method) {
    case 'pdf_native':
      return 'PDF Native'
    case 'docx_xml':
      return 'DOCX XML'
    case 'xlsx_sheet':
      return 'XLSX Sheet'
    case 'gemini_ocr':
      return 'Gemini OCR'
    case 'tiff_ocr':
      return 'TIFF OCR'
    default:
      return 'None'
  }
}

function renderHighlightedText(
  text: string,
  rawQuery: string
): { nodes: React.ReactNode; matchCount: number } {
  const query = rawQuery.trim()
  if (!query || !text) {
    return { nodes: text, matchCount: 0 }
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const splitRegex = new RegExp(`(${escaped})`, 'gi')
  const parts = text.split(splitRegex)

  let matchCount = 0
  const nodes = parts.map((part, idx) => {
    if (idx % 2 === 1) {
      matchCount += 1
      return (
        <mark
          key={idx}
          className="bg-amber-200/90 text-slate-900 rounded-xs px-0.5 font-medium"
        >
          {part}
        </mark>
      )
    }
    return part
  })

  return { nodes, matchCount }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export const ExtractionStudioPage: React.FC<ExtractionStudioPageProps> = ({
  orgId: propOrgId,
  refreshTrigger = 0,
  onWorkspaceDataChanged,
}) => {
  const { isConfigured } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''

  // Queue filter, sort & pagination state
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<ExtractionStatusFilter>('all')
  const [methodFilter, setMethodFilter] = useState<ExtractionMethod | 'all'>('all')
  const [sortOption, setSortOption] = useState<SortOptionKey>('created_at:desc')
  const [page, setPage] = useState(1)

  // Summary metrics & queue state
  const [summaryCounts, setSummaryCounts] = useState<SummaryCounts | null>(null)
  const [records, setRecords] = useState<ExtractionRecord[]>([])
  const [pagination, setPagination] = useState<DocumentPaginationMeta>(EMPTY_PAGINATION)
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [localRefreshKey, setLocalRefreshKey] = useState(0)

  // Selected document inspector state
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null)
  const [selectedContent, setSelectedContent] = useState<DocumentContentRecord | null>(null)
  const [isLoadingContent, setIsLoadingContent] = useState(false)
  const [contentError, setContentError] = useState<string | null>(null)
  const [textSearch, setTextSearch] = useState('')
  const [copiedText, setCopiedText] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // Extraction & file action state
  const [isExtracting, setIsExtracting] = useState(false)
  const [extractFeedback, setExtractFeedback] = useState<string | null>(null)
  const [isDownloadingFile, setIsDownloadingFile] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const canExtract =
    !isConfigured ||
    currentRole === 'owner' ||
    currentRole === 'admin' ||
    currentRole === 'analyst'

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const [sortBy, sortDir] = sortOption.split(':') as [ExtractionSortField, DocumentSortDirection]

  // Load real organization-scoped summary metrics
  useEffect(() => {
    let cancelled = false

    async function loadSummary() {
      if (isConfigured && !activeOrgId) {
        setSummaryCounts(null)
        return
      }
      const [completedRes, inProgressRes, failedRes, notExtractedRes] = await Promise.all([
        documentService.listExtractionRecords(activeOrgId, {
          page: 1,
          pageSize: 1,
          extractionStatus: 'completed',
        }),
        documentService.listExtractionRecords(activeOrgId, {
          page: 1,
          pageSize: 1,
          extractionStatus: 'in_progress',
        }),
        documentService.listExtractionRecords(activeOrgId, {
          page: 1,
          pageSize: 1,
          extractionStatus: 'failed',
        }),
        documentService.listExtractionRecords(activeOrgId, {
          page: 1,
          pageSize: 1,
          extractionStatus: 'not_extracted',
        }),
      ])

      if (cancelled) return

      if (
        completedRes.status === 'error' ||
        inProgressRes.status === 'error' ||
        failedRes.status === 'error' ||
        notExtractedRes.status === 'error'
      ) {
        setSummaryCounts(null)
        return
      }

      setSummaryCounts({
        completed: completedRes.data.pagination.totalCount,
        inProgress: inProgressRes.data.pagination.totalCount,
        failed: failedRes.data.pagination.totalCount,
        notExtracted: notExtractedRes.data.pagination.totalCount,
      })
    }

    void loadSummary()

    return () => {
      cancelled = true
    }
  }, [isConfigured, activeOrgId, refreshTrigger, localRefreshKey])

  // Load paginated extraction records
  useEffect(() => {
    let cancelled = false

    async function loadRecords() {
      if (isConfigured && !activeOrgId) {
        setRecords([])
        setPagination(EMPTY_PAGINATION)
        setListError('Select an active organization to inspect extractions.')
        setIsLoadingList(false)
        return
      }

      setIsLoadingList(true)
      setListError(null)

      const res = await documentService.listExtractionRecords(activeOrgId, {
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        extractionStatus: statusFilter,
        extractionMethod: methodFilter,
        sortBy,
        sortDir,
      })

      if (cancelled) return
      setNowMs(Date.now())

      if (res.status === 'error') {
        setRecords([])
        setPagination(res.data.pagination)
        setListError(res.error || 'Failed to load extraction records.')
        setIsFromDatabase(false)
      } else {
        setRecords(res.data.items)
        setPagination(res.data.pagination)
        setListError(null)
        setIsFromDatabase(res.isFromDatabase)
        setSelectedRecordId((prev) => {
          if (prev && res.data.items.some((r) => r.documentId === prev)) {
            return prev
          }
          return res.data.items[0]?.documentId ?? null
        })
      }
      setIsLoadingList(false)
    }

    void loadRecords()

    return () => {
      cancelled = true
    }
  }, [
    isConfigured,
    activeOrgId,
    page,
    debouncedSearch,
    statusFilter,
    methodFilter,
    sortBy,
    sortDir,
    refreshTrigger,
    localRefreshKey,
  ])

  const selectedRecord = records.find((r) => r.documentId === selectedRecordId) ?? null

  // Lazy-load full extracted text only for the currently selected document
  useEffect(() => {
    if (!selectedRecordId || !activeOrgId) {
      return
    }

    let cancelled = false

    const timer = setTimeout(() => {
      if (cancelled) return
      setIsLoadingContent(true)
      setContentError(null)
      setSelectedContent(null)
      setCopiedText(false)

      documentService.getDocumentContent(selectedRecordId, activeOrgId).then((res) => {
        if (cancelled) return
        setNowMs(Date.now())
        if (res.status === 'error') {
          setSelectedContent(null)
          setContentError(res.error || 'Failed to load extracted text.')
        } else {
          setSelectedContent(res.data)
          setContentError(null)
        }
        setIsLoadingContent(false)
      })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [selectedRecordId, activeOrgId, localRefreshKey])

  const refreshAll = useCallback(() => {
    setLocalRefreshKey((k) => k + 1)
    onWorkspaceDataChanged?.()
  }, [onWorkspaceDataChanged])

  const handleRunExtraction = async (forceReprocess: boolean) => {
    if (!selectedRecord || !activeOrgId || !canExtract || isExtracting) return
    setIsExtracting(true)
    setActionError(null)
    setExtractFeedback(null)

    const res = await aiService.extractDocument(selectedRecord.documentId, forceReprocess)

    if (res.status === 'success' && res.data) {
      setExtractFeedback(
        res.data.partialSyncWarning
          ? `Extraction completed with sync warning: ${res.data.partialSyncWarning}`
          : `Extraction completed via ${formatMethodLabel(res.data.extractionMethod ?? null)} (${res.data.characterCount ?? 0} chars).`
      )
    } else {
      setActionError(res.error || 'Document extraction failed.')
    }

    setIsExtracting(false)
    refreshAll()
  }

  const handleDownloadOriginal = async () => {
    if (!selectedRecord?.storagePath || isDownloadingFile) return
    setActionError(null)
    setIsDownloadingFile(true)
    const res = await documentService.downloadDocument(
      selectedRecord.storagePath,
      selectedRecord.documentName
    )
    if (res.status !== 'success') {
      setActionError(res.error || 'Failed to download original document.')
    }
    setIsDownloadingFile(false)
  }

  const handleOpenPreview = async () => {
    if (!selectedRecord || !activeOrgId) return
    setActionError(null)
    const res = await documentService.getDocumentById(selectedRecord.documentId, activeOrgId)
    if (res.status === 'success' && res.data) {
      setPreviewDoc(res.data)
    } else {
      setActionError(res.error || 'Unable to open document preview.')
    }
  }

  const handleCopyText = async () => {
    const text = selectedContent?.extractedText ?? ''
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedText(true)
      setTimeout(() => setCopiedText(false), 2000)
    } catch {
      setActionError('Unable to copy text to clipboard.')
    }
  }

  const handleDownloadTxt = () => {
    const text = selectedContent?.extractedText ?? ''
    if (!text || !selectedRecord) return
    const baseName = selectedRecord.documentName.replace(/\.[^.]+$/, '') || 'extracted-text'
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${baseName}.extracted.txt`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const getExtractionStatusBadge = (record: ExtractionRecord) => {
    if (record.extractionStatus === 'completed') {
      return (
        <Badge variant="success" size="sm" dot>
          Completed
        </Badge>
      )
    }
    if (record.extractionStatus === 'failed') {
      return (
        <Badge variant="danger" size="sm" dot>
          Failed
        </Badge>
      )
    }
    if (record.extractionStatus === 'in_progress') {
      const active =
        !record.leaseExpiresAt ||
        Number.isNaN(Date.parse(record.leaseExpiresAt)) ||
        Date.parse(record.leaseExpiresAt) > nowMs
      return (
        <Badge variant={active ? 'purple' : 'warning'} size="sm" dot>
          {active ? 'In Progress' : 'Lease Expired'}
        </Badge>
      )
    }
    return (
      <Badge variant="neutral" size="sm" dot>
        Not Extracted
      </Badge>
    )
  }

  const usesClientMergePath = statusFilter === 'not_extracted' || sortBy === 'processed_at'
  const effectiveStatus = selectedContent?.extractionStatus ?? selectedRecord?.extractionStatus
  const effectiveLeaseActive = selectedContent
    ? isExtractionLeaseActive(selectedContent, nowMs)
    : selectedRecord?.extractionStatus === 'in_progress' &&
      (!selectedRecord.leaseExpiresAt || Date.parse(selectedRecord.leaseExpiresAt) > nowMs)
  const effectiveError = selectedContent?.errorMessage ?? selectedRecord?.errorMessage ?? null
  const extractedText = selectedContent?.extractedText ?? ''
  const { nodes: highlightedTextNodes, matchCount: textMatchCount } = renderHighlightedText(
    extractedText,
    textSearch
  )

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
              Extraction Studio
            </h1>
            <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm">
              {isFromDatabase ? 'Live Telemetry' : 'Preview'}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Monitor extraction state, inspect OCR output, and retry or reprocess documents in{' '}
            <span className="font-medium text-slate-700">
              {currentOrganization?.name || 'your workspace'}
            </span>
            .
          </p>
        </div>

        <Button
          variant="outline"
          size="md"
          leftIcon={RefreshCw}
          onClick={refreshAll}
          disabled={isLoadingList}
        >
          Refresh
        </Button>
      </div>

      {/* Organization Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500">Completed</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            {summaryCounts ? summaryCounts.completed : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Extracted text ready</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500">In Progress</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">
            {summaryCounts ? summaryCounts.inProgress : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Active or pending lease</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500">Failed</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">
            {summaryCounts ? summaryCounts.failed : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Needs retry or review</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500">Not Extracted</div>
          <div className="text-2xl font-bold text-slate-800 mt-1">
            {summaryCounts ? summaryCounts.notExtracted : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">No content row yet</div>
        </Card>
      </div>

      {/* Main Two-Pane Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Pane: Extraction Queue */}
        <Card className="lg:col-span-5 flex flex-col">
          <CardHeader className="space-y-3 pb-3 border-b border-slate-100">
            <div>
              <CardTitle className="text-base font-semibold text-slate-900">
                Extraction Queue
              </CardTitle>
              <CardDescription className="text-xs">
                {pagination.totalCount} matching{' '}
                {pagination.totalCount === 1 ? 'document' : 'documents'}
              </CardDescription>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search document name..."
                aria-label="Search extraction queue"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80">
              {STATUS_FILTERS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.value)
                    setPage(1)
                  }}
                  className={cn(
                    'px-2 py-1 rounded text-[11px] font-medium transition-colors',
                    statusFilter === opt.value
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={methodFilter}
                onChange={(e) => {
                  setMethodFilter(e.target.value as ExtractionMethod | 'all')
                  setPage(1)
                }}
                aria-label="Filter by extraction method"
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500"
              >
                {METHOD_FILTERS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={sortOption}
                onChange={(e) => {
                  setSortOption(e.target.value as SortOptionKey)
                  setPage(1)
                }}
                aria-label="Sort extraction queue"
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {usesClientMergePath && (
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Note: &ldquo;Not Extracted&rdquo; filter and &ldquo;Recently Processed&rdquo;
                  sort evaluate up to 1,000 recent workspace records.
                </span>
              </div>
            )}
          </CardHeader>

          <CardContent className="p-3 space-y-2">
            {isLoadingList ? (
              <div className="space-y-2">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : listError ? (
              <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2 text-center">
                <p>{listError}</p>
                <Button size="xs" variant="outline" onClick={refreshAll}>
                  Retry
                </Button>
              </div>
            ) : records.length === 0 ? (
              <EmptyState
                icon={ScanText}
                title="No matching records"
                description="Try clearing filters or upload a document in Documents."
                actionLabel={
                  statusFilter !== 'all' || methodFilter !== 'all' || debouncedSearch
                    ? 'Reset Filters'
                    : undefined
                }
                onAction={
                  statusFilter !== 'all' || methodFilter !== 'all' || debouncedSearch
                    ? () => {
                        setSearchInput('')
                        setDebouncedSearch('')
                        setStatusFilter('all')
                        setMethodFilter('all')
                        setPage(1)
                      }
                    : undefined
                }
              />
            ) : (
              <div className="space-y-1.5">
                {records.map((rec) => {
                  const selected = rec.documentId === selectedRecord?.documentId
                  return (
                    <button
                      key={rec.documentId}
                      type="button"
                      onClick={() => {
                        setSelectedRecordId(rec.documentId)
                        setActionError(null)
                        setExtractFeedback(null)
                      }}
                      className={cn(
                        'w-full p-3 rounded-xl border text-left transition-all space-y-1.5',
                        selected
                          ? 'bg-indigo-50/80 border-indigo-300 shadow-2xs'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {rec.documentName}
                        </div>
                        {getExtractionStatusBadge(rec)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <Badge variant="neutral" size="sm">
                          {rec.fileType}
                        </Badge>
                        <span>{rec.fileSizeFormatted}</span>
                        <span>•</span>
                        <span>{formatMethodLabel(rec.extractionMethod)}</span>
                        {rec.extractionStatus === 'completed' && rec.errorMessage && (
                          <Badge variant="warning" size="sm">
                            Reprocess Failed
                          </Badge>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            {/* Pagination */}
            {pagination.totalPages > 1 && (
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    leftIcon={ChevronLeft}
                    disabled={!pagination.hasPreviousPage || isLoadingList}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Prev
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    rightIcon={ChevronRight}
                    disabled={!pagination.hasNextPage || isLoadingList}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right Pane: Extraction Inspector */}
        <Card className="lg:col-span-7 flex flex-col min-h-[560px]">
          {!selectedRecord ? (
            <CardContent className="p-8 flex-1 flex items-center justify-center">
              <EmptyState
                icon={FileText}
                title="Select a document to inspect"
                description="Choose a document from the extraction queue to inspect its OCR method, telemetry, and extracted text."
              />
            </CardContent>
          ) : (
            <>
              <CardHeader className="pb-4 border-b border-slate-100 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle className="text-base font-semibold text-slate-900 truncate">
                        {selectedRecord.documentName}
                      </CardTitle>
                      {getExtractionStatusBadge(selectedRecord)}
                    </div>
                    <CardDescription className="text-xs mt-1">
                      {selectedRecord.fileType} • {selectedRecord.fileSizeFormatted} •{' '}
                      {selectedRecord.pages} {selectedRecord.pages === 1 ? 'page' : 'pages'} •
                      Uploaded {formatDateTime(selectedRecord.uploadedAt)}
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="xs"
                      variant="outline"
                      leftIcon={Eye}
                      onClick={() => void handleOpenPreview()}
                    >
                      Preview
                    </Button>
                    {selectedRecord.storagePath && (
                      <Button
                        size="xs"
                        variant="outline"
                        leftIcon={Download}
                        isLoading={isDownloadingFile}
                        onClick={() => void handleDownloadOriginal()}
                      >
                        File
                      </Button>
                    )}

                    {effectiveStatus === 'completed' ? (
                      <Button
                        size="xs"
                        variant="primary"
                        leftIcon={RotateCcw}
                        isLoading={isExtracting}
                        disabled={!canExtract || isExtracting || effectiveLeaseActive}
                        title={
                          canExtract
                            ? 'Force re-run extraction (preserves current text on failure)'
                            : 'Viewers have read-only access'
                        }
                        onClick={() => void handleRunExtraction(true)}
                      >
                        Force Re-extract
                      </Button>
                    ) : (
                      <Button
                        size="xs"
                        variant="primary"
                        leftIcon={Play}
                        isLoading={isExtracting}
                        disabled={!canExtract || isExtracting || effectiveLeaseActive}
                        title={
                          !canExtract
                            ? 'Viewers have read-only access'
                            : effectiveLeaseActive
                              ? 'Extraction lease is currently active'
                              : 'Run extraction'
                        }
                        onClick={() => void handleRunExtraction(false)}
                      >
                        {effectiveLeaseActive
                          ? 'In Progress'
                          : effectiveStatus === 'failed' ||
                              effectiveStatus === 'in_progress'
                            ? 'Retry Extraction'
                            : 'Extract Text'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Telemetry Grid (Latest 1:1 State) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] text-slate-400">Method</div>
                    <div className="text-xs font-semibold text-slate-800 mt-0.5">
                      {formatMethodLabel(
                        selectedContent?.extractionMethod ?? selectedRecord.extractionMethod
                      )}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] text-slate-400">Characters</div>
                    <div className="text-xs font-semibold text-slate-800 mt-0.5 font-mono">
                      {(
                        selectedContent?.characterCount ?? selectedRecord.characterCount
                      ).toLocaleString()}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] text-slate-400">Processed At</div>
                    <div className="text-xs font-semibold text-slate-800 mt-0.5 truncate">
                      {formatDateTime(
                        selectedContent?.processedAt ?? selectedRecord.processedAt
                      )}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] text-slate-400">Latest State Updated</div>
                    <div className="text-xs font-semibold text-slate-800 mt-0.5 truncate">
                      {formatDateTime(
                        selectedContent?.processedAt ?? selectedRecord.updatedAt
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3 h-3" />
                  <span>
                    Showing latest extraction state from <code>document_contents</code> (backend
                    enforces role &amp; lease safety).
                  </span>
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-5 space-y-3 flex-1 flex flex-col">
                {extractFeedback && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>{extractFeedback}</span>
                  </div>
                )}

                {(actionError || contentError || effectiveError) && (
                  <div
                    className={cn(
                      'p-2.5 rounded-lg border text-xs flex items-start gap-2',
                      effectiveStatus === 'completed' && extractedText
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    )}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      {effectiveStatus === 'completed' && extractedText && effectiveError
                        ? `Latest re-extraction failed (${effectiveError}). Previous extracted text is preserved below.`
                        : actionError || contentError || effectiveError}
                    </span>
                  </div>
                )}

                {/* Extracted Text Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={textSearch}
                      onChange={(e) => setTextSearch(e.target.value)}
                      placeholder="Find in extracted text..."
                      aria-label="Find in extracted text"
                      disabled={!extractedText}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  {textSearch.trim() && extractedText && (
                    <span
                      className={cn(
                        'text-[11px] font-medium',
                        textMatchCount === 0 ? 'text-rose-600' : 'text-slate-600'
                      )}
                    >
                      {textMatchCount} {textMatchCount === 1 ? 'match' : 'matches'}
                    </span>
                  )}
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      leftIcon={copiedText ? Check : Copy}
                      disabled={!extractedText}
                      onClick={() => void handleCopyText()}
                    >
                      {copiedText ? 'Copied' : 'Copy'}
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      leftIcon={Download}
                      disabled={!extractedText}
                      onClick={handleDownloadTxt}
                    >
                      .txt
                    </Button>
                  </div>
                </div>

                {/* Extracted Text Body */}
                {isLoadingContent ? (
                  <div className="flex items-center justify-center py-12 text-xs text-slate-500 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    <span>Loading extracted text...</span>
                  </div>
                ) : extractedText ? (
                  <div className="space-y-2 flex-1 flex flex-col">
                    {textSearch.trim() && textMatchCount === 0 && (
                      <div className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-600">
                        No matches found for &ldquo;{textSearch.trim()}&rdquo;.
                      </div>
                    )}
                    <pre className="flex-1 min-h-[280px] max-h-[460px] overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs text-slate-700 bg-slate-50 p-4 rounded-xl border border-slate-200/80 leading-relaxed">
                      {highlightedTextNodes}
                    </pre>
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center py-8">
                    <EmptyState
                      icon={ScanText}
                      title="No extracted text stored"
                      description={
                        effectiveStatus === 'in_progress'
                          ? effectiveLeaseActive
                            ? 'Extraction is currently running under an active processing lease.'
                            : 'Previous extraction lease expired. Click Retry Extraction above.'
                          : 'Click Extract Text above to parse or OCR this document.'
                      }
                    />
                  </div>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>

      {/* Reused Document Detail Modal */}
      <DocumentDetailModal
        document={previewDoc}
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        onDeleted={() => {
          setPreviewDoc(null)
          refreshAll()
        }}
        onExtracted={refreshAll}
      />
    </div>
  )
}
