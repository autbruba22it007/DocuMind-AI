import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { SAMPLE_DOCUMENTS } from '../data/sampleData'
import { mapDocumentRowToItem, formatBytes } from './mappers'
import type { IDocumentService, ServiceResponse } from './types'
import type { DocumentItem } from '../types'
import type {
  DocumentFileType,
  DocumentProcessingStatus,
  ExtractionMethod,
  ExtractionStatus,
} from '../types/database'

export type DocumentSortField = 'created_at' | 'name' | 'file_size_bytes' | 'status'
export type DocumentSortDirection = 'asc' | 'desc'

export interface ListDocumentsOptions {
  page?: number
  pageSize?: number
  search?: string
  status?: DocumentProcessingStatus | 'all'
  fileType?: DocumentFileType | 'all'
  sortBy?: DocumentSortField
  sortDir?: DocumentSortDirection
}

export interface DocumentPaginationMeta {
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
  hasNextPage: boolean
  hasPreviousPage: boolean
}

export interface ListDocumentsResult {
  items: DocumentItem[]
  pagination: DocumentPaginationMeta
}

export type ExtractionRecordStatus = ExtractionStatus | 'not_extracted'
export type ExtractionStatusFilter = ExtractionRecordStatus | 'all'
export type ExtractionSortField = 'name' | 'created_at' | 'processed_at' | 'status'

export interface ExtractionRecord {
  documentId: string
  organizationId: string
  documentName: string
  fileType: DocumentFileType
  fileSizeBytes: number
  fileSizeFormatted: string
  pages: number
  documentStatus: DocumentProcessingStatus
  uploadedAt: string
  storagePath: string | null
  uploadedBy: string | null
  extractionStatus: ExtractionRecordStatus
  extractionMethod: ExtractionMethod | null
  characterCount: number
  errorMessage: string | null
  leaseExpiresAt: string | null
  processedAt: string | null
  updatedAt: string
}

export interface ExtractionListOptions {
  page?: number
  pageSize?: number
  search?: string
  extractionStatus?: ExtractionStatusFilter
  extractionMethod?: ExtractionMethod | 'all'
  sortBy?: ExtractionSortField
  sortDir?: DocumentSortDirection
}

export interface ExtractionListResult {
  items: ExtractionRecord[]
  pagination: DocumentPaginationMeta
}

const VALID_EXTRACTION_STATUSES: ReadonlySet<ExtractionRecordStatus> = new Set([
  'completed',
  'in_progress',
  'failed',
  'not_extracted',
])

const VALID_EXTRACTION_METHODS: ReadonlySet<ExtractionMethod> = new Set([
  'pdf_native',
  'docx_xml',
  'xlsx_sheet',
  'gemini_ocr',
  'tiff_ocr',
])

const VALID_EXTRACTION_SORT_FIELDS: ReadonlySet<ExtractionSortField> = new Set([
  'name',
  'created_at',
  'processed_at',
  'status',
])

interface DocumentTelemetryRow {
  id: string
  organization_id: string
  name: string
  file_type: DocumentFileType
  file_size_bytes: number
  pages: number
  status: DocumentProcessingStatus
  storage_path: string | null
  uploaded_by: string | null
  created_at: string
  updated_at: string
}

interface ContentTelemetryRow {
  document_id: string
  extraction_status: ExtractionStatus
  extraction_method: ExtractionMethod | null
  character_count: number
  error_message: string | null
  lease_expires_at: string | null
  processed_at: string | null
  updated_at: string
}

function mapToExtractionRecord(
  doc: DocumentTelemetryRow,
  content: ContentTelemetryRow | null
): ExtractionRecord {
  return {
    documentId: doc.id,
    organizationId: doc.organization_id,
    documentName: doc.name,
    fileType: doc.file_type,
    fileSizeBytes: doc.file_size_bytes,
    fileSizeFormatted: formatBytes(doc.file_size_bytes),
    pages: doc.pages,
    documentStatus: doc.status,
    uploadedAt: doc.created_at,
    storagePath: doc.storage_path,
    uploadedBy: doc.uploaded_by,
    extractionStatus: content ? content.extraction_status : 'not_extracted',
    extractionMethod: content?.extraction_method ?? null,
    characterCount: content?.character_count ?? 0,
    errorMessage: content?.error_message ?? null,
    leaseExpiresAt: content?.lease_expires_at ?? null,
    processedAt: content?.processed_at ?? null,
    updatedAt: content?.updated_at ?? doc.updated_at,
  }
}

const DEFAULT_LIST_PAGE_SIZE = 20
const MAX_LIST_PAGE_SIZE = 100

const VALID_DOCUMENT_STATUSES: ReadonlySet<DocumentProcessingStatus> = new Set([
  'uploading',
  'processing',
  'processed',
  'review_required',
  'failed',
])

const VALID_DOCUMENT_FILE_TYPES: ReadonlySet<DocumentFileType> = new Set([
  'PDF',
  'DOCX',
  'XLSX',
  'SCAN',
  'IMAGE',
])

