import React, { useState, useEffect, useCallback } from 'react'
import {
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Scan,
  Download,
  Trash2,
  ExternalLink,
  AlertCircle,
  Loader2,
  RefreshCw,
  HardDrive,
  User,
  Calendar,
  FolderOpen,
  Layers,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { useAuth, useOrganization } from '../../contexts'
import {
  documentService,
  isExtractionLeaseActive,
  type DocumentContentRecord,
} from '../../services/documentService'
import { aiService } from '../../services/aiService'
import type { DocumentItem } from '../../types'

interface DocumentDetailModalProps {
  document: DocumentItem | null
  isOpen: boolean
  onClose: () => void
  onOpenExtractionStudio?: () => void
  onDeleted?: (deletedDoc: DocumentItem) => void
  onExtracted?: () => void
}

export const DocumentDetailModal: React.FC<DocumentDetailModalProps> = ({
  document,
  isOpen,
  onClose,
  onOpenExtractionStudio,
  onDeleted,
  onExtracted,
}) => {
  const { user } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()

  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [isDownloading, setIsDownloading] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const [docContent, setDocContent] = useState<DocumentContentRecord | null>(null)
  const [isLoadingContent, setIsLoadingContent] = useState(false)
  const [contentError, setContentError] = useState<string | null>(null)
  const [isExtracting, setIsExtracting] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const documentId = document?.id ?? null
  const orgId = currentOrganization?.id ?? null
  const storagePath = document?.storagePath ?? null
  const isPreviewableInBrowser =
    document?.fileType === 'PDF' || document?.fileType === 'IMAGE'

  const loadPreviewUrl = useCallback(async () => {
    if (!storagePath || !isPreviewableInBrowser) {
      setPreviewUrl(null)
      setPreviewError(null)
      setIsLoadingPreview(false)
      return
    }

    setIsLoadingPreview(true)
    setPreviewError(null)

    const res = await documentService.getSignedPreviewUrl(storagePath, 120)
    if (res.status === 'success' && res.data) {
      setPreviewUrl(res.data)
    } else {
      setPreviewUrl(null)
      setPreviewError(res.error || 'Unable to load preview.')
    }
    setIsLoadingPreview(false)
  }, [storagePath, isPreviewableInBrowser])

  useEffect(() => {
    if (!isOpen || !storagePath || !isPreviewableInBrowser) {
      return
    }

    let cancelled = false

    const timer = setTimeout(() => {
      if (cancelled) return
      setIsLoadingPreview(true)
      setPreviewError(null)
      setPreviewUrl(null)

      documentService.getSignedPreviewUrl(storagePath, 120).then((res) => {
        if (cancelled) return
        if (res.status === 'success' && res.data) {
          setPreviewUrl(res.data)
        } else {
          setPreviewUrl(null)
          setPreviewError(res.error || 'Unable to load preview.')
        }
        setIsLoadingPreview(false)
      })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [isOpen, storagePath, isPreviewableInBrowser])

  useEffect(() => {
    if (!isOpen || !documentId || !orgId) {
      return
    }

    let cancelled = false

    const timer = setTimeout(() => {
      if (cancelled) return
      setIsLoadingContent(true)
      setContentError(null)

      documentService.getDocumentContent(documentId, orgId).then((res) => {
        if (cancelled) return
        setNowMs(Date.now())
        if (res.status === 'error') {
          setContentError(res.error || 'Failed to load extracted text.')
          setDocContent(null)
        } else {
          setDocContent(res.data)
          setContentError(null)
        }
        setIsLoadingContent(false)
      })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [isOpen, documentId, orgId])

  const handleClose = () => {
    if (isDeleting || isExtracting) return
    setPreviewUrl(null)
    setPreviewError(null)
    setActionError(null)
    setShowDeleteConfirm(false)
    setDocContent(null)
    setContentError(null)
    onClose()
  }

  if (!document) return null

  const isEditor =
    currentRole === 'owner' || currentRole === 'admin' || currentRole === 'analyst'
  const isAdminOrOwner = currentRole === 'owner' || currentRole === 'admin'
  const isOwnAnalystUpload =
    currentRole === 'analyst' && Boolean(user?.id && document.uploadedBy === user.id)
  const canDelete = isAdminOrOwner || isOwnAnalystUpload

  const handleExtractText = async (forceReprocess: boolean) => {
    if (isExtracting || !orgId || !isEditor) return
    setIsExtracting(true)
    setContentError(null)
    setActionError(null)

    // Refresh document content/status before retrying so the UI reflects authoritative DB state.
    const latestRes = await documentService.getDocumentContent(document.id, orgId)
    setNowMs(Date.now())
    if (latestRes.status === 'error') {
      setContentError(latestRes.error || 'Failed to verify current extraction status.')
      setIsExtracting(false)
      return
    }

    const latestContent = latestRes.data
    setDocContent(latestContent)

    if (isExtractionLeaseActive(latestContent)) {
      setContentError('Extraction is currently in progress under an active processing lease.')
      setIsExtracting(false)
      return
    }

    const effectiveForce = latestContent
      ? latestContent.extractionStatus === 'completed'
      : forceReprocess

    const res = await aiService.extractDocument(document.id, effectiveForce)
    if (res.status !== 'success') {
      setContentError(res.error || 'Text extraction failed.')
    }

    const contentRes = await documentService.getDocumentContent(document.id, orgId)
    setNowMs(Date.now())
    if (contentRes.status !== 'error') {
      setDocContent(contentRes.data)
    }

    setIsExtracting(false)
    onExtracted?.()
  }

  const uploadedByDisplay = !document.uploadedBy
    ? 'Unknown'
    : document.uploadedBy === user?.id
      ? 'You'
      : `Member (${document.uploadedBy.slice(0, 8)}...)`

  const handleDownload = async () => {
    if (!document.storagePath) {
      setActionError('This document has no stored file path in Storage.')
      return
    }
    setIsDownloading(true)
    setActionError(null)
    const res = await documentService.downloadDocument(document.storagePath, document.name)
    if (res.status !== 'success') {
      setActionError(res.error || 'Failed to download document.')
    }
    setIsDownloading(false)
  }

  const handleConfirmDelete = async () => {
    if (isDeleting || !currentOrganization) return

    setIsDeleting(true)
    setActionError(null)

    const res = await documentService.deleteDocument(
      document.id,
      currentOrganization.id,
      document.storagePath
    )

    setIsDeleting(false)

    if (res.status === 'success' && res.data) {
      setShowDeleteConfirm(false)
      onDeleted?.(document)
      onClose()
    } else {
      setActionError(res.error || 'Failed to delete document.')
    }
  }

  const getFileIcon = () => {
    switch (document.fileType) {
      case 'PDF':
        return <FileText className="w-5 h-5 text-rose-500" />
      case 'DOCX':
        return <FileText className="w-5 h-5 text-blue-500" />
      case 'XLSX':
        return <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
      case 'SCAN':
        return <Scan className="w-5 h-5 text-amber-600" />
      case 'IMAGE':
        return <ImageIcon className="w-5 h-5 text-violet-500" />
    }
  }

  const getStatusBadge = () => {
    switch (document.status) {
      case 'processed':
        return (
          <Badge variant="success" size="md" dot>
            Processed
          </Badge>
        )
      case 'review_required':
        return (
          <Badge variant="warning" size="md" dot>
            Review Required
          </Badge>
        )
      case 'failed':
        return (
          <Badge variant="danger" size="md" dot>
            Failed
          </Badge>
        )
      default:
        return (
          <Badge variant="purple" size="md" dot>
            Processing
          </Badge>
        )
    }
  }

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleClose}
      title="Document Details & Preview"
      description="Verified file metadata, secure private Storage preview, and lifecycle actions"
      maxWidth="xl"
    >
      <div className="space-y-5">
        {/* Document Header Card */}
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 shadow-2xs">
              {getFileIcon()}
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-slate-900 leading-snug break-all">
                {document.name}
              </h4>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500">
                <span>{document.fileType}</span>
                <span>•</span>
                <span>{document.size}</span>
                <span>•</span>
                <span>
                  {document.pages} {document.pages === 1 ? 'Page' : 'Pages'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            {getStatusBadge()}
          </div>
        </div>

        {/* Action / Deletion Error Banner */}
        {actionError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-700 animate-fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
            <span className="leading-relaxed">{actionError}</span>
          </div>
        )}

        {/* Real Document Metadata Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
            <span className="text-[10px] text-slate-400 uppercase font-semibold flex items-center gap-1">
              <FolderOpen className="w-3 h-3" /> Collection
            </span>
            <span className="font-medium text-slate-800 mt-1 block truncate" title={document.collection}>
              {document.collection}
            </span>
          </div>

          <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
            <span className="text-[10px] text-slate-400 uppercase font-semibold flex items-center gap-1">
              <Calendar className="w-3 h-3" /> Uploaded
            </span>
            <span className="font-medium text-slate-800 mt-1 block truncate">
              {document.uploadedAt}
            </span>
          </div>

          <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
            <span className="text-[10px] text-slate-400 uppercase font-semibold flex items-center gap-1">
              <User className="w-3 h-3" /> Uploaded By
            </span>
            <span className="font-medium text-slate-800 mt-1 block truncate">
              {uploadedByDisplay}
            </span>
          </div>

          <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
            <span className="text-[10px] text-slate-400 uppercase font-semibold flex items-center gap-1">
              <Layers className="w-3 h-3" /> Pages / Size
            </span>
            <span className="font-medium text-slate-800 mt-1 block truncate">
              {document.pages} pg • {document.size}
            </span>
          </div>
        </div>

        {/* Storage Path Reference */}
        {document.storagePath && (
          <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 min-w-0 text-slate-600">
              <HardDrive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="font-semibold shrink-0">Private Storage:</span>
              <span className="font-mono text-slate-500 truncate" title={document.storagePath}>
                documents/{document.storagePath}
              </span>
            </div>
          </div>
        )}

        {/* Secure Document Preview Panel */}
        <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/70">
          <div className="px-3.5 py-2 bg-white border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Document Preview</span>
            {isPreviewableInBrowser && document.storagePath && (
              <div className="flex items-center gap-2">
                {previewUrl && (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium inline-flex items-center gap-1"
                  >
                    Open in tab
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={loadPreviewUrl}
                  disabled={isLoadingPreview}
                  className="text-[11px] text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 disabled:opacity-50"
                  title="Generate a fresh temporary preview URL"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingPreview ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            )}
          </div>

          <div className="p-3 min-h-[200px] flex items-center justify-center">
            {!document.storagePath ? (
              <div className="text-center py-6 space-y-1.5 text-xs text-slate-500">
                <AlertCircle className="w-5 h-5 text-slate-400 mx-auto" />
                <p className="font-medium text-slate-700">No stored file available</p>
                <p>This record does not reference a binary object in private Storage.</p>
              </div>
            ) : !isPreviewableInBrowser ? (
              <div className="text-center py-6 px-4 space-y-3 text-xs text-slate-600 max-w-sm">
                <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto">
                  {getFileIcon()}
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-800">
                    {document.fileType === 'SCAN'
                      ? 'TIFF preview is not natively supported in this browser'
                      : `Inline preview is not supported for ${document.fileType} files`}
                  </p>
                  <p className="text-slate-500">
                    Download the original file to inspect it securely on your device.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={handleDownload}
                  isLoading={isDownloading}
                  leftIcon={Download}
                >
                  Download {document.fileType}
                </Button>
              </div>
            ) : isLoadingPreview ? (
              <div className="flex flex-col items-center gap-2 py-10 text-xs text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
                <span>Generating temporary signed preview URL...</span>
              </div>
            ) : previewError ? (
              <div className="text-center py-6 px-4 space-y-2.5 text-xs text-rose-700">
                <AlertCircle className="w-5 h-5 text-rose-500 mx-auto" />
                <p className="font-medium">{previewError}</p>
                <Button variant="outline" size="xs" onClick={loadPreviewUrl} leftIcon={RefreshCw}>
                  Retry Preview
                </Button>
              </div>
            ) : previewUrl && document.fileType === 'PDF' ? (
              <iframe
                src={previewUrl}
                title={document.name}
                className="w-full h-80 rounded-lg border border-slate-200 bg-white"
              />
            ) : previewUrl && document.fileType === 'IMAGE' ? (
              <img
                src={previewUrl}
                alt={document.name}
                onError={() =>
                  setPreviewError('Preview URL expired or image failed to load. Click Refresh to retry.')
                }
                className="max-h-80 max-w-full rounded-lg object-contain border border-slate-200 bg-white"
              />
            ) : null}
          </div>
        </div>

        {/* Extracted Text Section */}
        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
          <div className="px-3.5 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Extracted Text</span>
              {docContent && (
                <>
                  <Badge
                    variant={
                      docContent.extractionStatus === 'completed'
                        ? 'success'
                        : docContent.extractionStatus === 'failed'
                          ? 'danger'
                          : isExtractionLeaseActive(docContent, nowMs)
                            ? 'purple'
                            : 'warning'
                    }
                    size="sm"
                  >
                    {docContent.extractionStatus === 'completed'
                      ? `${docContent.extractionMethod ?? 'extracted'} • ${docContent.characterCount.toLocaleString()} chars`
                      : docContent.extractionStatus === 'failed'
                        ? 'Extraction Failed'
                        : isExtractionLeaseActive(docContent, nowMs)
                          ? 'In Progress'
                          : 'Lease Expired'}
                  </Badge>
                  {docContent.extractionStatus === 'completed' &&
                    Boolean(docContent.errorMessage || (contentError && docContent.extractedText)) && (
                      <Badge variant="warning" size="sm">
                        Re-extraction Failed
                      </Badge>
                    )}
                </>
              )}
            </div>

            {isEditor && document.storagePath && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                isLoading={isExtracting}
                disabled={isDeleting || isExtractionLeaseActive(docContent, nowMs)}
                onClick={() =>
                  handleExtractText(docContent?.extractionStatus === 'completed')
                }
                leftIcon={Sparkles}
              >
                {isExtracting
                  ? 'Extracting...'
                  : docContent?.extractionStatus === 'completed'
                    ? docContent.errorMessage || (contentError && docContent.extractedText)
                      ? 'Retry Re-extraction'
                      : 'Re-extract'
                    : docContent?.extractionStatus === 'failed' ||
                        (docContent?.extractionStatus === 'in_progress' &&
                          !isExtractionLeaseActive(docContent, nowMs))
                      ? 'Retry Extraction'
                      : 'Extract Text'}
              </Button>
            )}
          </div>

          <div className="p-3 text-xs">
            {isLoadingContent ? (
              <div className="flex items-center gap-2 text-slate-500 py-3">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                <span>Loading extracted text...</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(contentError || docContent?.errorMessage) && (
                  <div
                    className={
                      docContent?.extractionStatus === 'completed' && docContent?.extractedText
                        ? 'p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-amber-900'
                        : 'p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2 text-rose-700'
                    }
                  >
                    <AlertCircle
                      className={
                        docContent?.extractionStatus === 'completed' && docContent?.extractedText
                          ? 'w-4 h-4 shrink-0 text-amber-600 mt-0.5'
                          : 'w-4 h-4 shrink-0 text-rose-500 mt-0.5'
                      }
                    />
                    <span>
                      {docContent?.extractionStatus === 'completed' && docContent?.extractedText
                        ? `Latest re-extraction attempt failed: ${contentError || docContent?.errorMessage} Previous extracted text is preserved below.`
                        : contentError || docContent?.errorMessage}
                    </span>
                  </div>
                )}

                {docContent?.extractedText ? (
                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-200/80 leading-relaxed">
                    {docContent.extractedText}
                  </pre>
                ) : !contentError && !docContent?.errorMessage ? (
                  <p className="text-slate-500 py-1">
                    {docContent?.extractionStatus === 'in_progress'
                      ? isExtractionLeaseActive(docContent, nowMs)
                        ? 'Text extraction is currently in progress.'
                        : 'Previous extraction lease expired before completion. Click "Retry Extraction" to retry.'
                      : 'No extracted text stored yet. Click "Extract Text" to parse or OCR this document.'}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Delete Confirmation Banner */}
        {showDeleteConfirm && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5 text-xs animate-fade-in">
            <div className="flex items-start gap-2.5 text-rose-900">
              <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <div>
                <p className="font-semibold">Permanently delete this document?</p>
                <p className="text-rose-700 mt-0.5">
                  This removes both the binary file from private Storage and its database metadata.
                  This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setShowDeleteConfirm(false)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="xs"
                isLoading={isDeleting}
                onClick={handleConfirmDelete}
                leftIcon={Trash2}
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </Button>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleClose} disabled={isDeleting}>
              Close
            </Button>

            {canDelete && !showDeleteConfirm && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowDeleteConfirm(true)}
                disabled={isDeleting}
                leftIcon={Trash2}
                className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
              >
                Delete
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {document.storagePath && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownload}
                isLoading={isDownloading}
                disabled={isDeleting}
                leftIcon={Download}
              >
                Download
              </Button>
            )}

            {onOpenExtractionStudio && (
              <Button
                variant="primary"
                size="sm"
                disabled={isDeleting}
                onClick={() => {
                  onClose()
                  onOpenExtractionStudio()
                }}
                rightIcon={ExternalLink}
              >
                Extraction Studio
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
