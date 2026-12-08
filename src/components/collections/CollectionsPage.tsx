import React, { useState, useEffect } from 'react'
import {
  FolderTree,
  Plus,
  Search,
  Edit2,
  Trash2,
  ArrowLeft,
  FileText,
  FileSpreadsheet,
  FileCode,
  Image as ImageIcon,
  Scan,
  Eye,
  Unlink,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  CheckSquare,
  Square,
  Calendar,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '../ui/Table'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { EmptyState } from '../ui/EmptyState'
import { DocumentDetailModal } from '../overview/DocumentDetailModal'
import { useAuth, useOrganization } from '../../contexts'
import { collectionService } from '../../services/collectionService'
import { documentService } from '../../services/documentService'
import { cn } from '../../utils/cn'
import type { CollectionItem, DocumentItem, DocumentStatus, NavigationTab } from '../../types'
import type { DocumentFileType } from '../../types/database'

interface CollectionsPageProps {
  orgId?: string
  refreshTrigger?: number
  onWorkspaceDataChanged?: () => void
  onNavigateTab: (tab: NavigationTab) => void
}

const PRESET_COLORS = [
  '#4F46E5',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#64748B',
]

export const CollectionsPage: React.FC<CollectionsPageProps> = ({
  orgId: propOrgId,
  refreshTrigger = 0,
  onWorkspaceDataChanged,
  onNavigateTab,
}) => {
  const { user, isConfigured } = useAuth()
  const { currentOrganization, currentRole } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''

  // Collections list state
  const [collections, setCollections] = useState<CollectionItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [localRefreshKey, setLocalRefreshKey] = useState(0)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)

  // Detail view state
  const [activeCollection, setActiveCollection] = useState<CollectionItem | null>(null)
  const [collectionDocs, setCollectionDocs] = useState<DocumentItem[]>([])
  const [isLoadingDocs, setIsLoadingDocs] = useState(false)
  const [docsError, setDocsError] = useState<string | null>(null)
  const [detailSearch, setDetailSearch] = useState('')
  const [confirmRemoveDocId, setConfirmRemoveDocId] = useState<string | null>(null)
  const [removingDocId, setRemovingDocId] = useState<string | null>(null)
  const [detailActionError, setDetailActionError] = useState<string | null>(null)
  const [detailRefreshKey, setDetailRefreshKey] = useState(0)

  // Create / Rename modal state
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null)
  const [editingCollection, setEditingCollection] = useState<CollectionItem | null>(null)
  const [formName, setFormName] = useState('')
  const [formDescription, setFormDescription] = useState('')
  const [formColor, setFormColor] = useState(PRESET_COLORS[0])
  const [isSavingForm, setIsSavingForm] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Delete collection modal state
  const [deletingCollection, setDeletingCollection] = useState<CollectionItem | null>(null)
  const [isDeletingCollection, setIsDeletingCollection] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Add Documents modal state
  const [isAddDocsOpen, setIsAddDocsOpen] = useState(false)
  const [orgDocs, setOrgDocs] = useState<DocumentItem[]>([])
  const [orgDocsTotal, setOrgDocsTotal] = useState(0)
  const [isLoadingOrgDocs, setIsLoadingOrgDocs] = useState(false)
  const [orgDocsError, setOrgDocsError] = useState<string | null>(null)
  const [addDocsSearch, setAddDocsSearch] = useState('')
  const [selectedDocIdsToAdd, setSelectedDocIdsToAdd] = useState<string[]>([])
  const [isAddingDocs, setIsAddingDocs] = useState(false)
  const [addDocsError, setAddDocsError] = useState<string | null>(null)

  // Document detail preview modal
  const [inspectedDoc, setInspectedDoc] = useState<DocumentItem | null>(null)

  const canCreateCollection =
    !isConfigured ||
    currentRole === 'owner' ||
    currentRole === 'admin' ||
    currentRole === 'analyst'

  const canManageMembership =
    !isConfigured ||
    currentRole === 'owner' ||
    currentRole === 'admin' ||
    currentRole === 'analyst'

  const canManageCollection = (col: CollectionItem) => {
    if (!isConfigured) return true
    if (currentRole === 'owner' || currentRole === 'admin') return true
    if (currentRole === 'analyst' && user?.id && col.createdBy === user.id) return true
    return false
  }

  // Load collections for active organization
  useEffect(() => {
    let cancelled = false

    async function fetchCollections() {
      if (isConfigured && !activeOrgId) {
        setCollections([])
        setLoadError('Select an active organization to view collections.')
        setIsLoading(false)
        return
      }

      setIsLoading(true)
      setLoadError(null)

      const res = await collectionService.listCollections(activeOrgId)
      if (cancelled) return

      if (res.status === 'error') {
        setCollections([])
        setLoadError(res.error || 'Failed to load collections.')
        setIsFromDatabase(false)
      } else {
        setCollections(res.data)
        setLoadError(null)
        setIsFromDatabase(res.isFromDatabase)
        setActiveCollection((prev) => {
          if (!prev) return null
          return res.data.find((c) => c.id === prev.id) ?? prev
        })
      }
      setIsLoading(false)
    }

    fetchCollections()

    return () => {
      cancelled = true
    }
  }, [isConfigured, activeOrgId, refreshTrigger, localRefreshKey])

  // Load documents for the currently opened collection
  const activeCollectionId = activeCollection?.id ?? null
  useEffect(() => {
    if (!activeCollectionId || !activeOrgId) {
      return
    }

    let cancelled = false

    async function fetchCollectionDocs() {
      setIsLoadingDocs(true)
      setDocsError(null)
      const res = await collectionService.getCollectionDocuments(activeCollectionId!, activeOrgId)
      if (cancelled) return

      if (res.status === 'error') {
        setCollectionDocs([])
        setDocsError(res.error || 'Failed to load collection documents.')
      } else {
        setCollectionDocs(res.data)
        setDocsError(null)
      }
      setIsLoadingDocs(false)
    }

    fetchCollectionDocs()

    return () => {
      cancelled = true
    }
  }, [activeCollectionId, activeOrgId, refreshTrigger, detailRefreshKey])

  const openCreateModal = () => {
    setFormMode('create')
    setEditingCollection(null)
    setFormName('')
    setFormDescription('')
    setFormColor(PRESET_COLORS[0])
    setFormError(null)
  }

  const openEditModal = (col: CollectionItem) => {
    setFormMode('edit')
    setEditingCollection(col)
    setFormName(col.name)
    setFormDescription(col.description || '')
    setFormColor(col.color || PRESET_COLORS[0])
    setFormError(null)
  }

  const handleSaveCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSavingForm || !activeOrgId || !user?.id) return

    setFormError(null)
    setIsSavingForm(true)

    if (formMode === 'create') {
      const res = await collectionService.createCollection(activeOrgId, user.id, {
        name: formName,
        description: formDescription,
        color: formColor,
      })
      setIsSavingForm(false)

      if (res.status === 'success' && res.data) {
        setFormMode(null)
        setStatusBanner(`Collection "${res.data.name}" created.`)
        setLocalRefreshKey((k) => k + 1)
      } else {
        setFormError(res.error || 'Failed to create collection.')
      }
    } else if (formMode === 'edit' && editingCollection) {
      const res = await collectionService.updateCollection(editingCollection.id, activeOrgId, {
        name: formName,
        description: formDescription,
        color: formColor,
      })
      setIsSavingForm(false)

      if (res.status === 'success' && res.data) {
        setFormMode(null)
        setEditingCollection(null)
        if (activeCollection?.id === res.data.id) {
          setActiveCollection(res.data)
        }
        setStatusBanner(`Collection "${res.data.name}" updated.`)
        setLocalRefreshKey((k) => k + 1)
      } else {
        setFormError(res.error || 'Failed to update collection.')
      }
    } else {
      setIsSavingForm(false)
    }
  }

  const handleConfirmDeleteCollection = async () => {
    if (!deletingCollection || !activeOrgId || isDeletingCollection) return
    setDeleteError(null)
    setIsDeletingCollection(true)

    const res = await collectionService.deleteCollection(deletingCollection.id, activeOrgId)
    setIsDeletingCollection(false)

    if (res.status === 'success' && res.data) {
      const deletedName = deletingCollection.name
      if (activeCollection?.id === deletingCollection.id) {
        setActiveCollection(null)
        setCollectionDocs([])
      }
      setDeletingCollection(null)
      setStatusBanner(`Collection "${deletedName}" deleted. All documents remain in your workspace.`)
      setLocalRefreshKey((k) => k + 1)
    } else {
      setDeleteError(res.error || 'Failed to delete collection.')
    }
  }

  const handleOpenAddDocsModal = async () => {
    if (!activeOrgId) return
    setIsAddDocsOpen(true)
    setSelectedDocIdsToAdd([])
    setAddDocsSearch('')
    setAddDocsError(null)
    setOrgDocsError(null)
    setIsLoadingOrgDocs(true)

    const res = await documentService.listDocuments(activeOrgId, {
      page: 1,
      pageSize: 100,
      sortBy: 'created_at',
      sortDir: 'desc',
    })

    setIsLoadingOrgDocs(false)
    if (res.status === 'error') {
      setOrgDocs([])
      setOrgDocsTotal(0)
      setOrgDocsError(res.error || 'Failed to load workspace documents.')
    } else {
      setOrgDocs(res.data.items)
      setOrgDocsTotal(res.data.pagination.totalCount)
    }
  }

  const handleAddSelectedDocuments = async () => {
    if (!activeCollection || !activeOrgId || selectedDocIdsToAdd.length === 0 || isAddingDocs) return
    setAddDocsError(null)
    setIsAddingDocs(true)

    const res = await collectionService.addDocumentsToCollection(
      activeCollection.id,
      activeOrgId,
      selectedDocIdsToAdd
    )
    setIsAddingDocs(false)

    if (res.status === 'success' && res.data) {
      setIsAddDocsOpen(false)
      setStatusBanner(
        res.data.addedCount > 0
          ? `Added ${res.data.addedCount} document${res.data.addedCount === 1 ? '' : 's'} to "${activeCollection.name}".`
          : 'Selected documents are already in this collection.'
      )
      setDetailRefreshKey((k) => k + 1)
      setLocalRefreshKey((k) => k + 1)
    } else {
      setAddDocsError(res.error || 'Failed to add documents to collection.')
    }
  }

  const handleRemoveDocumentFromCollection = async (doc: DocumentItem) => {
    if (!activeCollection || !activeOrgId || removingDocId) return
    setDetailActionError(null)
    setRemovingDocId(doc.id)

    const res = await collectionService.removeDocumentFromCollection(
      activeCollection.id,
      activeOrgId,
      doc.id
    )
    setRemovingDocId(null)
    setConfirmRemoveDocId(null)

    if (res.status === 'success' && res.data) {
      setStatusBanner(`Removed "${doc.name}" from "${activeCollection.name}". Original document was kept.`)
      setDetailRefreshKey((k) => k + 1)
      setLocalRefreshKey((k) => k + 1)
    } else {
      setDetailActionError(res.error || `Failed to remove "${doc.name}" from collection.`)
    }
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

  const existingCollectionDocIds = new Set(collectionDocs.map((d) => d.id))

  const filteredCollections = collections.filter((col) => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    return (
      col.name.toLowerCase().includes(q) ||
      (col.description ?? '').toLowerCase().includes(q)
    )
  })

  const filteredCollectionDocs = collectionDocs.filter((doc) =>
    detailSearch.trim()
      ? doc.name.toLowerCase().includes(detailSearch.trim().toLowerCase())
      : true
  )

  const filteredOrgDocs = orgDocs.filter((doc) =>
    addDocsSearch.trim()
      ? doc.name.toLowerCase().includes(addDocsSearch.trim().toLowerCase())
      : true
  )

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

      {activeCollection ? (
        /* =====================================================================
           COLLECTION DETAIL VIEW
           ===================================================================== */
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveCollection(null)
                  setDetailSearch('')
                  setConfirmRemoveDocId(null)
                  setDetailActionError(null)
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Collections</span>
              </button>

              <div className="flex items-center gap-2.5 flex-wrap">
                <span
                  className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
                  style={{ backgroundColor: activeCollection.color || PRESET_COLORS[0] }}
                />
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  {activeCollection.name}
                </h1>
                <Badge variant="neutral" size="sm">
                  {isLoadingDocs
                    ? '...'
                    : `${collectionDocs.length} ${collectionDocs.length === 1 ? 'document' : 'documents'}`}
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-slate-500">
                {activeCollection.description || 'No description provided for this collection.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManageCollection(activeCollection) && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={Edit2}
                    onClick={() => openEditModal(activeCollection)}
                  >
                    Rename
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={Trash2}
                    onClick={() => {
                      setDeleteError(null)
                      setDeletingCollection(activeCollection)
                    }}
                    className="text-rose-600 hover:text-rose-700 hover:border-rose-300"
                  >
                    Delete
                  </Button>
                </>
              )}
              <Button
                variant="primary"
                size="sm"
                leftIcon={Plus}
                disabled={!canManageMembership}
                onClick={() => void handleOpenAddDocsModal()}
                title={
                  canManageMembership
                    ? 'Add existing workspace documents to this collection'
                    : 'Viewers have read-only access'
                }
              >
                Add Documents
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4">
              <div>
                <CardTitle className="text-base font-semibold text-slate-900">
                  Collection Documents
                </CardTitle>
                <CardDescription>
                  Documents linked to this collection (removing here preserves the original file)
                </CardDescription>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    placeholder="Search in collection..."
                    aria-label="Search documents in collection"
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white w-52 sm:w-60"
                  />
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setDetailRefreshKey((k) => k + 1)}
                  disabled={isLoadingDocs}
                  title="Refresh collection documents"
                >
                  <RefreshCw className={cn('w-3.5 h-3.5', isLoadingDocs && 'animate-spin')} />
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {detailActionError && (
                <div className="mx-4 mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-700">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                    <span className="truncate">{detailActionError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailActionError(null)}
                    className="text-rose-600 hover:text-rose-900 font-medium shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {isLoadingDocs ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-11 bg-slate-100 rounded-lg animate-pulse w-full" />
                  ))}
                </div>
              ) : docsError ? (
                <div className="p-8 text-center space-y-3">
                  <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
                  <p className="text-xs text-slate-600">{docsError}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={RefreshCw}
                    onClick={() => setDetailRefreshKey((k) => k + 1)}
                  >
                    Retry
                  </Button>
                </div>
              ) : filteredCollectionDocs.length === 0 ? (
                <div className="p-6">
                  {detailSearch.trim() ? (
                    <EmptyState
                      title="No matching documents"
                      description={`No documents in "${activeCollection.name}" match "${detailSearch}".`}
                      actionLabel="Clear Search"
                      onAction={() => setDetailSearch('')}
                    />
                  ) : (
                    <EmptyState
                      title="No documents in this collection yet"
                      description="Add existing documents from your workspace without duplicating files."
                      actionLabel={canManageMembership ? 'Add Documents' : undefined}
                      onAction={
                        canManageMembership ? () => void handleOpenAddDocsModal() : undefined
                      }
                    />
                  )}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[42%]">Document Name</TableHead>
                      <TableHead>File Type</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden md:table-cell">Uploaded</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredCollectionDocs.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 flex items-center justify-center shrink-0">
                              {getFileIcon(doc.fileType)}
                            </div>
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setInspectedDoc(doc)}
                                className="font-medium text-slate-900 hover:text-indigo-600 truncate block text-left max-w-xs sm:max-w-md"
                                title={doc.name}
                              >
                                {doc.name}
                              </button>
                              <div className="text-[11px] text-slate-400 mt-0.5">{doc.size}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="neutral" size="sm">
                            {doc.fileType}
                          </Badge>
                        </TableCell>
                        <TableCell>{getStatusBadge(doc.status)}</TableCell>
                        <TableCell className="hidden md:table-cell text-xs text-slate-500 whitespace-nowrap">
                          {doc.uploadedAt}
                        </TableCell>
                        <TableCell className="text-right">
                          {confirmRemoveDocId === doc.id ? (
                            <div className="flex items-center justify-end gap-1">
                              <span className="text-[11px] text-amber-700 font-medium mr-1">
                                Remove?
                              </span>
                              <Button
                                size="xs"
                                variant="destructive"
                                disabled={removingDocId === doc.id}
                                onClick={() => void handleRemoveDocumentFromCollection(doc)}
                              >
                                {removingDocId === doc.id ? 'Removing...' : 'Yes'}
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={removingDocId === doc.id}
                                onClick={() => setConfirmRemoveDocId(null)}
                              >
                                No
                              </Button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => setInspectedDoc(doc)}
                                title="Inspect & Preview Document"
                              >
                                <Eye className="w-3.5 h-3.5 text-slate-600" />
                                <span className="hidden sm:inline text-xs ml-1">Inspect</span>
                              </Button>
                              {canManageMembership && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => setConfirmRemoveDocId(doc.id)}
                                  title="Remove from collection (keeps original document)"
                                  className="text-slate-400 hover:text-rose-600"
                                >
                                  <Unlink className="w-3.5 h-3.5" />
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
        </div>
      ) : (
        /* =====================================================================
           COLLECTIONS OVERVIEW VIEW
           ===================================================================== */
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 mb-1">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
                  Collections
                </h1>
                <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm">
                  {isFromDatabase ? 'Live Workspace' : 'Preview'}
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-slate-500">
                Organize documents across logical folders in{' '}
                <span className="font-medium text-slate-700">
                  {currentOrganization?.name || 'your workspace'}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search collections..."
                  aria-label="Search collections"
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 w-48 sm:w-56"
                />
              </div>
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
                leftIcon={Plus}
                onClick={openCreateModal}
                disabled={!canCreateCollection}
                title={
                  canCreateCollection
                    ? 'Create a new collection'
                    : 'Viewers have read-only workspace access'
                }
              >
                New Collection
              </Button>
            </div>
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-44 bg-slate-100 rounded-xl animate-pulse border border-slate-200/70" />
              ))}
            </div>
          ) : loadError ? (
            <Card className="p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-600">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-sm font-semibold text-slate-900">
                  Unable to load collections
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
            </Card>
          ) : filteredCollections.length === 0 ? (
            <Card className="p-8">
              {searchQuery.trim() ? (
                <EmptyState
                  icon={FolderTree}
                  title="No matching collections"
                  description={`No collections match "${searchQuery}".`}
                  actionLabel="Clear Search"
                  onAction={() => setSearchQuery('')}
                />
              ) : (
                <EmptyState
                  icon={FolderTree}
                  title="No Collections Created Yet"
                  description="Group contracts, financial statements, or compliance files into workspace collections."
                  actionLabel={canCreateCollection ? 'Create Collection' : undefined}
                  onAction={canCreateCollection ? openCreateModal : undefined}
                />
              )}
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCollections.map((col) => {
                const canManage = canManageCollection(col)
                const isOwn = Boolean(user?.id && col.createdBy === user.id)
                const createdLabel = col.createdAt
                  ? new Date(col.createdAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : null

                return (
                  <Card
                    key={col.id}
                    className="flex flex-col justify-between hover:border-indigo-200 hover:shadow-sm transition-all"
                  >
                    <CardHeader className="pb-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveCollection(col)}
                          className="flex items-center gap-2.5 text-left group min-w-0"
                        >
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: col.color || PRESET_COLORS[0] }}
                          />
                          <CardTitle className="text-base font-semibold text-slate-900 group-hover:text-indigo-600 truncate transition-colors">
                            {col.name}
                          </CardTitle>
                        </button>

                        <Badge variant="neutral" size="sm" className="shrink-0">
                          {col.documentCount ?? 0} {(col.documentCount ?? 0) === 1 ? 'doc' : 'docs'}
                        </Badge>
                      </div>

                      <CardDescription className="text-xs line-clamp-2 min-h-[32px]">
                        {col.description || 'No description provided.'}
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="pt-0 space-y-3">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-100">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          <span>{createdLabel ? `Created ${createdLabel}` : 'Workspace collection'}</span>
                        </span>
                        {isOwn && (
                          <span className="text-indigo-600 font-medium">Created by you</span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setActiveCollection(col)}
                        >
                          Open Collection
                        </Button>

                        {canManage && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => openEditModal(col)}
                              title="Rename collection"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-600" />
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setDeleteError(null)
                                setDeletingCollection(col)
                              }}
                              title="Delete collection"
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* =======================================================================
         CREATE / RENAME COLLECTION DIALOG
         ======================================================================= */}
      <Dialog
        isOpen={formMode !== null}
        onClose={() => {
          if (!isSavingForm) {
            setFormMode(null)
            setEditingCollection(null)
          }
        }}
        title={formMode === 'edit' ? 'Edit Collection' : 'Create Collection'}
        description={
          formMode === 'edit'
            ? 'Update the collection name, description, or color.'
            : 'Organize workspace documents into a new collection.'
        }
        maxWidth="md"
      >
        <form onSubmit={(e) => void handleSaveCollection(e)} className="space-y-4">
          {formError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">
              Collection Name <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Q4 Vendor Contracts"
              maxLength={100}
              required
              autoFocus
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">Description</label>
            <textarea
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="Optional description of what belongs in this collection..."
              rows={3}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">Color Indicator</label>
            <div className="flex items-center gap-2">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setFormColor(hex)}
                  aria-label={`Select color ${hex}`}
                  className={cn(
                    'w-6 h-6 rounded-full transition-transform',
                    formColor === hex
                      ? 'ring-2 ring-offset-2 ring-slate-900 scale-110'
                      : 'hover:scale-105 opacity-80'
                  )}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSavingForm}
              onClick={() => setFormMode(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSavingForm}
              disabled={!formName.trim() || isSavingForm}
            >
              {formMode === 'edit' ? 'Save Changes' : 'Create Collection'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* =======================================================================
         DELETE COLLECTION CONFIRMATION DIALOG
         ======================================================================= */}
      <Dialog
        isOpen={Boolean(deletingCollection)}
        onClose={() => {
          if (!isDeletingCollection) setDeletingCollection(null)
        }}
        title="Delete Collection"
        description={`Are you sure you want to delete "${deletingCollection?.name}"?`}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Deleting this collection removes only the collection folder and its membership links.{' '}
            <strong>All documents inside it will remain safely in your workspace.</strong>
          </p>

          {deleteError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{deleteError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDeletingCollection}
              onClick={() => setDeletingCollection(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              isLoading={isDeletingCollection}
              onClick={() => void handleConfirmDeleteCollection()}
            >
              Delete Collection
            </Button>
          </div>
        </div>
      </Dialog>

      {/* =======================================================================
         ADD DOCUMENTS MODAL
         ======================================================================= */}
      <Dialog
        isOpen={isAddDocsOpen}
        onClose={() => {
          if (!isAddingDocs) setIsAddDocsOpen(false)
        }}
        title={`Add Documents to "${activeCollection?.name || ''}"`}
        description="Select existing workspace documents to link to this collection."
        maxWidth="lg"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={addDocsSearch}
              onChange={(e) => setAddDocsSearch(e.target.value)}
              placeholder="Search workspace documents..."
              aria-label="Search workspace documents to add"
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
            />
          </div>

          {orgDocsTotal > orgDocs.length && (
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800">
              Showing the 100 most recent of {orgDocsTotal} workspace documents.
            </div>
          )}

          {addDocsError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{addDocsError}</span>
            </div>
          )}

          {isLoadingOrgDocs ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : orgDocsError ? (
            <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2">
              <p>{orgDocsError}</p>
              <Button size="xs" variant="outline" onClick={() => void handleOpenAddDocsModal()}>
                Retry
              </Button>
            </div>
          ) : filteredOrgDocs.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              {addDocsSearch.trim()
                ? `No documents match "${addDocsSearch}".`
                : 'No documents found in this workspace.'}
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredOrgDocs.map((doc) => {
                const alreadyAdded = existingCollectionDocIds.has(doc.id)
                const selected = selectedDocIdsToAdd.includes(doc.id)
                return (
                  <button
                    key={doc.id}
                    type="button"
                    disabled={alreadyAdded || isAddingDocs}
                    onClick={() => {
                      setSelectedDocIdsToAdd((prev) =>
                        prev.includes(doc.id)
                          ? prev.filter((id) => id !== doc.id)
                          : [...prev, doc.id]
                      )
                    }}
                    className={cn(
                      'w-full flex items-center justify-between gap-3 p-2.5 rounded-lg border text-left transition-all',
                      alreadyAdded
                        ? 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                        : selected
                          ? 'bg-indigo-50/80 border-indigo-300'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="shrink-0 text-indigo-600">
                        {alreadyAdded || selected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 truncate">
                          {doc.name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {doc.fileType} • {doc.size}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {alreadyAdded ? (
                        <Badge variant="neutral" size="sm">
                          Already in collection
                        </Badge>
                      ) : (
                        getStatusBadge(doc.status)
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              {selectedDocIdsToAdd.length} selected
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isAddingDocs}
                onClick={() => setIsAddDocsOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={isAddingDocs}
                disabled={selectedDocIdsToAdd.length === 0 || isAddingDocs}
                onClick={() => void handleAddSelectedDocuments()}
              >
                Add {selectedDocIdsToAdd.length > 0 ? `(${selectedDocIdsToAdd.length})` : ''}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* Reused Document Detail Modal */}
      <DocumentDetailModal
        document={inspectedDoc}
        isOpen={Boolean(inspectedDoc)}
        onClose={() => setInspectedDoc(null)}
        onOpenExtractionStudio={() => onNavigateTab('extraction-studio')}
        onDeleted={() => {
          setInspectedDoc(null)
          setDetailRefreshKey((k) => k + 1)
          setLocalRefreshKey((k) => k + 1)
          onWorkspaceDataChanged?.()
        }}
        onExtracted={() => {
          setDetailRefreshKey((k) => k + 1)
          onWorkspaceDataChanged?.()
        }}
      />
    </div>
  )
}