const VALID_SORT_FIELDS: ReadonlySet<DocumentSortField> = new Set([
  'created_at',
  'name',
  'file_size_bytes',
  'status',
])

function buildPaginationMeta(
  page: number,
  pageSize: number,
  totalCount: number
): DocumentPaginationMeta {
  const safeTotal = Math.max(0, totalCount)
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / pageSize)
  return {
    page,
    pageSize,
    totalCount: safeTotal,
    totalPages,
    hasNextPage: totalPages > 0 && page < totalPages,
    hasPreviousPage: totalPages > 0 && page > 1,
  }
}

export interface DocumentContentRecord {
  documentId: string
  organizationId: string
  extractedText: string
  extractionStatus: 'in_progress' | 'completed' | 'failed'
  extractionMethod: string | null
  characterCount: number
  errorMessage: string | null
  leaseExpiresAt: string | null
  processedAt: string | null
}

export function isExtractionLeaseActive(
  docContent: DocumentContentRecord | null,
  nowMs: number = Date.now()
): boolean {
  if (!docContent || docContent.extractionStatus !== 'in_progress') {
    return false
  }
  if (!docContent.leaseExpiresAt) {
    return true
  }
  const expiresAtMs = Date.parse(docContent.leaseExpiresAt)
  if (Number.isNaN(expiresAtMs)) {
    return true
  }
  return expiresAtMs > nowMs
}

/**
 * Sanitizes a filename to comply with the 3-segment Storage path convention:
 * {organization_id}/{document_id}/{filename}
 * Requirements: 1-255 chars, no slashes, no '..', no control characters.
 */
export function sanitizeStorageFilename(rawFilename: string): string {
  // Replace slashes, backslashes and problematic characters with underscore
  let name = rawFilename.replace(/[/\\?%*:|"<>]/g, '_').trim()
  // Strip control characters (0x00-0x1F, 0x7F)
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\x00-\x1f\x7f]/g, '')
  // Prevent path traversal sequences
  name = name.replace(/\.{2,}/g, '.')
  // Fallback if empty or single dot
  if (!name || name === '.') {
    name = `document-${Date.now()}`
  }
  // Enforce maximum segment length of 255 characters
  if (name.length > 255) {
    const extIndex = name.lastIndexOf('.')
    if (extIndex > 0 && name.length - extIndex <= 10) {
      const ext = name.slice(extIndex)
      name = name.slice(0, 255 - ext.length) + ext
    } else {
      name = name.slice(0, 255)
    }
  }
  return name
}

export const MAX_STORAGE_FILE_BYTES = 52_428_800 // 50 MB (matches storage.buckets.file_size_limit)
export const MAX_NATIVE_EXTRACTION_BYTES = 20 * 1024 * 1024 // 20 MB (PDF/DOCX/XLSX native extraction)
export const MAX_OCR_EXTRACTION_BYTES = 12 * 1024 * 1024 // 12 MB (IMAGE, TIFF, and scanned PDF OCR fallback)

export const ALLOWED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.png',
  '.jpg',
  '.jpeg',
  '.tiff',
  '.tif',
] as const

const EXTENSION_TO_MIME_MAP: Record<string, readonly string[]> = {
  '.pdf': ['application/pdf', 'application/x-pdf'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/pjpeg'],
  '.tiff': ['image/tiff', 'image/x-tiff'],
  '.tif': ['image/tiff', 'image/x-tiff'],
}

const EXTENSION_TO_FILE_TYPE: Record<string, DocumentFileType> = {
  '.pdf': 'PDF',
  '.docx': 'DOCX',
  '.xlsx': 'XLSX',
  '.png': 'IMAGE',
  '.jpg': 'IMAGE',
  '.jpeg': 'IMAGE',
  '.tiff': 'SCAN',
  '.tif': 'SCAN',
}

function getLowercaseExtension(filename: string): string {
  const trimmed = filename.trim().toLowerCase()
  const dotIndex = trimmed.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === trimmed.length - 1) {
    return ''
  }
  return trimmed.slice(dotIndex)
}

function normalizeMimeType(rawMime: string): string {
  return (rawMime || '').trim().toLowerCase().split(';')[0].trim()
}

/**
 * Maps a file's extension and MIME type to public.document_file_type, or null if unsupported.
 * Empty browser MIME types are permitted only when the file has a recognized supported extension.
 */
export function resolveDocumentFileType(file: File): DocumentFileType | null {
  const ext = getLowercaseExtension(file.name)
  const expectedMimes = EXTENSION_TO_MIME_MAP[ext]
  if (!expectedMimes) {
    return null
  }

  const mime = normalizeMimeType(file.type)
  if (mime !== '' && !expectedMimes.includes(mime)) {
    return null
  }

  return EXTENSION_TO_FILE_TYPE[ext] ?? null
}

export interface UploadFileValidationResult {
  valid: boolean
  fileType: DocumentFileType | null
  error: string | null
  extractionWarning: string | null
}

/**
 * Validates file size, extension, and extension-to-MIME compatibility before upload,
 * and computes non-blocking warnings when a file exceeds extraction size limits.
 */
