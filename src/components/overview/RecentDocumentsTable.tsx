import React, { useState } from 'react'
import {
  FileText,
  Search,
  Eye,
  Download,
  Trash2,
  AlertCircle,
  Loader2,
  FileSpreadsheet,
  FileCode,
  Scan,
} from 'lucide-react'
import type { DocumentItem, DocumentStatus } from '../../types'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '../ui/Table'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { useAuth, useOrganization } from '../../contexts'
import { documentService } from '../../services/documentService'
import { cn } from '../../utils/cn'

interface RecentDocumentsTableProps {
  documents: DocumentItem[]
  onViewDocument: (doc: DocumentItem) => void
  onUploadClick: () => void
  onDocumentDeleted?: (doc: DocumentItem) => void
  onViewAllClick?: () => void
  isLoading?: boolean
  isFromDatabase?: boolean
}

export const RecentDocumentsTable: React.FC<RecentDocumentsTableProps> = ({
  documents,
  onViewDocument,
  onUploadClick,
  onDocumentDeleted,
  onViewAllClick,
  isLoading = false,
  isFromDatabase = false,
}) => {
  const { user } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState<DocumentStatus | 'all'>('all')
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const canDeleteDoc = (doc: DocumentItem) => {
    if (currentRole === 'owner' || currentRole === 'admin') return true
    if (currentRole === 'analyst' && user?.id && doc.uploadedBy === user.id) return true
    return false
  }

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
    if (!currentOrganization?.id || deletingId) return
    setActionError(null)
    setDeletingId(doc.id)
    const res = await documentService.deleteDocument(doc.id, currentOrganization.id, doc.storagePath)
    setDeletingId(null)
    setConfirmDeleteId(null)

    if (res.status === 'success' && res.data) {
      onDocumentDeleted?.(doc)
    } else {
      setActionError(res.error || `Failed to delete "${doc.name}".`)
    }
  }

  const getFileIcon = (type: DocumentItem['fileType']) => {
    switch (type) {
      case 'PDF':
        return <FileText className="w-4 h-4 text-rose-500" />
      case 'DOCX':
        return <FileText className="w-4 h-4 text-blue-500" />
      case 'XLSX':
        return <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
      case 'SCAN':
        return <Scan className="w-4 h-4 text-amber-600" />
      default:
        return <FileCode className="w-4 h-4 text-slate-500" />
    }
  }

  const getStatusBadge = (status: DocumentStatus) => {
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
            Extracting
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

  const filteredDocs = documents.filter((doc) => {
    const matchesSearch =
      doc.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      doc.collection.toLowerCase().includes(searchTerm.toLowerCase()) ||
      doc.tags?.some((t) => t.toLowerCase().includes(searchTerm.toLowerCase()))

    const matchesStatus = statusFilter === 'all' || doc.status === statusFilter
    return matchesSearch && matchesStatus
  })

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle className="text-base font-semibold text-slate-900">
              Recent Documents
            </CardTitle>
            <span className="text-xs text-slate-400 font-medium">
              ({documents.length} cataloged)
            </span>
            <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm">
              {isFromDatabase ? 'Supabase' : 'Sample'}
            </Badge>
            {onViewAllClick && (
              <button
                type="button"
                onClick={onViewAllClick}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700 ml-1 transition-colors"
              >
                View all →
              </button>
            )}
          </div>
          <CardDescription>
            Ingested files, confidence scores, and schema extraction statuses
          </CardDescription>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Table Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter recent documents..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all w-44 sm:w-56"
            />
          </div>

          {/* Status Filter Buttons */}
          <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200/80 text-xs">
            <button
              onClick={() => setStatusFilter('all')}
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium transition-colors',
                statusFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              All
            </button>
            <button
              onClick={() => setStatusFilter('processed')}
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium transition-colors',
                statusFilter === 'processed'
                  ? 'bg-white text-emerald-800 shadow-2xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              Processed
            </button>
            <button
              onClick={() => setStatusFilter('review_required')}
              className={cn(
                'px-2 py-1 rounded text-[11px] font-medium transition-colors',
                statusFilter === 'review_required'
                  ? 'bg-white text-amber-800 shadow-2xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              Review
            </button>
          </div>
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
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-10 bg-slate-100 rounded-lg animate-pulse w-full"
              />
            ))}
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No documents found"
              description={
                searchTerm || statusFilter !== 'all'
                  ? 'Try adjusting your filters or search keywords.'
                  : 'Upload your first document batch to begin AI extraction.'
              }
              actionLabel={searchTerm ? 'Reset filters' : 'Upload Documents'}
              onAction={
                searchTerm
                  ? () => {
                      setSearchTerm('')
                      setStatusFilter('all')
                    }
                  : onUploadClick
              }
            />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[38%]">Document Name</TableHead>
                <TableHead>Collection</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Confidence</TableHead>
                <TableHead className="hidden md:table-cell">Uploaded</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDocs.map((doc) => (
                <TableRow key={doc.id} className="group">
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 flex items-center justify-center shrink-0">
                        {getFileIcon(doc.fileType)}
                      </div>
                      <div className="min-w-0">
                        <button
                          onClick={() => onViewDocument(doc)}
                          className="font-medium text-slate-900 hover:text-indigo-600 truncate block text-left transition-colors max-w-xs sm:max-w-md"
                          title={doc.name}
                        >
                          {doc.name}
                        </button>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{doc.size}</span>
                          <span>•</span>
                          <span>{doc.pages} {doc.pages === 1 ? 'page' : 'pages'}</span>
                          <span>•</span>
                          <span className="text-slate-500 font-medium">
                            {doc.extractedEntities} entities
                          </span>
                        </div>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell>
                    <span className="text-xs font-medium text-slate-700 bg-slate-100/80 px-2 py-1 rounded-md border border-slate-200/60 whitespace-nowrap">
                      {doc.collection}
                    </span>
                  </TableCell>

                  <TableCell>{getStatusBadge(doc.status)}</TableCell>

                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="w-16 bg-slate-100 rounded-full h-1.5 overflow-hidden">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            doc.confidenceScore >= 95
                              ? 'bg-emerald-500'
                              : doc.confidenceScore >= 85
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                          )}
                          style={{ width: `${doc.confidenceScore}%` }}
                        />
                      </div>
                      <span className="text-xs font-semibold text-slate-700 font-mono">
                        {doc.confidenceScore}%
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="hidden md:table-cell text-xs text-slate-500 whitespace-nowrap">
                    {doc.uploadedAt}
                  </TableCell>

                  <TableCell className="text-right">
                    {confirmDeleteId === doc.id ? (
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-[11px] text-rose-600 font-medium mr-1">Delete?</span>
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
                          onClick={() => onViewDocument(doc)}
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
        )}
      </CardContent>
    </Card>
  )
}
