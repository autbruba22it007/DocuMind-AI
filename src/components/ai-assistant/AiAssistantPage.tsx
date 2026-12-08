import React, { useState, useEffect, useCallback, useRef } from 'react'
import {
  Sparkles,
  Send,
  FileText,
  CheckSquare,
  Square,
  AlertCircle,
  Loader2,
  Trash2,
  RefreshCw,
  Search,
  Info,
  ExternalLink,
  Layers,
  ShieldCheck,
  RotateCcw,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { EmptyState } from '../ui/EmptyState'
import { DocumentDetailModal } from '../overview/DocumentDetailModal'
import { useAuth, useOrganization } from '../../contexts'
import { documentService } from '../../services/documentService'
import {
  aiService,
  type AiCitation,
  type AiContextStats,
  type AiConversationTurn,
} from '../../services/aiService'
import { cn } from '../../utils/cn'
import type { DocumentItem, NavigationTab } from '../../types'

interface AiAssistantPageProps {
  orgId?: string
  initialPrompt?: string | null
  onConsumeInitialPrompt?: () => void
  onNavigateTab: (tab: NavigationTab) => void
  onWorkspaceDataChanged?: () => void
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  citations?: AiCitation[]
  notFoundInDocuments?: boolean
  model?: string
  contextStats?: AiContextStats
}

type ScopeMode = 'workspace' | 'selected'

const MAX_SELECTED_DOCS = 10
const MAX_STORED_MESSAGES = 40
const MAX_HISTORY_TURNS = 8

const SUGGESTED_PROMPTS = [
  'Summarize the selected documents.',
  'What are the key financial figures?',
  'Identify important dates and deadlines.',
  'What are the major obligations?',
  'Find potential risks and unusual clauses.',
]

function getStorageKey(userId?: string, orgId?: string): string | null {
  if (!userId || !orgId) return null
  return `documind_ai_chat_v1:${userId}:${orgId}`
}

function loadStoredMessages(storageKey: string | null): ChatMessage[] {
  if (!storageKey || typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (m): m is ChatMessage =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as ChatMessage).id === 'string' &&
          ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string'
      )
      .slice(-MAX_STORED_MESSAGES)
  } catch {
    return []
  }
}

function saveStoredMessages(storageKey: string | null, messages: ChatMessage[]): void {
  if (!storageKey || typeof window === 'undefined') return
  try {
    const bounded = messages.slice(-MAX_STORED_MESSAGES)
    window.localStorage.setItem(storageKey, JSON.stringify(bounded))
  } catch {
    // Ignore storage quota or private-mode unavailability
  }
}

function isDocumentCompleted(doc: DocumentItem): boolean {
  return doc.status === 'processed' || doc.status === 'review_required'
}