export function validateUploadFile(file: File): UploadFileValidationResult {
  if (file.size <= 0) {
    return {
      valid: false,
      fileType: null,
      error: `"${file.name}" is empty (0 bytes) and cannot be uploaded.`,
      extractionWarning: null,
    }
  }

  if (file.size > MAX_STORAGE_FILE_BYTES) {
    return {
      valid: false,
      fileType: null,
      error: `"${file.name}" exceeds the 50 MB Storage size limit.`,
      extractionWarning: null,
    }
  }

  const ext = getLowercaseExtension(file.name)
  const expectedMimes = EXTENSION_TO_MIME_MAP[ext]
  if (!expectedMimes) {
    return {
      valid: false,
      fileType: null,
      error: `"${file.name}" has an unsupported format. Allowed: PDF, DOCX, XLSX, PNG, JPEG, TIFF.`,
      extractionWarning: null,
    }
  }

  const mime = normalizeMimeType(file.type)
  if (mime !== '' && !expectedMimes.includes(mime)) {
    return {
      valid: false,
      fileType: null,
      error: `"${file.name}" has a MIME type (${mime}) that does not match its ${ext} extension.`,
      extractionWarning: null,
    }
  }

  const fileType = EXTENSION_TO_FILE_TYPE[ext]
  let extractionWarning: string | null = null

  if (fileType === 'IMAGE' || fileType === 'SCAN') {
    if (file.size > MAX_OCR_EXTRACTION_BYTES) {
      extractionWarning =
        'Exceeds the 12 MB OCR extraction limit. The file can be stored, but automatic text extraction will fail.'
    }
  } else if (fileType === 'PDF') {
    if (file.size > MAX_NATIVE_EXTRACTION_BYTES) {
      extractionWarning =
        'Exceeds the 20 MB PDF extraction limit. The file can be stored, but automatic text extraction will fail.'
    } else if (file.size > MAX_OCR_EXTRACTION_BYTES) {
      extractionWarning =
        'Between 12 MB and 20 MB: native PDF text extraction is supported, but scanned PDF OCR fallback is limited to 12 MB.'
    }
  } else if (file.size > MAX_NATIVE_EXTRACTION_BYTES) {
    extractionWarning =
      'Exceeds the 20 MB extraction limit. The file can be stored, but automatic text extraction will fail.'
  }

  return {
    valid: true,
    fileType,
    error: null,
    extractionWarning,
  }
}

