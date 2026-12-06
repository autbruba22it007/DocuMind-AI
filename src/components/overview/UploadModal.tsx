import React, { useState, useRef } from 'react'
import {
  Upload,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Scan,
  X,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Loader2,
  FolderOpen,
  ShieldAlert,
} from 'lucide-react'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { useAuth, useOrganization } from '../../contexts'
import {
  documentService,
  validateUploadFile,
  ALLOWED_UPLOAD_EXTENSIONS,
} from '../../services/documentService'
import { aiService } from '../../services/aiService'
import { formatBytes } from '../../services/mappers'
import type { DocumentItem } from '../../types'
import type { DocumentFileType } from '../../types/database'

interface UploadModalProps {
  isOpen: boolean
  onClose: () => void
  onAddDocument: (doc: DocumentItem) => void
  onUploadSuccess?: () => void
}

export interface StagedUploadFile {
  id: string
  file: File
  name: string
  sizeFormatted: string
  fileType: DocumentFileType
  status: 'queued' | 'uploading' | 'success' | 'error'
  error?: string
  uploadedDocumentId?: string
  extractionWarning?: string | null
  extractionStatus?: 'skipped' | 'extracting' | 'completed' | 'failed'
  extractionError?: string
}

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  onClose,
  onAddDocument,
  onUploadSuccess,
}) => {
  const { user } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()

  const [selectedCollection, setSelectedCollection] = useState('Legal & Contracts')
  const [enableOCR, setEnableOCR] = useState(true)
  const [enableAutoSchema, setEnableAutoSchema] = useState(true)
  const [dragActive, setDragActive] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [stagedFiles, setStagedFiles] = useState<StagedUploadFile[]>([])
  const [validationError, setValidationError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Verify caller has editor-level permissions consistent with storage RLS
  const isEditor =
    currentRole === 'owner' || currentRole === 'admin' || currentRole === 'analyst'

  const validateAndStageFiles = (files: FileList | File[]) => {
    setValidationError(null)
    const newStaged: StagedUploadFile[] = []
    const errors: string[] = []

    Array.from(files).forEach((file) => {
      const alreadyStaged = stagedFiles.some(
        (sf) => sf.file.name === file.name && sf.file.size === file.size
      )
      if (alreadyStaged) {
        return
      }

      const validation = validateUploadFile(file)
      if (!validation.valid || !validation.fileType) {
        errors.push(validation.error || `"${file.name}" cannot be uploaded.`)
        return
      }

      newStaged.push({
        id: `staged-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        file,
        name: file.name,
        sizeFormatted: formatBytes(file.size),
        fileType: validation.fileType,
        status: 'queued',
        extractionWarning: validation.extractionWarning,
      })
    })

    if (errors.length > 0) {
      setValidationError(errors.join(' '))
    }

    if (newStaged.length > 0) {
      setStagedFiles((prev) => [...prev, ...newStaged])
    }
  }

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isEditor || isUploading) return
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true)
    } else if (e.type === 'dragleave') {
      setDragActive(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    if (!isEditor || isUploading) return
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      validateAndStageFiles(e.dataTransfer.files)
    }
  }

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndStageFiles(e.target.files)
      // Reset input value so same file can be selected again if removed
      e.target.value = ''
    }
  }

  const handleRemoveStaged = (id: string) => {
    if (isUploading) return
    setStagedFiles((prev) => prev.filter((sf) => sf.id !== id))
    setValidationError(null)
  }

  const handleProcessUpload = async () => {
    if (!currentOrganization || !user) {
      setValidationError('Cannot upload: Active organization and user authentication required.')
      return
    }

    if (!isEditor) {
      setValidationError('Permission denied: Only Owners, Admins, and Analysts can upload documents.')
      return
    }

    const filesToUpload = stagedFiles.filter(
      (sf) => (sf.status === 'queued' || sf.status === 'error') && !sf.uploadedDocumentId
    )
    if (filesToUpload.length === 0) return

    setIsUploading(true)
    setValidationError(null)

    let successCount = 0
    let hasExtractionFailures = false

    for (const staged of filesToUpload) {
      // Mark file as actively uploading
      setStagedFiles((prev) =>
        prev.map((sf) => (sf.id === staged.id ? { ...sf, status: 'uploading', error: undefined } : sf))
      )

      try {
        const res = await documentService.uploadDocument(
          staged.file,
          currentOrganization.id,
          user.id,
          selectedCollection
        )

        if (res.status === 'success' && res.data) {
          successCount++
          let finalDoc = res.data
          let extractionStatus: StagedUploadFile['extractionStatus'] = enableOCR
            ? 'extracting'
            : 'skipped'
          let extractionError: string | undefined

          setStagedFiles((prev) =>
            prev.map((sf) =>
              sf.id === staged.id
                ? {
                    ...sf,
                    status: 'success',
                    uploadedDocumentId: res.data.id,
                    extractionStatus,
                    extractionError: undefined,
                  }
                : sf
            )
          )

          // Automatically trigger text extraction when OCR/extraction checkbox is enabled
          if (enableOCR) {
            const extractRes = await aiService.extractDocument(res.data.id, false)
            if (extractRes.status === 'success' && extractRes.data) {
              extractionStatus = 'completed'
              finalDoc = {
                ...res.data,
                status:
                  extractRes.data.status === 'processed' || extractRes.data.status === 'failed'
                    ? extractRes.data.status
                    : res.data.status,
                pages: extractRes.data.pages ?? res.data.pages,
              }
            } else {
              extractionStatus = 'failed'
              hasExtractionFailures = true
              extractionError =
                extractRes.error ||
                'Automatic text extraction did not complete. Open Document Details to check status or retry.'

              // Refresh authoritative backend status rather than blindly forcing 'failed'
              const refreshed = await documentService.getDocumentById(
                res.data.id,
                currentOrganization.id
              )
              if (refreshed.status === 'success' && refreshed.data) {
                finalDoc = refreshed.data
              }
            }
          }

          setStagedFiles((prev) =>
            prev.map((sf) =>
              sf.id === staged.id
                ? {
                    ...sf,
                    status: 'success',
                    uploadedDocumentId: res.data.id,
                    extractionStatus,
                    extractionError,
                  }
                : sf
            )
          )
          onAddDocument(finalDoc)
        } else {
          setStagedFiles((prev) =>
            prev.map((sf) =>
              sf.id === staged.id
                ? { ...sf, status: 'error', error: res.error || 'Upload failed.' }
                : sf
            )
          )
        }
      } catch (err) {
        setStagedFiles((prev) =>
          prev.map((sf) =>
            sf.id === staged.id
              ? {
                  ...sf,
                  status: 'error',
                  error: err instanceof Error ? err.message : 'Upload failed unexpectedly.',
                }
              : sf
          )
        )
      }
    }

    setIsUploading(false)

    // Trigger dashboard and metrics refresh if at least one file succeeded
    if (successCount > 0) {
      onUploadSuccess?.()
    }

    // Auto-close only when every file uploaded AND no automatic extraction failed
    if (successCount === filesToUpload.length && !hasExtractionFailures) {
      setTimeout(() => {
        setStagedFiles([])
        onClose()
      }, 900)
    }
  }

  const handleModalClose = () => {
    if (isUploading) return
    setStagedFiles([])
    setValidationError(null)
    onClose()
  }

  const getFileTypeIcon = (type: DocumentFileType) => {
    switch (type) {
      case 'PDF':
        return <FileText className="w-4 h-4 text-rose-500 shrink-0" />
      case 'DOCX':
        return <FileText className="w-4 h-4 text-blue-500 shrink-0" />
      case 'XLSX':
        return <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
      case 'SCAN':
        return <Scan className="w-4 h-4 text-amber-600 shrink-0" />
      case 'IMAGE':
        return <ImageIcon className="w-4 h-4 text-violet-500 shrink-0" />
    }
  }

  const queuedCount = stagedFiles.filter(
    (sf) => sf.status === 'queued' || sf.status === 'error'
  ).length

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleModalClose}
      title="Upload Documents to DocuMind"
      description="Ingest contracts, invoices, or scanned records for neural OCR and schema extraction."
      maxWidth="lg"
    >
      <div className="space-y-4">
        {/* Hidden Native File Input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ALLOWED_UPLOAD_EXTENSIONS.join(',')}
          onChange={handleFileInputChange}
          className="hidden"
          disabled={!isEditor || isUploading}
        />

        {/* Role Permission Alert if Viewer */}
        {!isEditor && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-800 animate-fade-in">
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
            <div>
              <span className="font-semibold">View-Only Access: </span>
              Your current role ({currentRole || 'Viewer'}) does not have upload permissions. Only
              Organization Owners, Admins, and Analysts can upload documents.
            </div>
          </div>
        )}

        {/* Validation Error Banner */}
        {validationError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-700 animate-fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
            <span className="leading-relaxed">{validationError}</span>
          </div>
        )}

        {/* Destination Collection Selector */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Destination Collection
          </label>
          <select
            value={selectedCollection}
            onChange={(e) => setSelectedCollection(e.target.value)}
            disabled={isUploading || !isEditor}
            className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 disabled:opacity-60"
          >
            <option value="Legal & Contracts">Legal & Contracts</option>
            <option value="Procurement & Finance">Procurement & Finance</option>
            <option value="Security & Compliance">Security & Compliance</option>
            <option value="Real Estate & Facilities">Real Estate & Facilities</option>
            <option value="Supply Chain & Logistics">Supply Chain & Logistics</option>
          </select>
        </div>

        {/* Drag & Drop Area */}
        <div
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
          onClick={() => {
            if (isEditor && !isUploading) {
              fileInputRef.current?.click()
            }
          }}
          className={`border-2 border-dashed rounded-xl p-6 text-center transition-all cursor-pointer ${
            !isEditor || isUploading
              ? 'opacity-60 cursor-not-allowed border-slate-200 bg-slate-50/50'
              : dragActive
                ? 'border-indigo-500 bg-indigo-50/60'
                : 'border-slate-200 bg-slate-50/50 hover:bg-slate-50 hover:border-slate-300'
          }`}
        >
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3 border border-indigo-100 shadow-xs">
            <Upload className="w-5 h-5" />
          </div>
          <h4 className="text-sm font-semibold text-slate-800">
            Drag and drop document files here
          </h4>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Supports PDF, DOCX, XLSX, scanned TIFF, PNG and JPEG up to 50 MB for Storage (text
            extraction supports up to 20 MB for PDF/DOCX/XLSX and 12 MB for PNG/JPEG/TIFF or
            scanned PDF OCR).
          </p>

          <div className="mt-3.5 flex items-center justify-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!isEditor || isUploading}
              onClick={(e) => {
                e.stopPropagation()
                fileInputRef.current?.click()
              }}
              leftIcon={FolderOpen}
            >
              Browse Files
            </Button>
          </div>
        </div>

        {/* Staged Files List */}
        {stagedFiles.length > 0 && (
          <div>
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
              <span>Selected Files ({stagedFiles.length})</span>
              {queuedCount > 0 && (
                <span className="text-indigo-600 font-medium normal-case">
                  {queuedCount} ready to upload
                </span>
              )}
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {stagedFiles.map((sf) => (
                <div
                  key={sf.id}
                  className="flex flex-col p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate min-w-0">
                      {getFileTypeIcon(sf.fileType)}
                      <span className="font-medium text-slate-800 truncate" title={sf.name}>
                        {sf.name}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        ({sf.sizeFormatted})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {sf.status === 'queued' && (
                        <Badge variant="neutral" size="sm">
                          Queued
                        </Badge>
                      )}
                      {sf.status === 'uploading' && (
                        <Badge variant="purple" size="sm" dot>
                          <Loader2 className="w-3 h-3 animate-spin mr-1 inline" />
                          Uploading
                        </Badge>
                      )}
                      {sf.status === 'success' && (
                        <>
                          <Badge variant="success" size="sm" dot>
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 mr-1 inline" />
                            Uploaded
                          </Badge>
                          {sf.extractionStatus === 'extracting' && (
                            <Badge variant="purple" size="sm">
                              <Loader2 className="w-3 h-3 animate-spin mr-1 inline" />
                              Extracting
                            </Badge>
                          )}
                          {sf.extractionStatus === 'completed' && (
                            <Badge variant="success" size="sm">
                              Extracted
                            </Badge>
                          )}
                          {sf.extractionStatus === 'failed' && (
                            <Badge variant="warning" size="sm">
                              Extraction Failed
                            </Badge>
                          )}
                        </>
                      )}
                      {sf.status === 'error' && (
                        <Badge variant="danger" size="sm" dot>
                          Failed
                        </Badge>
                      )}

                      {sf.status !== 'uploading' && sf.extractionStatus !== 'extracting' && (
                        <button
                          type="button"
                          onClick={() => handleRemoveStaged(sf.id)}
                          className="text-slate-400 hover:text-rose-600 transition-colors p-1 rounded"
                          aria-label="Remove staged file"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {sf.extractionWarning && !sf.extractionError && (
                    <div className="mt-1.5 text-[11px] text-amber-800 bg-amber-50/90 p-1.5 rounded border border-amber-200/80 flex items-start gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                      <span>{sf.extractionWarning}</span>
                    </div>
                  )}

                  {sf.extractionError && (
                    <div className="mt-1.5 text-[11px] text-amber-900 bg-amber-50 p-1.5 rounded border border-amber-200 flex items-start gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        File uploaded to Storage (ID: {sf.uploadedDocumentId?.slice(0, 8)}...), but
                        extraction did not succeed: {sf.extractionError} Open Document Details to
                        retry extraction without re-uploading.
                      </span>
                    </div>
                  )}

                  {sf.error && (
                    <div className="mt-1.5 text-[11px] text-rose-600 bg-rose-50/80 p-1.5 rounded border border-rose-200/60 flex items-start gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{sf.error}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pipeline Options Checkboxes */}
        <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80 space-y-2 text-xs">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={enableOCR}
              onChange={(e) => setEnableOCR(e.target.checked)}
              disabled={isUploading || !isEditor}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 border-slate-300"
            />
            <span className="text-slate-700 font-medium">
              Enable High-Density OCR & Handwriting Recognition
            </span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={enableAutoSchema}
              onChange={(e) => setEnableAutoSchema(e.target.checked)}
              disabled={isUploading || !isEditor}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 border-slate-300"
            />
            <span className="text-slate-700 font-medium">
              Auto-detect Document Schema & Trigger Extraction Workflow
            </span>
          </label>
        </div>

        {/* Modal Actions */}
        <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleModalClose}
            disabled={isUploading}
          >
            {stagedFiles.some((sf) => sf.status === 'success') ? 'Done' : 'Cancel'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            isLoading={isUploading}
            disabled={!isEditor || queuedCount === 0}
            onClick={handleProcessUpload}
            leftIcon={Sparkles}
          >
            {isUploading
              ? 'Uploading to Storage...'
              : queuedCount > 0
                ? `Upload to Workspace (${queuedCount})`
                : 'Upload to Workspace'}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
