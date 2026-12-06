import React, { useState, useEffect } from 'react'
import {
  Search,
  FileText,
  Sparkles,
  FolderTree,
  ScanText,
  ArrowRight,
  Sliders,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import { Dialog } from '../ui/Dialog'
import { SAMPLE_DOCUMENTS } from '../../data/sampleData'
import { useAuth, useOrganization } from '../../contexts'
import { documentService } from '../../services/documentService'
import type { NavigationTab, DocumentItem } from '../../types'
import { Badge } from '../ui/Badge'

interface GlobalSearchModalProps {
  isOpen: boolean
  onClose: () => void
  onSelectTab: (tab: NavigationTab) => void
  onSelectDocument: (doc: DocumentItem) => void
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  onSelectTab,
  onSelectDocument,
}) => {
  const { isConfigured } = useAuth()
  const { currentOrganization } = useOrganization()

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DocumentItem[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (!isOpen || !isConfigured || !trimmed || !currentOrganization?.id) {
      return
    }

    let cancelled = false

    const timer = setTimeout(async () => {
      setIsSearching(true)
      setSearchError(null)
      const res = await documentService.searchDocuments(trimmed, currentOrganization.id, 20)
      if (cancelled) return

      if (res.status === 'error') {
        setResults([])
        setSearchError(res.error || 'Failed to search documents.')
      } else {
        setResults(res.data)
        setSearchError(null)
      }
      setIsSearching(false)
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, isOpen, isConfigured, currentOrganization?.id])

  const displayedResults = !isConfigured
    ? SAMPLE_DOCUMENTS.filter((doc) => {
        const trimmed = query.trim().toLowerCase()
        if (!trimmed) return true
        return (
          doc.name.toLowerCase().includes(trimmed) ||
          doc.collection.toLowerCase().includes(trimmed) ||
          doc.tags?.some((t) => t.toLowerCase().includes(trimmed))
        )
      })
    : query.trim()
      ? results
      : []

  const handleQueryChange = (value: string) => {
    setQuery(value)
    setSearchError(null)
    if (!value.trim()) {
      setResults([])
      setIsSearching(false)
    } else if (isConfigured && currentOrganization?.id) {
      setResults([])
      setIsSearching(true)
    }
  }

  const quickNavActions = [
    { label: 'Go to AI Assistant', tab: 'ai-assistant' as NavigationTab, icon: Sparkles },
    { label: 'View Extraction Studio', tab: 'extraction-studio' as NavigationTab, icon: ScanText },
    { label: 'Browse Collections', tab: 'collections' as NavigationTab, icon: FolderTree },
    { label: 'Configure Workflows', tab: 'workflows' as NavigationTab, icon: Sliders },
  ].filter((action) => action.label.toLowerCase().includes(query.toLowerCase()))

  const handleClose = () => {
    setQuery('')
    setResults([])
    setSearchError(null)
    onClose()
  }

  return (
    <Dialog isOpen={isOpen} onClose={handleClose} maxWidth="xl">
      <div className="-mt-3">
        {/* Search Input Bar */}
        <div className="relative flex items-center border-b border-slate-200 pb-3">
          <Search className="w-5 h-5 text-slate-400 absolute left-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder={
              isConfigured
                ? 'Search workspace documents by filename...'
                : 'Search documents, collections, tags, or navigation...'
            }
            className="w-full pl-8 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none bg-transparent"
          />
          {query && (
            <button
              type="button"
              onClick={() => handleQueryChange('')}
              className="text-xs text-slate-400 hover:text-slate-600 px-1.5 py-0.5 rounded bg-slate-100"
            >
              Clear
            </button>
          )}
        </div>

        {/* Content list */}
        <div className="mt-3 max-h-80 overflow-y-auto space-y-4">
          {/* Documents Section */}
          <div>
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center justify-between">
              <span>Documents ({displayedResults.length})</span>
              {currentOrganization && isConfigured && (
                <span className="normal-case font-normal text-slate-400">
                  Scoped to {currentOrganization.name}
                </span>
              )}
            </div>

            {isSearching ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                <span>Searching workspace documents...</span>
              </div>
            ) : searchError ? (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span>{searchError}</span>
              </div>
            ) : isConfigured && !query.trim() ? (
              <p className="text-xs text-slate-400 py-2">
                Type a filename to search documents in your active workspace.
              </p>
            ) : displayedResults.length > 0 ? (
              <div className="space-y-1">
                {displayedResults.slice(0, 8).map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => {
                      onSelectDocument(doc)
                      handleClose()
                    }}
                    className="w-full flex items-center justify-between p-2 rounded-lg hover:bg-slate-50 transition-colors text-left group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded bg-slate-100 flex items-center justify-center shrink-0 text-slate-500">
                        <FileText className="w-4 h-4 text-slate-600" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 group-hover:text-indigo-600 truncate">
                          {doc.name}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2">
                          <span>{doc.fileType}</span>
                          <span>•</span>
                          <span>{doc.size}</span>
                          <span>•</span>
                          <span>{doc.uploadedAt}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant={
                          doc.status === 'processed'
                            ? 'success'
                            : doc.status === 'review_required'
                              ? 'warning'
                              : doc.status === 'failed'
                                ? 'danger'
                                : 'neutral'
                        }
                        size="sm"
                      >
                        {doc.status}
                      </Badge>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-600 transition-colors" />
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-2">No matching documents found.</p>
            )}
          </div>

          {/* Quick Navigation Section */}
          {quickNavActions.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                Quick Jump
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {quickNavActions.map((action) => {
                  const Icon = action.icon
                  return (
                    <button
                      key={action.tab}
                      type="button"
                      onClick={() => {
                        onSelectTab(action.tab)
                        handleClose()
                      }}
                      className="flex items-center gap-2 p-2 rounded-lg hover:bg-slate-50 text-slate-700 hover:text-slate-900 text-xs font-medium transition-colors text-left border border-slate-100"
                    >
                      <Icon className="w-4 h-4 text-indigo-500" />
                      <span>{action.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Modal footer shortcut tips */}
        <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-2">
            <span>Navigation:</span>
            <kbd className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-600 font-mono">↑</kbd>
            <kbd className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-600 font-mono">↓</kbd>
            <span>to select</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-600 font-mono">ESC</kbd>
            <span>to close</span>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