class DocumentService implements IDocumentService {
  /**
   * Lists organization-scoped documents paired with extraction telemetry (without `extracted_text`).
   * Never falls back to sample data when Supabase is configured.
   */
  async listExtractionRecords(
    orgId: string,
    options: ExtractionListOptions = {}
  ): Promise<ServiceResponse<ExtractionListResult>> {
    const page =
      typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
        ? Math.floor(options.page)
        : 1

    const pageSize =
      typeof options.pageSize === 'number' &&
      Number.isFinite(options.pageSize) &&
      options.pageSize >= 1
        ? Math.min(MAX_LIST_PAGE_SIZE, Math.floor(options.pageSize))
        : DEFAULT_LIST_PAGE_SIZE

    const trimmedSearch = options.search?.trim() ?? ''
    const statusFilter: ExtractionRecordStatus | null =
      options.extractionStatus &&
      options.extractionStatus !== 'all' &&
      VALID_EXTRACTION_STATUSES.has(options.extractionStatus)
        ? options.extractionStatus
        : null
    const methodFilter: ExtractionMethod | null =
      options.extractionMethod &&
      options.extractionMethod !== 'all' &&
      VALID_EXTRACTION_METHODS.has(options.extractionMethod)
        ? options.extractionMethod
        : null
    const sortBy: ExtractionSortField =
      options.sortBy && VALID_EXTRACTION_SORT_FIELDS.has(options.sortBy)
        ? options.sortBy
        : 'created_at'
    const sortDir: DocumentSortDirection = options.sortDir === 'asc' ? 'asc' : 'desc'

    if (!isSupabaseConfigured || !supabase) {
      let records: ExtractionRecord[] = SAMPLE_DOCUMENTS.map((doc) => ({
        documentId: doc.id,
        organizationId: 'demo-org',
        documentName: doc.name,
        fileType: doc.fileType,
        fileSizeBytes: 1048576,
        fileSizeFormatted: doc.size,
        pages: doc.pages,
        documentStatus: doc.status,
        uploadedAt: doc.uploadedAt,
        storagePath: doc.storagePath ?? null,
        uploadedBy: doc.uploadedBy ?? null,
        extractionStatus:
          doc.status === 'processed' || doc.status === 'review_required'
            ? 'completed'
            : doc.status === 'failed'
              ? 'failed'
              : 'in_progress',
        extractionMethod: doc.fileType === 'PDF' ? 'pdf_native' : 'gemini_ocr',
        characterCount: doc.status === 'processed' ? 4200 : 0,
        errorMessage: doc.status === 'failed' ? 'Sample extraction error' : null,
        leaseExpiresAt: null,
        processedAt: doc.status === 'processed' ? new Date().toISOString() : null,
        updatedAt: new Date().toISOString(),
      }))

      if (trimmedSearch) {
        const lower = trimmedSearch.toLowerCase()
        records = records.filter((r) => r.documentName.toLowerCase().includes(lower))
      }
      if (statusFilter) {
        records = records.filter((r) => r.extractionStatus === statusFilter)
      }
      if (methodFilter) {
        records = records.filter((r) => r.extractionMethod === methodFilter)
      }
      const start = (page - 1) * pageSize
      const sliced = records.slice(start, start + pageSize)
      return {
        data: {
          items: sliced,
          pagination: buildPaginationMeta(page, pageSize, records.length),
        },
        status: sliced.length > 0 ? 'success' : 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedOrgId) {
      return {
        data: {
          items: [],
          pagination: buildPaginationMeta(page, pageSize, 0),
        },
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to list extraction records.',
      }
    }

    // Intersection of "not_extracted" with any extraction method is always empty
    if (statusFilter === 'not_extracted' && methodFilter) {
      return {
        data: {
          items: [],
          pagination: buildPaginationMeta(page, pageSize, 0),
        },
        status: 'empty',
        isFromDatabase: true,
        error: null,
      }
    }

    const from = (page - 1) * pageSize
    const to = from + pageSize - 1
    const docCols =
      'id, organization_id, name, file_type, file_size_bytes, pages, status, storage_path, uploaded_by, created_at, updated_at'
    const contentCols =
      'document_id, extraction_status, extraction_method, character_count, error_message, lease_expires_at, processed_at, updated_at'

    try {
      // Fast server-side single-query path when filtering/sorting on supported PostgREST columns
      const needsClientMerge = statusFilter === 'not_extracted' || sortBy === 'processed_at'

      if (!needsClientMerge) {
        const useInnerJoin = Boolean(statusFilter || methodFilter)
        const embedClause = useInnerJoin
          ? `document_contents!inner(${contentCols})`
          : `document_contents(${contentCols})`

        let query = supabase
          .from('documents')
          .select(`${docCols}, ${embedClause}`, { count: 'exact' })
          .eq('organization_id', normalizedOrgId)

        if (trimmedSearch) {
          const escaped = trimmedSearch.replace(/[%_\\]/g, '\\$&')
          query = query.ilike('name', `%${escaped}%`)
        }
        if (statusFilter) {
          query = query.eq('document_contents.extraction_status', statusFilter)
        }
        if (methodFilter) {
          query = query.eq('document_contents.extraction_method', methodFilter)
        }

        const { data, count, error } = await query
          .order(sortBy, { ascending: sortDir === 'asc' })
          .order('id', { ascending: false })
          .range(from, to)

        if (error) {
          return {
            data: {
              items: [],
              pagination: buildPaginationMeta(page, pageSize, 0),
            },
            status: 'error',
            isFromDatabase: false,
            error: `Failed to load extraction records: ${error.message}`,
          }
        }

        type JoinedRow = DocumentTelemetryRow & {
          document_contents: ContentTelemetryRow | ContentTelemetryRow[] | null
        }

        const rows = (data ?? []) as unknown as JoinedRow[]
        const items = rows.map((row) => {
          const embedded = Array.isArray(row.document_contents)
            ? row.document_contents[0] ?? null
            : row.document_contents ?? null
          return mapToExtractionRecord(row, embedded)
        })

        const totalCount = typeof count === 'number' ? count : items.length
        return {
          data: {
            items,
            pagination: buildPaginationMeta(page, pageSize, totalCount),
          },
          status: items.length > 0 ? 'success' : 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      // Two-query lightweight telemetry merge (no extracted_text, zero N+1) for
      // `not_extracted` filtering or sorting by `document_contents.processed_at`.
      let docsQuery = supabase
        .from('documents')
        .select(docCols)
        .eq('organization_id', normalizedOrgId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1000)

      if (trimmedSearch) {
        const escaped = trimmedSearch.replace(/[%_\\]/g, '\\$&')
        docsQuery = docsQuery.ilike('name', `%${escaped}%`)
      }

      const [docsRes, contentsRes] = await Promise.all([
        docsQuery,
        supabase
          .from('document_contents')
          .select(contentCols)
          .eq('organization_id', normalizedOrgId)
          .limit(1000),
      ])

      if (docsRes.error) {
        return {
          data: {
            items: [],
            pagination: buildPaginationMeta(page, pageSize, 0),
          },
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load documents: ${docsRes.error.message}`,
        }
      }

      if (contentsRes.error) {
        return {
          data: {
            items: [],
            pagination: buildPaginationMeta(page, pageSize, 0),
          },
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load extraction telemetry: ${contentsRes.error.message}`,
        }
      }

      const contentByDocId = new Map<string, ContentTelemetryRow>()
      for (const c of (contentsRes.data ?? []) as ContentTelemetryRow[]) {
        contentByDocId.set(c.document_id, c)
      }

      let merged = ((docsRes.data ?? []) as DocumentTelemetryRow[]).map((doc) =>
        mapToExtractionRecord(doc, contentByDocId.get(doc.id) ?? null)
      )

      if (statusFilter) {
        merged = merged.filter((r) => r.extractionStatus === statusFilter)
      }
      if (methodFilter) {
        merged = merged.filter((r) => r.extractionMethod === methodFilter)
      }

      merged.sort((a, b) => {
        let cmp = 0
        if (sortBy === 'processed_at') {
          const aTime = a.processedAt ? Date.parse(a.processedAt) : null
          const bTime = b.processedAt ? Date.parse(b.processedAt) : null
          if (aTime === null && bTime === null) cmp = 0
          else if (aTime === null) return 1
          else if (bTime === null) return -1
          else cmp = sortDir === 'asc' ? aTime - bTime : bTime - aTime
        } else if (sortBy === 'name') {
          cmp =
            sortDir === 'asc'
              ? a.documentName.localeCompare(b.documentName)
              : b.documentName.localeCompare(a.documentName)
        } else if (sortBy === 'status') {
          cmp =
            sortDir === 'asc'
              ? a.documentStatus.localeCompare(b.documentStatus)
              : b.documentStatus.localeCompare(a.documentStatus)
        } else {
          const aTime = Date.parse(a.uploadedAt)
          const bTime = Date.parse(b.uploadedAt)
          cmp = sortDir === 'asc' ? aTime - bTime : bTime - aTime
        }
        return cmp !== 0 ? cmp : b.documentId.localeCompare(a.documentId)
      })

      const totalCount = merged.length
      const pageItems = merged.slice(from, to + 1)

      return {
        data: {
          items: pageItems,
          pagination: buildPaginationMeta(page, pageSize, totalCount),
        },
        status: pageItems.length > 0 ? 'success' : 'empty',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: {
          items: [],
          pagination: buildPaginationMeta(page, pageSize, 0),
        },
        status: 'error',
        isFromDatabase: false,
        error:
          err instanceof Error ? err.message : 'Unexpected error while listing extraction records.',
      }
    }
  }

  /**
   * Lists organization-scoped documents with server-side filtering, sorting, and pagination.
   * Never falls back to SAMPLE_DOCUMENTS when Supabase is configured.
   */
  async listDocuments(
    orgId: string,
    options: ListDocumentsOptions = {}
  ): Promise<ServiceResponse<ListDocumentsResult>> {
    const page =
      typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
        ? Math.floor(options.page)
        : 1

    const pageSize =
      typeof options.pageSize === 'number' &&
      Number.isFinite(options.pageSize) &&
      options.pageSize >= 1
        ? Math.min(MAX_LIST_PAGE_SIZE, Math.floor(options.pageSize))
        : DEFAULT_LIST_PAGE_SIZE

    const trimmedSearch = options.search?.trim() ?? ''
    const statusFilter =
      options.status && options.status !== 'all' && VALID_DOCUMENT_STATUSES.has(options.status)
        ? options.status
        : null
    const fileTypeFilter =
      options.fileType &&
      options.fileType !== 'all' &&
      VALID_DOCUMENT_FILE_TYPES.has(options.fileType)
        ? options.fileType
        : null
    const sortBy: DocumentSortField =
      options.sortBy && VALID_SORT_FIELDS.has(options.sortBy) ? options.sortBy : 'created_at'
    const sortDir: DocumentSortDirection = options.sortDir === 'asc' ? 'asc' : 'desc'

    if (!isSupabaseConfigured || !supabase) {
      let filtered = [...SAMPLE_DOCUMENTS]
      if (trimmedSearch) {
        const lower = trimmedSearch.toLowerCase()
        filtered = filtered.filter(
          (doc) =>
            doc.name.toLowerCase().includes(lower) ||
            doc.collection.toLowerCase().includes(lower) ||
            doc.tags?.some((t) => t.toLowerCase().includes(lower))
        )
      }
      if (statusFilter) {
        const mappedStatus = statusFilter === 'uploading' ? 'processing' : statusFilter
        filtered = filtered.filter((doc) => doc.status === mappedStatus)
      }
      if (fileTypeFilter) {
        filtered = filtered.filter((doc) => doc.fileType === fileTypeFilter)
      }
      if (sortBy === 'name') {
        filtered.sort((a, b) =>
          sortDir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)
        )
      } else if (sortBy === 'status') {
        filtered.sort((a, b) =>
          sortDir === 'asc' ? a.status.localeCompare(b.status) : b.status.localeCompare(a.status)
        )
      }
      const totalCount = filtered.length
      const start = (page - 1) * pageSize
      const pageItems = filtered.slice(start, start + pageSize)
      return {
        data: {
          items: pageItems,
          pagination: buildPaginationMeta(page, pageSize, totalCount),
        },
        status: pageItems.length > 0 ? 'success' : 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedOrgId) {
      return {
        data: {
          items: [],
          pagination: buildPaginationMeta(page, pageSize, 0),
        },
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to list documents.',
      }
    }

    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    try {
      let query = supabase
        .from('documents')
        .select('*', { count: 'exact' })
        .eq('organization_id', normalizedOrgId)

      if (trimmedSearch) {
        const escaped = trimmedSearch.replace(/[%_\\]/g, '\\$&')
        query = query.ilike('name', `%${escaped}%`)
      }

      if (statusFilter) {
        query = query.eq('status', statusFilter)
      }

      if (fileTypeFilter) {
        query = query.eq('file_type', fileTypeFilter)
      }

      const { data, count, error } = await query
        .order(sortBy, { ascending: sortDir === 'asc' })
        .order('id', { ascending: false })
        .range(from, to)

      if (error) {
        return {
          data: {
            items: [],
            pagination: buildPaginationMeta(page, pageSize, 0),
          },
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load documents: ${error.message}`,
        }
      }

      const rows = data ?? []
      const totalCount = typeof count === 'number' ? count : rows.length
      const items = rows.map((row) => mapDocumentRowToItem(row))

      return {
        data: {
          items,
          pagination: buildPaginationMeta(page, pageSize, totalCount),
        },
        status: items.length > 0 ? 'success' : 'empty',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: {
          items: [],
          pagination: buildPaginationMeta(page, pageSize, 0),
        },
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error while listing documents.',
      }
    }
  }

  async getRecentDocuments(
    orgId?: string,
    limit = 10
  ): Promise<ServiceResponse<DocumentItem[]>> {
    // If Supabase is not configured, safely return mock data with illustrative flag
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: SAMPLE_DOCUMENTS.slice(0, limit),
        status: SAMPLE_DOCUMENTS.length > 0 ? 'success' : 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    try {
      let query = supabase
        .from('documents')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit)

      if (orgId) {
        query = query.eq('organization_id', orgId)
      }

      const { data, error } = await query

      if (error) {
        // Fall back gracefully to sample data on query error, noting the error
        return {
          data: SAMPLE_DOCUMENTS.slice(0, limit),
          status: 'error',
          isFromDatabase: false,
          error: `Database query failed: ${error.message}. Displaying fallback preview.`,
        }
      }

      if (!data || data.length === 0) {
        return {
          data: [],
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      const items = data.map((row) => mapDocumentRowToItem(row))

      return {
        data: items,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: SAMPLE_DOCUMENTS.slice(0, limit),
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unknown database error occurred.',
      }
    }
  }

  async getDocumentById(
    id: string,
    orgId?: string
  ): Promise<ServiceResponse<DocumentItem | null>> {
    if (!isSupabaseConfigured || !supabase) {
      const found = SAMPLE_DOCUMENTS.find((d) => d.id === id) || null
      return {
        data: found,
        status: found ? 'success' : 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    try {
      let query = supabase.from('documents').select('*').eq('id', id)
      if (orgId) {
        query = query.eq('organization_id', orgId)
      }

      const { data, error } = await query.maybeSingle()

      if (error) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: error.message,
        }
      }

      if (!data) {
        return {
          data: null,
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      return {
        data: mapDocumentRowToItem(data),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Database error',
      }
    }
  }

  async createDocument(
    doc: Partial<DocumentItem>,
    orgId?: string
  ): Promise<ServiceResponse<DocumentItem>> {
    const fallbackItem: DocumentItem = {
      id: doc.id || `doc-${Date.now()}`,
      name: doc.name || 'Untitled Document.pdf',
      size: doc.size || '1.0 MB',
      fileType: doc.fileType || 'PDF',
      collection: doc.collection || 'Legal & Contracts',
      uploadedAt: 'Just now',
      status: doc.status || 'processing',
      confidenceScore: doc.confidenceScore || 95.0,
      pages: doc.pages || 1,
      extractedEntities: doc.extractedEntities || 0,
      tags: doc.tags || [],
    }

    if (!isSupabaseConfigured || !supabase || !orgId) {
      return {
        data: fallbackItem,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    try {
      const { data, error } = await supabase
        .from('documents')
        .insert({
          organization_id: orgId,
          name: fallbackItem.name,
          file_type: fallbackItem.fileType,
          file_size_bytes: 1048576,
          pages: fallbackItem.pages,
          status: 'processing',
          confidence_score: fallbackItem.confidenceScore,
          extracted_entities_count: fallbackItem.extractedEntities,
          tags: fallbackItem.tags,
        })
        .select()
        .single()

      if (error) {
        return {
          data: fallbackItem,
          status: 'error',
          isFromDatabase: false,
          error: error.message,
        }
      }

      return {
        data: mapDocumentRowToItem(data, fallbackItem.collection),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: fallbackItem,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Creation error',
      }
    }
  }

  async uploadDocument(
    file: File,
    orgId: string,
    userId: string,
    collectionName = 'General'
  ): Promise<ServiceResponse<DocumentItem>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null as unknown as DocumentItem,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    if (!orgId || !userId) {
      return {
        data: null as unknown as DocumentItem,
        status: 'error',
        isFromDatabase: false,
        error: 'Security violation: Both organization ID and user ID are strictly required.',
      }
    }

    const validation = validateUploadFile(file)
    if (!validation.valid || !validation.fileType) {
      return {
        data: null as unknown as DocumentItem,
        status: 'error',
        isFromDatabase: false,
        error: validation.error || 'Unsupported file.',
      }
    }

    const documentId = crypto.randomUUID()
    const sanitizedFilename = sanitizeStorageFilename(file.name)
    const storagePath = `${orgId}/${documentId}/${sanitizedFilename}`
    const fileType = validation.fileType

    try {
      // Step 1: Pre-allocate document metadata in public.documents
      // This is strictly required before uploading to Supabase Storage, because
      // the Storage insert policy evaluates public.storage_doc_matches_org(name),
      // which verifies the document record exists in public.documents.
      const { data: insertedDoc, error: insertError } = await supabase
        .from('documents')
        .insert({
          id: documentId,
          organization_id: orgId,
          name: file.name,
          storage_path: storagePath,
          file_type: fileType,
          file_size_bytes: file.size,
          pages: 1,
          status: 'uploading',
          uploaded_by: userId,
          confidence_score: null,
          extracted_entities_count: 0,
          tags: ['Uploaded', collectionName],
        })
        .select()
        .single()

      if (insertError || !insertedDoc) {
        return {
          data: null as unknown as DocumentItem,
          status: 'error',
          isFromDatabase: false,
          error: insertError
            ? `Failed to register document metadata: ${insertError.message}`
            : 'Failed to create document record in database.',
        }
      }

      // Step 2: Upload actual binary File object to Supabase Storage bucket 'documents'
      const { error: storageError } = await supabase.storage
        .from('documents')
        .upload(storagePath, file, {
          contentType: file.type || undefined,
          upsert: false,
        })

      if (storageError) {
        // Attempt Storage cleanup if a partial object exists
        try {
          await supabase.storage.from('documents').remove([storagePath])
        } catch {
          // Best-effort cleanup
        }

        // Mark the metadata record as 'failed'
        const { error: failUpdateError } = await supabase
          .from('documents')
          .update({ status: 'failed' })
          .eq('id', documentId)
          .eq('organization_id', orgId)

        const failSuffix = failUpdateError
          ? ` (Failed to update status: ${failUpdateError.message})`
          : ''

        return {
          data: mapDocumentRowToItem(insertedDoc, collectionName),
          status: 'error',
          isFromDatabase: true,
          error: `Storage upload failed: ${storageError.message}.${failSuffix}`,
        }
      }

      // Step 3: On successful binary storage upload, transition status to 'processing'
      const { data: updatedDoc, error: statusError } = await supabase
        .from('documents')
        .update({ status: 'processing' })
        .eq('id', documentId)
        .eq('organization_id', orgId)
        .select()
        .single()

      if (statusError || !updatedDoc) {
        return {
          data: mapDocumentRowToItem(insertedDoc, collectionName),
          status: 'success',
          isFromDatabase: true,
          error: statusError
            ? `File uploaded, but status transition returned: ${statusError.message}`
            : null,
        }
      }

      // Step 4: Optional collection linkage if collection exists in database
      try {
        const { data: colRow } = await supabase
          .from('collections')
          .select('id')
          .eq('organization_id', orgId)
          .eq('name', collectionName)
          .maybeSingle()

        if (colRow) {
          await supabase.from('collection_documents').insert({
            organization_id: orgId,
            collection_id: colRow.id,
            document_id: documentId,
          })
        }
      } catch {
        // Non-blocking collection linkage
      }

      return {
        data: mapDocumentRowToItem(updatedDoc, collectionName),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null as unknown as DocumentItem,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected upload error occurred.',
      }
    }
  }

  async getDocumentContent(
    documentId: string,
    orgId: string
  ): Promise<ServiceResponse<DocumentContentRecord | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!documentId || !orgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Document ID and organization ID are required.',
      }
    }

    try {
      const { data, error } = await supabase
        .from('document_contents')
        .select(
          'document_id, organization_id, extracted_text, extraction_status, extraction_method, character_count, error_message, lease_expires_at, processed_at'
        )
        .eq('document_id', documentId)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (error) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: error.message,
        }
      }

      if (!data) {
        return {
          data: null,
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      return {
        data: {
          documentId: data.document_id,
          organizationId: data.organization_id,
          extractedText: data.extracted_text,
          extractionStatus: data.extraction_status,
          extractionMethod: data.extraction_method,
          characterCount: data.character_count,
          errorMessage: data.error_message,
          leaseExpiresAt: data.lease_expires_at ?? null,
          processedAt: data.processed_at,
        },
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to load extracted content.',
      }
    }
  }

  async searchDocuments(
    query: string,
    orgId: string,
    limit = 20
  ): Promise<ServiceResponse<DocumentItem[]>> {
    const trimmed = query.trim()

    if (!isSupabaseConfigured || !supabase) {
      const filtered = trimmed
        ? SAMPLE_DOCUMENTS.filter(
            (doc) =>
              doc.name.toLowerCase().includes(trimmed.toLowerCase()) ||
              doc.collection.toLowerCase().includes(trimmed.toLowerCase()) ||
              doc.tags?.some((t) => t.toLowerCase().includes(trimmed.toLowerCase()))
          ).slice(0, limit)
        : SAMPLE_DOCUMENTS.slice(0, limit)
      return {
        data: filtered,
        status: filtered.length > 0 ? 'success' : 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!orgId) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to search documents.',
      }
    }

    if (!trimmed) {
      return {
        data: [],
        status: 'empty',
        isFromDatabase: true,
        error: null,
      }
    }

    try {
      const escaped = trimmed.replace(/[%_\\]/g, '\\$&')
      const { data, error } = await supabase
        .from('documents')
        .select('*')
        .eq('organization_id', orgId)
        .ilike('name', `%${escaped}%`)
        .order('created_at', { ascending: false })
        .limit(limit)

      if (error) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Search failed: ${error.message}`,
        }
      }

      if (!data || data.length === 0) {
        return {
          data: [],
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      return {
        data: data.map((row) => mapDocumentRowToItem(row)),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error during document search.',
      }
    }
  }

  async getSignedPreviewUrl(
    storagePath: string,
    expiresIn = 120
  ): Promise<ServiceResponse<string | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Preview requires a configured Supabase Storage connection.',
      }
    }

    if (!storagePath || !storagePath.trim()) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'This document does not have an associated file in Storage.',
      }
    }

    try {
      const { data, error } = await supabase.storage
        .from('documents')
        .createSignedUrl(storagePath, expiresIn)

      if (error || !data?.signedUrl) {
        const msg = error?.message || 'Unable to generate temporary preview URL.'
        const isNotFound = msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('404')
        const isDenied =
          msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('unauthorized') ||
          msg.toLowerCase().includes('403')

        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: isNotFound
            ? 'File not found in Storage. It may have been removed.'
            : isDenied
              ? 'Permission denied: you do not have access to preview this file.'
              : `Preview unavailable: ${msg}`,
        }
      }

      return {
        data: data.signedUrl,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Failed to generate preview URL.',
      }
    }
  }

  async downloadDocument(
    storagePath: string,
    fileName: string
  ): Promise<ServiceResponse<boolean>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Download requires a configured Supabase Storage connection.',
      }
    }

    if (!storagePath || !storagePath.trim()) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'This document does not have an associated file in Storage.',
      }
    }

    let objectUrl: string | null = null
    try {
      const { data, error } = await supabase.storage.from('documents').download(storagePath)

      if (error || !data) {
        const msg = error?.message || 'File download failed.'
        const isNotFound = msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('404')
        const isDenied =
          msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('unauthorized') ||
          msg.toLowerCase().includes('403')

        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: isNotFound
            ? 'File not found in Storage. It may have been deleted.'
            : isDenied
              ? 'Permission denied: you do not have access to download this file.'
              : `Download failed: ${msg}`,
        }
      }

      objectUrl = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = fileName || 'document'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      return {
        data: true,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error downloading file.',
      }
    } finally {
      if (objectUrl) {
        const urlToRevoke = objectUrl
        setTimeout(() => URL.revokeObjectURL(urlToRevoke), 1000)
      }
    }
  }

  async deleteDocument(
    id: string,
    orgId?: string,
    storagePath?: string | null
  ): Promise<ServiceResponse<boolean>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: true,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    if (!id || !orgId) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Security violation: both document ID and organization ID are required for deletion.',
      }
    }

    try {
      // Step 1: Retrieve and validate the document record using id and orgId
      const { data: docRow, error: fetchError } = await supabase
        .from('documents')
        .select('id, storage_path')
        .eq('id', id)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (fetchError) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to verify document before deletion: ${fetchError.message}`,
        }
      }

      if (!docRow) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: 'Document not found in this organization or access denied.',
        }
      }

      const resolvedStoragePath = storagePath ?? docRow.storage_path

      // Step 2: If a storage path exists, remove the binary object from private Storage FIRST.
      // Stopping before DB deletion prevents orphaned binary files in Storage if RLS blocks removal.
      if (resolvedStoragePath) {
        const { data: removedObjects, error: storageError } = await supabase.storage
          .from('documents')
          .remove([resolvedStoragePath])

        if (storageError) {
          return {
            data: false,
            status: 'error',
            isFromDatabase: false,
            error: `Storage deletion failed: ${storageError.message}. Database record was preserved.`,
          }
        }

        // Supabase Storage returns an empty array when RLS silently filters the deletion
        if (!removedObjects || removedObjects.length === 0) {
          return {
            data: false,
            status: 'error',
            isFromDatabase: false,
            error:
              'Storage file could not be deleted (permission denied by Storage policy or file missing). Database record was preserved.',
          }
        }
      }

      // Step 3: Delete the database metadata record and verify a row was actually removed
      const { data: deletedRows, error: dbError } = await supabase
        .from('documents')
        .delete()
        .eq('id', id)
        .eq('organization_id', orgId)
        .select('id')

      if (dbError) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: `Partial failure: the file was removed from Storage, but database metadata deletion failed (${dbError.message}). Retry deletion or contact an administrator.`,
        }
      }

      if (!deletedRows || deletedRows.length === 0) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error:
            'Partial failure: the file was removed from Storage, but the database record could not be deleted (permission denied or already removed).',
        }
      }

      return {
        data: true,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error during document deletion.',
      }
    }
  }
}

export const documentService = new DocumentService()
