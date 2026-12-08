import React, { useState, useEffect, useCallback } from 'react'
import {
  FileText,
  FileSpreadsheet,
  FileCode,
  Image as ImageIcon,
  Scan,
  Search,
  Upload,
  Eye,
  Download,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  RotateCcw,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '../ui/Table'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { UploadModal } from '../overview/UploadModal'
import { DocumentDetailModal } from '../overview/DocumentDetailModal'
import { useAuth, useOrganization } from '../../contexts'
import {
  documentService,
  type DocumentPaginationMeta,
  type DocumentSortField,
  type DocumentSortDirection,
} from '../../services/documentService'
import { cn } from '../../utils/cn'
import type { DocumentItem, DocumentStatus, NavigationTab } from '../../types'
import type { DocumentFileType, DocumentProcessingStatus } from '../../types/database'

interface DocumentsPageProps {
  orgId?: string
  refreshTrigger?: number
  onWorkspaceDataChanged?: () => void
  onNavigateTab: (tab: NavigationTab) => void
}

const PAGE_SIZE = 20

const STATUS_FILTER_OPTIONS: Array<{
  value: DocumentProcessingStatus | 'all'
  label: string
}> = [
  { value: 'all', label: 'All' },
  { value: 'processed', label: 'Processed' },
  { value: 'review_required', label: 'Needs Review' },
  { value: 'processing', label: 'Processing' },
  { value: 'failed', label: 'Failed' },
  { value: 'uploading', label: 'Uploading' },
]

const FILE_TYPE_OPTIONS: Array<{
  value: DocumentFileType | 'all'
  label: string
}> = [
  { value: 'all', label: 'All File Types' },
  { value: 'PDF', label: 'PDF' },
  { value: 'DOCX', label: 'DOCX' },
  { value: 'XLSX', label: 'XLSX' },
  { value: 'IMAGE', label: 'Image' },
  { value: 'SCAN', label: 'Scan' },
]

type SortOptionKey =
  | 'created_at:desc'
  | 'created_at:asc'
  | 'name:asc'
  | 'name:desc'
  | 'file_size_bytes:desc'
  | 'file_size_bytes:asc'
  | 'status:asc'

const SORT_OPTIONS: Array<{ value: SortOptionKey; label: string }> = [
  { value: 'created_at:desc', label: 'Newest First' },
  { value: 'created_at:asc', label: 'Oldest First' },
  { value: 'name:asc', label: 'Name (A–Z)' },
  { value: 'name:desc', label: 'Name (Z–A)' },
  { value: 'file_size_bytes:desc', label: 'Largest Size' },
  { value: 'file_size_bytes:asc', label: 'Smallest Size' },
  { value: 'status:asc', label: 'Status (A–Z)' },
]

const EMPTY_PAGINATION: DocumentPaginationMeta = {
  page: 1,
  pageSize: PAGE_SIZE,
  totalCount: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPreviousPage: false,
}

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  orgId: propOrgId,
  refreshTrigger = 0,
  onWorkspaceDataChanged,
  onNavigateTab,
}) => {
  const { user, isConfigured } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''

  // Filter, search, sort, and pagination state
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<DocumentProcessingStatus | 'all'>('all')
  const [fileTypeFilter, setFileTypeFilter] = useState<DocumentFileType | 'all'>('all')
  const [sortOption, setSortOption] = useState<SortOptionKey>('created_at:desc')
  const [page, setPage] = useState(1)

  // Catalog fetch state
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [pagination, setPagination] = useState<DocumentPaginationMeta>(EMPTY_PAGINATION)
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [localRefreshKey, setLocalRefreshKey] = useState(0)

  // Modals & row action state
  const [isUploadOpen, setIsUploadOpen] = useState(false)
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null)
  const [isDetailOpen, setIsDetailOpen] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)

  const canUpload =
    !isConfigured ||
    currentRole === 'owner' ||
    currentRole === 'admin' ||
    currentRole === 'analyst'

  const canDeleteDoc = (doc: DocumentItem) => {
    if (!isConfigured) return true
    if (currentRole === 'owner' || currentRole === 'admin') return true
    if (currentRole === 'analyst' && user?.id && doc.uploadedBy === user.id) return true
    return false
  }

  // Debounce search input (250ms) and reset to page 1
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const [sortBy, sortDir] = sortOption.split(':') as [DocumentSortField, DocumentSortDirection]

  // Fetch paginated documents from service layer
  useEffect(() => {
    let cancelled = false

    async function fetchCatalog() {
      if (isConfigured && !activeOrgId) {
        setDocuments([])
        setPagination(EMPTY_PAGINATION)
        setLoadError('Select an active organization to view documents.')
        setIsLoading(false)
        return
      }

      setIsLoading(true)
      setLoadError(null)

      const res = await documentService.listDocuments(activeOrgId, {
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        status: statusFilter,
        fileType: fileTypeFilter,
        sortBy,
        sortDir,
      })

      if (cancelled) return

      if (res.status === 'error') {
        setDocuments([])
        setPagination(res.data.pagination)
        setLoadError(res.error || 'Failed to load workspace documents.')
        setIsFromDatabase(false)
      } else {
        setDocuments(res.data.items)
        setPagination(res.data.pagination)
        setLoadError(null)
        setIsFromDatabase(res.isFromDatabase)
      }
      setIsLoading(false)
    }

    fetchCatalog()

    return () => {
      cancelled = true
    }
  }, [
    isConfigured,
    activeOrgId,
    page,
    debouncedSearch,
    statusFilter,
    fileTypeFilter,
    sortBy,
    sortDir,
    refreshTrigger,
    localRefreshKey,
  ])

  const triggerCatalogAndWorkspaceRefresh = useCallback(() => {
    setLocalRefreshKey((k) => k + 1)
    onWorkspaceDataChanged?.()
  }, [onWorkspaceDataChanged])

  const handleResetFilters = () => {
    setSearchInput('')
    setDebouncedSearch('')
    setStatusFilter('all')
    setFileTypeFilter('all')
    setSortOption('created_at:desc')
    setPage(1)
  }

  const hasActiveFilters =
    Boolean(debouncedSearch) || statusFilter !== 'all' || fileTypeFilter !== 'all'

  const handleQuickDownload = async (doc: DocumentItem) => {
    if (!doc.storagePath || downloadingId) return
    setActionError(null)
    setDownloadingId(doc.id)
    const res = await documentService.downloadDocument(doc.storagePath, doc.name)
    if (res.status !== 'success') {
      setActionError(res.error || `Failed to download "${doc.name}".`)
    }
    setDownloadingId(null)
  }

  const handleConfirmQuickDelete = async (doc: DocumentItem) => {
    if (!activeOrgId || deletingId) return
    setActionError(null)
    setDeletingId(doc.id)
    const res = await documentService.deleteDocument(doc.id, activeOrgId, doc.storagePath)
    setDeletingId(null)
    setConfirmDeleteId(null)

    if (res.status === 'success' && res.data) {
      setStatusBanner(`"${doc.name}" was permanently deleted from Storage and workspace catalog.`)
      // Step back a page if we deleted the last remaining item on a non-first page
      if (documents.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1))
      }
      triggerCatalogAndWorkspaceRefresh()
    } else {
      setActionError(res.error || `Failed to delete "${doc.name}".`)
    }
  }

  const handleDocumentDeletedFromModal = (deletedDoc: DocumentItem) => {
    setStatusBanner(
      `"${deletedDoc.name}" was permanently deleted from Storage and workspace catalog.`
    )
    if (documents.length === 1 && page > 1) {
      setPage((p) => Math.max(1, p - 1))
    }
    triggerCatalogAndWorkspaceRefresh()
  }

  const getFileIcon = (fileType: DocumentFileType) => {
    switch (fileType) {
      case 'PDF':
        return <FileText className="w-4 h-4 text-rose-500" />
      case 'DOCX':
        return <FileText className="w-4 h-4 text-blue-500" />
      case 'XLSX':
        return <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
      case 'IMAGE':
        return <ImageIcon className="w-4 h-4 text-indigo-500" />
      case 'SCAN':
        return <Scan className="w-4 h-4 text-amber-600" />
      default:
        return <FileCode className="w-4 h-4 text-slate-500" />
    }
  }

  const getFileTypeLabel = (fileType: DocumentFileType) => {
    switch (fileType) {
      case 'IMAGE':
        return 'Image'
      case 'SCAN':
        return 'Scan'
      default:
        return fileType
    }
  }

  const getStatusBadge = (status: DocumentStatus) => {
    if (statusFilter === 'uploading') {
      return (
        <Badge variant="info" size="sm" dot>
          Uploading
        </Badge>
      )
    }

    switch (status) {
      case 'processed':
        return (
          <Badge variant="success" size="sm" dot>
            Processed
          </Badge>
        )
      case 'processing':
        return (
          <Badge variant="purple" size="sm" dot>
            Processing
          </Badge>
        )
      case 'review_required':
        return (
          <Badge variant="warning" size="sm" dot>
            Needs Review
          </Badge>
        )
      case 'failed':
        return (
          <Badge variant="danger" size="sm" dot>
            Failed
          </Badge>
        )
    }
  }

  const rangeStart = pagination.totalCount === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1
  const rangeEnd = Math.min(pagination.page * pagination.pageSize, pagination.totalCount)

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Status Banner */}
      {statusBanner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-800">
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

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-1">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
              Documents
            </h1>
            <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm">
              {isFromDatabase ? 'Live Catalog' : 'Preview'}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Browse, filter, inspect, download, and manage all documents in{' '}
            <span className="font-medium text-slate-700">
              {currentOrganization?.name || 'your workspace'}
            </span>
            .
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            variant="outline"
            size="md"
            leftIcon={RefreshCw}
            onClick={() => setLocalRefreshKey((k) => k + 1)}
            disabled={isLoading}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="md"
            leftIcon={Upload}
            onClick={() => setIsUploadOpen(true)}
            disabled={!canUpload}
            title={
              canUpload
                ? 'Upload documents for AI extraction'
                : 'Viewers have read-only workspace access'
            }
            className="shadow-sm"
          >
            Upload Documents
          </Button>
        </div>
      </div>

      {/* Catalog Card */}
      <Card className="flex flex-col">
        <CardHeader className="space-y-4 pb-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-semibold text-slate-900">
                  Document Catalog
                </CardTitle>
                <span className="text-xs text-slate-400 font-medium">
                  ({pagination.totalCount} {pagination.totalCount === 1 ? 'document' : 'documents'})
                </span>
              </div>
              <CardDescription>
                Server-side filtered and paginated organization repository
              </CardDescription>
            </div>

            {/* Search, File Type & Sort Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search documents..."
                  aria-label="Search documents by name"
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all w-full sm:w-56"
                />
              </div>

              <select
                value={fileTypeFilter}
                onChange={(e) => {
                  setFileTypeFilter(e.target.value as DocumentFileType | 'all')
                  setPage(1)
                }}
                aria-label="Filter by file type"
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
              >
                {FILE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="relative flex items-center">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <select
                  value={sortOption}
                  onChange={(e) => {
                    setSortOption(e.target.value as SortOptionKey)
                    setPage(1)
                  }}
                  aria-label="Sort documents"
                  className="pl-7 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {hasActiveFilters && (
                <Button
                  size="xs"
                  variant="ghost"
                  leftIcon={RotateCcw}
                  onClick={handleResetFilters}
                >
                  Reset
                </Button>
              )}
            </div>
          </div>

          {/* Status Filter Pills */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80 w-fit">
            {STATUS_FILTER_OPTIONS.map((opt) => {
              const active = statusFilter === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.value)
                    setPage(1)
                  }}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                    active
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {actionError && (
            <div className="mx-4 mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-700">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span className="truncate">{actionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-rose-500 hover:text-rose-800 text-[11px] font-medium shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="p-6 space-y-3" aria-label="Loading documents">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-11 bg-slate-100 rounded-lg animate-pulse w-full" />
              ))}
            </div>
          ) : loadError ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-600">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-sm font-semibold text-slate-900">
                  Unable to load documents
                </h3>
                <p className="text-xs text-slate-500">{loadError}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                leftIcon={RefreshCw}
                onClick={() => setLocalRefreshKey((k) => k + 1)}
              >
                Retry
              </Button>
            </div>
          ) : documents.length === 0 ? (
            <div className="p-6">
              {hasActiveFilters ? (
                <EmptyState
                  title="No matching documents"
                  description="No documents in this workspace match your current search or filter criteria."
                  actionLabel="Reset Filters"
                  onAction={handleResetFilters}
                />
              ) : (
                <EmptyState
                  title="No Documents Uploaded Yet"
                  description="Upload contracts, financial spreadsheets, or scanned documents to start AI extraction."
                  actionLabel={canUpload ? 'Upload Documents' : undefined}
                  onAction={canUpload ? () => setIsUploadOpen(true) : undefined}
                />
              )}
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[38%]">Document Name</TableHead>
                    <TableHead>File Type</TableHead>
                    <TableHead>File Size</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Upload Date</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {documents.map((doc) => (
                    <TableRow key={doc.id} className="group">
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 flex items-center justify-center shrink-0">
                            {getFileIcon(doc.fileType)}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDoc(doc)
                                setIsDetailOpen(true)
                              }}
                              className="font-medium text-slate-900 hover:text-indigo-600 truncate block text-left transition-colors max-w-xs sm:max-w-md"
                              title={doc.name}
                            >
                              {doc.name}
                            </button>
                            <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                              <span>
                                {doc.pages} {doc.pages === 1 ? 'page' : 'pages'}
                              </span>
                              <span>•</span>
                              <span>{doc.extractedEntities} entities</span>
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <Badge variant="neutral" size="sm">
                          {getFileTypeLabel(doc.fileType)}
                        </Badge>
                      </TableCell>

                      <TableCell className="text-xs text-slate-600 whitespace-nowrap font-mono">
                        {doc.size}
                      </TableCell>

                      <TableCell>{getStatusBadge(doc.status)}</TableCell>

                      <TableCell className="hidden md:table-cell text-xs text-slate-500 whitespace-nowrap">
                        {doc.uploadedAt}
                      </TableCell>

                      <TableCell className="text-right">
                        {confirmDeleteId === doc.id ? (
                          <div className="flex items-center justify-end gap-1">
                            <span className="text-[11px] text-rose-600 font-medium mr-1">
                              Delete?
                            </span>
                            <Button
                              size="xs"
                              variant="destructive"
                              disabled={deletingId === doc.id}
                              onClick={() => handleConfirmQuickDelete(doc)}
                            >
                              {deletingId === doc.id ? 'Deleting...' : 'Yes'}
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={deletingId === doc.id}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              No
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setSelectedDoc(doc)
                                setIsDetailOpen(true)
                              }}
                              title="Inspect & Preview Document"
                            >
                              <Eye className="w-3.5 h-3.5 text-slate-600" />
                              <span className="hidden sm:inline text-xs ml-1">Inspect</span>
                            </Button>

                            {doc.storagePath && (
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={downloadingId === doc.id}
                                onClick={() => handleQuickDownload(doc)}
                                title="Download Original File"
                              >
                                {downloadingId === doc.id ? (
                                  <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5 text-slate-600" />
                                )}
                              </Button>
                            )}

                            {canDeleteDoc(doc) && (
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => setConfirmDeleteId(doc.id)}
                                title="Delete Document"
                                className="text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {/* Pagination Footer */}
              <div className="px-4 py-3 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/50 rounded-b-xl">
                <div className="text-xs text-slate-500">
                  Showing <span className="font-semibold text-slate-700">{rangeStart}</span>–
                  <span className="font-semibold text-slate-700">{rangeEnd}</span> of{' '}
                  <span className="font-semibold text-slate-700">{pagination.totalCount}</span>{' '}
                  documents
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    leftIcon={ChevronLeft}
                    disabled={!pagination.hasPreviousPage || isLoading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="text-xs font-medium text-slate-600 px-2">
                    Page {pagination.page} of {Math.max(1, pagination.totalPages)}
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    rightIcon={ChevronRight}
                    disabled={!pagination.hasNextPage || isLoading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Reused Upload Modal */}
      <UploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onAddDocument={() => {
          triggerCatalogAndWorkspaceRefresh()
        }}
        onUploadSuccess={triggerCatalogAndWorkspaceRefresh}
      />

      {/* Reused Document Detail Modal */}
      <DocumentDetailModal
        document={selectedDoc}
        isOpen={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        onOpenExtractionStudio={() => onNavigateTab('extraction-studio')}
        onDeleted={handleDocumentDeletedFromModal}
        onExtracted={triggerCatalogAndWorkspaceRefresh}
      />
    </div>
  )
}