export const AiAssistantPage: React.FC<AiAssistantPageProps> = ({
  orgId: propOrgId,
  initialPrompt = null,
  onConsumeInitialPrompt,
  onNavigateTab,
  onWorkspaceDataChanged,
}) => {
  const { user, isConfigured } = useAuth()
  const { currentOrganization } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''
  const storageKey = getStorageKey(user?.id, activeOrgId)

  // Conversation state (initialized cleanly for current user + org via key prop in App.tsx)
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadStoredMessages(storageKey))
  const [questionInput, setQuestionInput] = useState('')
  const [isAsking, setIsAsking] = useState(false)
  const [askError, setAskError] = useState<string | null>(null)
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null)

  // Document scope state
  const [scopeMode, setScopeMode] = useState<ScopeMode>('workspace')
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([])
  const [docSearch, setDocSearch] = useState('')
  const [workspaceDocs, setWorkspaceDocs] = useState<DocumentItem[]>([])
  const [totalDocsInOrg, setTotalDocsInOrg] = useState(0)
  const [isLoadingDocs, setIsLoadingDocs] = useState(false)
  const [docsError, setDocsError] = useState<string | null>(null)
  const [docsRefreshKey, setDocsRefreshKey] = useState(0)

  // Citation modal inspection state
  const [inspectedDoc, setInspectedDoc] = useState<DocumentItem | null>(null)
  const [isLoadingCitedDoc, setIsLoadingCitedDoc] = useState(false)
  const [citationError, setCitationError] = useState<string | null>(null)

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const consumedInitialPromptRef = useRef(false)

  // Persist messages for current (userId, orgId)
  useEffect(() => {
    saveStoredMessages(storageKey, messages)
  }, [storageKey, messages])

  // Scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isAsking])

  // Load organization-scoped documents for scope selection
  useEffect(() => {
    let cancelled = false

    async function loadWorkspaceDocs() {
      if (isConfigured && !activeOrgId) {
        setWorkspaceDocs([])
        setTotalDocsInOrg(0)
        setDocsError('Select an active organization to query documents.')
        setIsLoadingDocs(false)
        return
      }

      setIsLoadingDocs(true)
      setDocsError(null)

      const res = await documentService.listDocuments(activeOrgId, {
        page: 1,
        pageSize: 100,
        sortBy: 'created_at',
        sortDir: 'desc',
      })

      if (cancelled) return

      if (res.status === 'error') {
        setWorkspaceDocs([])
        setTotalDocsInOrg(0)
        setDocsError(res.error || 'Failed to load workspace documents.')
      } else {
        setWorkspaceDocs(res.data.items)
        setTotalDocsInOrg(res.data.pagination.totalCount)
        setDocsError(null)
      }
      setIsLoadingDocs(false)
    }

    loadWorkspaceDocs()

    return () => {
      cancelled = true
    }
  }, [isConfigured, activeOrgId, docsRefreshKey])

  const submitQuestion = useCallback(
    async (rawQuestion: string, options?: { appendUserMessage?: boolean }) => {
      const trimmed = rawQuestion.trim()
      if (!trimmed || isAsking) return

      if (isConfigured && !activeOrgId) {
        setAskError('An active organization is required to ask questions.')
        return
      }

      if (scopeMode === 'selected' && selectedDocIds.length === 0) {
        setAskError('Select at least one completed document, or switch to Workspace mode.')
        return
      }

      const appendUserMessage = options?.appendUserMessage !== false

      setAskError(null)
      setLastFailedQuestion(null)

      // On retry, exclude the trailing unanswered user turn from conversationHistory
      const baseMessages =
        !appendUserMessage &&
        messages.length > 0 &&
        messages[messages.length - 1].role === 'user'
          ? messages.slice(0, -1)
          : messages

      const historyTurns: AiConversationTurn[] = baseMessages
        .slice(-MAX_HISTORY_TURNS)
        .map((m) => ({ role: m.role, content: m.content }))

      if (appendUserMessage) {
        const userMsg: ChatMessage = {
          id: `user-${Date.now()}`,
          role: 'user',
          content: trimmed,
          createdAt: new Date().toISOString(),
        }
        setMessages((prev) => [...prev, userMsg])
        setQuestionInput('')
      }

      setIsAsking(true)

      const res = await aiService.askDocuments({
        organizationId: activeOrgId,
        question: trimmed,
        documentIds: scopeMode === 'selected' ? selectedDocIds : undefined,
        conversationHistory: historyTurns,
      })

      setIsAsking(false)

      if (res.status === 'success' && res.data) {
        const assistantMsg: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: res.data.answer,
          createdAt: new Date().toISOString(),
          citations: res.data.citations,
          notFoundInDocuments: res.data.notFoundInDocuments,
          model: res.data.model,
          contextStats: res.data.contextStats,
        }
        setMessages((prev) => [...prev, assistantMsg])
      } else {
        setAskError(res.error || 'Failed to generate an answer from your documents.')
        setLastFailedQuestion(trimmed)
      }
    },
    [isAsking, isConfigured, activeOrgId, scopeMode, selectedDocIds, messages]
  )

  // Auto-submit prompt passed from Overview AiAssistantEntry
  useEffect(() => {
    const trimmed = initialPrompt?.trim()
    if (!trimmed || consumedInitialPromptRef.current) return
    consumedInitialPromptRef.current = true
    const timer = setTimeout(() => {
      onConsumeInitialPrompt?.()
      void submitQuestion(trimmed)
    }, 0)
    return () => clearTimeout(timer)
  }, [initialPrompt, onConsumeInitialPrompt, submitQuestion])

  const handleToggleDocument = (doc: DocumentItem) => {
    if (!isDocumentCompleted(doc)) return
    setAskError(null)
    setSelectedDocIds((prev) => {
      if (prev.includes(doc.id)) {
        return prev.filter((id) => id !== doc.id)
      }
      if (prev.length >= MAX_SELECTED_DOCS) {
        setAskError(`You can select at most ${MAX_SELECTED_DOCS} documents per question.`)
        return prev
      }
      return [...prev, doc.id]
    })
  }

  const handleClearConversation = () => {
    setMessages([])
    setAskError(null)
    setLastFailedQuestion(null)
    if (storageKey && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey)
      } catch {
        // Ignore storage unavailability
      }
    }
  }

  const handleOpenCitation = async (citation: AiCitation) => {
    if (!activeOrgId || isLoadingCitedDoc) return
    setCitationError(null)
    setIsLoadingCitedDoc(true)
    const res = await documentService.getDocumentById(citation.documentId, activeOrgId)
    setIsLoadingCitedDoc(false)
    if (res.status === 'success' && res.data) {
      setInspectedDoc(res.data)
    } else {
      setCitationError(
        res.error || `Unable to open "${citation.documentName}" in this workspace.`
      )
    }
  }

  const completedDocs = workspaceDocs.filter(isDocumentCompleted)
  const filteredDocs = workspaceDocs.filter((doc) =>
    docSearch.trim()
      ? doc.name.toLowerCase().includes(docSearch.trim().toLowerCase())
      : true
  )

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
              AI Assistant
            </h1>
            <Badge variant="purple" size="sm">
              Evidence-Grounded
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Ask questions grounded in extracted documents from{' '}
            <span className="font-medium text-slate-700">
              {currentOrganization?.name || 'your workspace'}
            </span>
            .
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            leftIcon={Trash2}
            onClick={handleClearConversation}
            disabled={messages.length === 0 || isAsking}
          >
            Clear Conversation
          </Button>
        </div>
      </div>

      {/* Main Responsive 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Panel: Document Scope Selector */}
        <Card className="lg:col-span-4 flex flex-col">
          <CardHeader className="pb-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold text-slate-900">
                  Document Scope
                </CardTitle>
                <CardDescription className="text-xs">
                  Choose what the assistant can reference
                </CardDescription>
              </div>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setDocsRefreshKey((k) => k + 1)}
                disabled={isLoadingDocs}
                title="Refresh document list"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', isLoadingDocs && 'animate-spin')} />
              </Button>
            </div>

            {/* Scope Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80">
              <button
                type="button"
                onClick={() => {
                  setScopeMode('workspace')
                  setAskError(null)
                }}
                className={cn(
                  'px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors text-center',
                  scopeMode === 'workspace'
                    ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Workspace Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  setScopeMode('selected')
                  setAskError(null)
                }}
                className={cn(
                  'px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors text-center',
                  scopeMode === 'selected'
                    ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Selected ({selectedDocIds.length}/{MAX_SELECTED_DOCS})
              </button>
            </div>
          </CardHeader>

          <CardContent className="pt-0 space-y-3">
            {scopeMode === 'workspace' ? (
              <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/70 space-y-2 text-xs text-slate-700">
                <div className="flex items-center gap-2 font-semibold text-indigo-950">
                  <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Bounded Workspace Context</span>
                </div>
                <p className="leading-relaxed text-slate-600">
                  Workspace mode selects up to <strong>10</strong> recently extracted completed
                  documents within context-size limits. It is not a semantic search across every
                  file in the organization.
                </p>
                <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500 border-t border-indigo-200/60">
                  <span>Completed documents available:</span>
                  <span className="font-semibold text-indigo-700">
                    {isLoadingDocs ? '...' : completedDocs.length}
                    {totalDocsInOrg > workspaceDocs.length ? ` (of ${totalDocsInOrg} total)` : ''}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    placeholder="Filter workspace documents..."
                    aria-label="Filter documents for AI scope"
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                  <span>
                    {selectedDocIds.length} of {MAX_SELECTED_DOCS} max selected
                  </span>
                  {selectedDocIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDocIds([])}
                      className="text-indigo-600 hover:text-indigo-800 font-medium"
                    >
                      Clear selection
                    </button>
                  )}
                </div>

                {totalDocsInOrg > workspaceDocs.length && (
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 leading-snug">
                    Showing the 100 most recent of {totalDocsInOrg} documents. Older documents are
                    not available in this picker.
                  </div>
                )}
              </div>
            )}

            {/* Document List */}
            {isLoadingDocs ? (
              <div className="space-y-2 pt-1">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : docsError ? (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                  <span>{docsError}</span>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  leftIcon={RefreshCw}
                  onClick={() => setDocsRefreshKey((k) => k + 1)}
                >
                  Retry
                </Button>
              </div>
            ) : workspaceDocs.length === 0 ? (
              <div className="p-4 rounded-lg border border-dashed border-slate-200 text-center space-y-2">
                <p className="text-xs text-slate-500">
                  No documents uploaded in this workspace yet.
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onNavigateTab('documents')}
                >
                  Go to Documents
                </Button>
              </div>
            ) : scopeMode === 'selected' ? (
              <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
                {filteredDocs.map((doc) => {
                  const ready = isDocumentCompleted(doc)
                  const selected = selectedDocIds.includes(doc.id)
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      disabled={!ready}
                      onClick={() => handleToggleDocument(doc)}
                      className={cn(
                        'w-full flex items-start gap-2.5 p-2 rounded-lg border text-left transition-all',
                        !ready
                          ? 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
                          : selected
                            ? 'bg-indigo-50/80 border-indigo-300 shadow-2xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                      )}
                    >
                      <span className="mt-0.5 shrink-0 text-indigo-600">
                        {selected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-900 truncate" title={doc.name}>
                          {doc.name}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1">
                          <Badge variant="neutral" size="sm">
                            {doc.fileType}
                          </Badge>
                          <Badge variant={ready ? 'success' : 'warning'} size="sm">
                            {ready ? 'Extracted' : doc.status === 'failed' ? 'Failed' : 'Unprocessed'}
                          </Badge>
                        </div>
                      </div>
                    </button>
                  )
                })}
                {filteredDocs.length === 0 && (
                  <p className="text-xs text-slate-400 text-center py-4">
                    No documents match "{docSearch}".
                  </p>
                )}
              </div>
            ) : null}

            <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Organization-isolated &amp; RLS-verified queries</span>
            </div>
          </CardContent>
        </Card>

        {/* Right Panel: Conversation Interface */}
        <Card className="lg:col-span-8 flex flex-col min-h-[560px]">
          <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <CardTitle className="text-sm font-semibold text-slate-900">
                  Document Intelligence Thread
                </CardTitle>
                <CardDescription className="text-xs">
                  {scopeMode === 'workspace'
                    ? 'Scope: Workspace mode (up to 10 completed documents)'
                    : `Scope: ${selectedDocIds.length} selected document${selectedDocIds.length === 1 ? '' : 's'}`}
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="flex-1 flex flex-col justify-between p-4 sm:p-5 space-y-4">
            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto space-y-4 max-h-[460px] pr-1">
              {messages.length === 0 ? (
                <div className="py-6 space-y-5">
                  <EmptyState
                    icon={Sparkles}
                    title="Ask grounded questions about your documents"
                    description="DocuMind AI answers strictly from your organization's extracted document text and provides verifiable source citations."
                  />
                  <div className="space-y-2 max-w-2xl mx-auto">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 text-center">
                      Suggested Prompts
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      {SUGGESTED_PROMPTS.map((promptText) => (
                        <button
                          key={promptText}
                          type="button"
                          disabled={isAsking}
                          onClick={() => void submitQuestion(promptText)}
                          className="text-xs px-3 py-1.5 rounded-full bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-200 transition-colors"
                        >
                          {promptText}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex flex-col gap-2',
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[90%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
                        msg.role === 'user'
                          ? 'bg-indigo-600 text-white rounded-br-sm'
                          : 'bg-slate-50 border border-slate-200/90 text-slate-800 rounded-bl-sm'
                      )}
                    >
                      {msg.role === 'assistant' && msg.notFoundInDocuments && (
                        <div className="mb-2">
                          <Badge variant="warning" size="sm">
                            Not found in supplied documents
                          </Badge>
                        </div>
                      )}

                      <div className="whitespace-pre-wrap">{msg.content}</div>

                      {/* Citations */}
                      {msg.role === 'assistant' &&
                        msg.citations &&
                        msg.citations.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-slate-200/80 space-y-2">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                              Sources ({msg.citations.length})
                            </div>
                            <div className="space-y-1.5">
                              {msg.citations.map((cit, idx) => (
                                <div
                                  key={`${cit.documentId}-${idx}`}
                                  className="p-2 rounded-lg bg-white border border-slate-200/80 text-xs space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => void handleOpenCitation(cit)}
                                      disabled={isLoadingCitedDoc}
                                      className="inline-flex items-center gap-1.5 font-medium text-indigo-700 hover:text-indigo-900 truncate text-left"
                                      title={`Open ${cit.documentName}`}
                                    >
                                      <FileText className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate">{cit.documentName}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </button>
                                    {cit.page !== null && (
                                      <Badge variant="neutral" size="sm">
                                        Page {cit.page}
                                      </Badge>
                                    )}
                                  </div>
                                  {cit.excerpt && (
                                    <p className="text-[11px] text-slate-600 italic leading-snug">
                                      "{cit.excerpt}"
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                      {/* Context Transparency Footer */}
                      {msg.role === 'assistant' && msg.contextStats && (
                        <div className="mt-3 pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <Info className="w-3 h-3 text-slate-400" />
                            <span>
                              {msg.contextStats.scope === 'workspace'
                                ? 'Workspace scope'
                                : 'Selected scope'}
                              : {msg.contextStats.documentsIncluded} included of{' '}
                              {msg.contextStats.documentsConsidered} considered
                            </span>
                          </span>
                          {msg.contextStats.documentsOmitted > 0 && (
                            <span className="text-amber-700 font-medium">
                              • {msg.contextStats.documentsOmitted} omitted (context limit)
                            </span>
                          )}
                          {msg.contextStats.truncatedDocuments > 0 && (
                            <span className="text-amber-700 font-medium">
                              • {msg.contextStats.truncatedDocuments} truncated
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {isAsking && (
                <div className="flex items-start">
                  <div className="rounded-2xl rounded-bl-sm px-4 py-3 bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    <span>Analyzing authorized document context...</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Inline Errors */}
            {(askError || citationError) && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{askError || citationError}</span>
                </div>
                <div className="flex items-center gap-2">
                  {lastFailedQuestion && (
                    <Button
                      size="xs"
                      variant="outline"
                      leftIcon={RotateCcw}
                      disabled={isAsking}
                      onClick={() =>
                        void submitQuestion(lastFailedQuestion, { appendUserMessage: false })
                      }
                    >
                      Retry
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAskError(null)
                      setCitationError(null)
                    }}
                    className="text-rose-600 hover:text-rose-900 font-medium"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Quick Follow-Up Prompt Chips (when conversation already started) */}
            {messages.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_PROMPTS.slice(0, 3).map((promptText) => (
                  <button
                    key={promptText}
                    type="button"
                    disabled={isAsking}
                    onClick={() => void submitQuestion(promptText)}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200 transition-colors"
                  >
                    {promptText}
                  </button>
                ))}
              </div>
            )}

            {/* Question Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submitQuestion(questionInput)
              }}
              className="flex items-center gap-2 pt-2 border-t border-slate-100"
            >
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                disabled={isAsking}
                placeholder={
                  scopeMode === 'selected' && selectedDocIds.length === 0
                    ? 'Select at least 1 extracted document on the left...'
                    : 'Ask a question or follow-up about your documents...'
                }
                aria-label="Ask AI Assistant"
                className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isAsking}
                disabled={!questionInput.trim() || isAsking}
                rightIcon={Send}
              >
                Ask AI
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Reused Document Detail Modal for Citations */}
      <DocumentDetailModal
        document={inspectedDoc}
        isOpen={Boolean(inspectedDoc)}
        onClose={() => setInspectedDoc(null)}
        onOpenExtractionStudio={() => onNavigateTab('extraction-studio')}
        onDeleted={() => {
          setInspectedDoc(null)
          setDocsRefreshKey((k) => k + 1)
          onWorkspaceDataChanged?.()
        }}
        onExtracted={() => {
          setDocsRefreshKey((k) => k + 1)
          onWorkspaceDataChanged?.()
        }}
      />
    </div>
  )
}
