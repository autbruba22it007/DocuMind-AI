import React, { useState, useEffect, useRef } from 'react'
import {
  GitCompare,
  ArrowLeftRight,
  Play,
  Download,
  Eye,
  AlertCircle,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Columns2,
  List,
  Info,
  FileText,
} from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { DocumentDetailModal } from '../overview/DocumentDetailModal'
import { useAuth, useOrganization } from '../../contexts'
import {
  documentService,
  type ExtractionRecord,
} from '../../services/documentService'
import {
  aiService,
  type CompareDocumentsResult,
  type ComparisonCategory,
  type ComparisonSeverity,
} from '../../services/aiService'
import { computeTextDiff, type TextDiffResult } from '../../utils/textDiff'
import { cn } from '../../utils/cn'
import type { DocumentItem, NavigationTab } from '../../types'

interface ComparisonsPageProps {
  orgId?: string
  refreshTrigger?: number
  onWorkspaceDataChanged?: () => void
  onNavigateTab: (tab: NavigationTab) => void
}

type ResultTab = 'ai' | 'side-by-side' | 'unified'

const CATEGORY_OPTIONS: Array<{ value: ComparisonCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'clause', label: 'Clauses' },
  { value: 'financial', label: 'Financial' },
  { value: 'date', label: 'Dates' },
  { value: 'obligation', label: 'Obligations' },
  { value: 'risk', label: 'Risks' },
  { value: 'other', label: 'Other' },
]

const SEVERITY_OPTIONS: Array<{ value: ComparisonSeverity | 'all'; label: string }> = [
  { value: 'all', label: 'All Severities' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
]

function formatDate(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export const ComparisonsPage: React.FC<ComparisonsPageProps> = ({
  orgId: propOrgId,
  refreshTrigger = 0,
  onWorkspaceDataChanged,
  onNavigateTab,
}) => {
  const { isConfigured } = useAuth()
  const { currentOrganization } = useOrganization()
  const activeOrgId = propOrgId || currentOrganization?.id || ''

  // Eligible documents state
  const [eligibleDocs, setEligibleDocs] = useState<ExtractionRecord[]>([])
  const [totalCompletedCount, setTotalCompletedCount] = useState(0)
  const [isLoadingDocs, setIsLoadingDocs] = useState(false)
  const [docsError, setDocsError] = useState<string | null>(null)
  const [docsRefreshKey, setDocsRefreshKey] = useState(0)

  // Selector state
  const [docASearch, setDocASearch] = useState('')
  const [docBSearch, setDocBSearch] = useState('')
  const [docAId, setDocAId] = useState('')
  const [docBId, setDocBId] = useState('')

  // Comparison execution & results state
  const [isComparing, setIsComparing] = useState(false)
  const [compareError, setCompareError] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [diffResult, setDiffResult] = useState<TextDiffResult | null>(null)
  const [aiResult, setAiResult] = useState<CompareDocumentsResult | null>(null)
  const [comparedPair, setComparedPair] = useState<{
    docA: ExtractionRecord
    docB: ExtractionRecord
    comparedAt: string
  } | null>(null)

  // Results UI controls
  const [activeView, setActiveView] = useState<ResultTab>('ai')
  const [categoryFilter, setCategoryFilter] = useState<ComparisonCategory | 'all'>('all')
  const [severityFilter, setSeverityFilter] = useState<ComparisonSeverity | 'all'>('all')
  const [changesOnly, setChangesOnly] = useState(false)

  // Document preview modal
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null)

  const activeRunIdRef = useRef(0)

  // Load completed extracted documents for active organization
  useEffect(() => {
    let cancelled = false

    async function loadEligibleDocs() {
      if (isConfigured && !activeOrgId) {
        setEligibleDocs([])
        setTotalCompletedCount(0)
        setDocsError('Select an active organization to compare documents.')
        setIsLoadingDocs(false)
        return
      }

      setIsLoadingDocs(true)
      setDocsError(null)

      const res = await documentService.listExtractionRecords(activeOrgId, {
        page: 1,
        pageSize: 100,
        extractionStatus: 'completed',
        sortBy: 'created_at',
        sortDir: 'desc',
      })

      if (cancelled) return

      if (res.status === 'error') {
        setEligibleDocs([])
        setTotalCompletedCount(0)
        setDocsError(res.error || 'Failed to load completed documents.')
      } else {
        const usable = res.data.items.filter((r) => r.characterCount > 0)
        setEligibleDocs(usable)
        setTotalCompletedCount(res.data.pagination.totalCount)
        setDocsError(null)
      }
      setIsLoadingDocs(false)
    }

    void loadEligibleDocs()

    return () => {
      cancelled = true
    }
  }, [isConfigured, activeOrgId, refreshTrigger, docsRefreshKey])

  const selectedDocA = eligibleDocs.find((d) => d.documentId === docAId) ?? null
  const selectedDocB = eligibleDocs.find((d) => d.documentId === docBId) ?? null

  const handleSwapDocuments = () => {
    if (isComparing) return
    setDocAId(docBId)
    setDocBId(docAId)
  }

  const handleRunComparison = async () => {
    if (isComparing || !activeOrgId || !selectedDocA || !selectedDocB) return
    if (selectedDocA.documentId === selectedDocB.documentId) {
      setCompareError('Select two different documents to compare.')
      return
    }

    const runId = activeRunIdRef.current + 1
    activeRunIdRef.current = runId

    setIsComparing(true)
    setCompareError(null)
    setAiError(null)
    setDiffResult(null)
    setAiResult(null)
    setComparedPair(null)

    const [contentARes, contentBRes] = await Promise.all([
      documentService.getDocumentContent(selectedDocA.documentId, activeOrgId),
      documentService.getDocumentContent(selectedDocB.documentId, activeOrgId),
    ])

    if (activeRunIdRef.current !== runId) return

    if (contentARes.status === 'error' || !contentARes.data?.extractedText.trim()) {
      setCompareError(
        contentARes.error ||
          `"${selectedDocA.documentName}" does not have usable completed extracted text.`
      )
      setIsComparing(false)
      return
    }

    if (contentBRes.status === 'error' || !contentBRes.data?.extractedText.trim()) {
      setCompareError(
        contentBRes.error ||
          `"${selectedDocB.documentName}" does not have usable completed extracted text.`
      )
      setIsComparing(false)
      return
    }

    // 1. Deterministic text diff (runs locally, zero AI dependency)
    const computedDiff = computeTextDiff(
      contentARes.data.extractedText,
      contentBRes.data.extractedText
    )
    setDiffResult(computedDiff)
    setComparedPair({
      docA: selectedDocA,
      docB: selectedDocB,
      comparedAt: new Date().toISOString(),
    })

    // 2. Grounded AI semantic comparison
    const aiRes = await aiService.compareDocuments({
      organizationId: activeOrgId,
      documentAId: selectedDocA.documentId,
      documentBId: selectedDocB.documentId,
    })

    if (activeRunIdRef.current !== runId) return

    if (aiRes.status === 'success' && aiRes.data) {
      setAiResult(aiRes.data)
      setAiError(null)
    } else {
      setAiResult(null)
      setAiError(aiRes.error || 'AI semantic comparison failed. Deterministic diff is available.')
    }

    setIsComparing(false)
  }

  const handleOpenPreview = async (documentId: string) => {
    if (!activeOrgId) return
    const res = await documentService.getDocumentById(documentId, activeOrgId)
    if (res.status === 'success' && res.data) {
      setPreviewDoc(res.data)
    } else {
      setCompareError(res.error || 'Unable to open document preview.')
    }
  }

  const handleExportMarkdown = () => {
    if (!comparedPair || !diffResult) return

    const lines: string[] = []
    lines.push('# DocuMind AI — Document Comparison Report')
    lines.push('')
    lines.push(`- **Comparison Date:** ${new Date(comparedPair.comparedAt).toUTCString()}`)
    lines.push(
      `- **Document A (Baseline):** ${comparedPair.docA.documentName} (${comparedPair.docA.fileType}, ${comparedPair.docA.fileSizeFormatted})`
    )
    lines.push(
      `- **Document B (Target):** ${comparedPair.docB.documentName} (${comparedPair.docB.fileType}, ${comparedPair.docB.fileSizeFormatted})`
    )
    lines.push('')

    lines.push('## Deterministic Text Diff Summary')
    lines.push(`- **Added lines:** +${diffResult.stats.addedCount}`)
    lines.push(`- **Removed lines:** -${diffResult.stats.removedCount}`)
    lines.push(`- **Unchanged lines:** ${diffResult.stats.unchangedCount}`)
    lines.push(`- **Algorithm:** ${diffResult.stats.algorithm}`)
    if (diffResult.stats.truncated) {
      lines.push(
        `- **Truncation Warning:** Deterministic diff truncated (${diffResult.stats.omittedLinesA} lines omitted from Doc A, ${diffResult.stats.omittedLinesB} lines omitted from Doc B).`
      )
    }
    lines.push('')

    if (aiResult) {
      lines.push('## AI Executive Summary')
      lines.push(aiResult.executiveSummary)
      lines.push('')
      if (aiResult.contextStats.docATruncated || aiResult.contextStats.docBTruncated) {
        lines.push(
          `> **AI Context Truncation Warning:** Doc A supplied ${aiResult.contextStats.docASuppliedChars.toLocaleString()} / ${aiResult.contextStats.docALengthChars.toLocaleString()} chars; Doc B supplied ${aiResult.contextStats.docBSuppliedChars.toLocaleString()} / ${aiResult.contextStats.docBLengthChars.toLocaleString()} chars.`
        )
        lines.push('')
      }

      lines.push(`## Verified AI Findings (${aiResult.differences.length})`)
      if (aiResult.differences.length === 0) {
        lines.push('No verified material differences were returned.')
      } else {
        aiResult.differences.forEach((diff, idx) => {
          lines.push(
            `### ${idx + 1}. [${diff.severity.toUpperCase()} / ${diff.category}] ${diff.title}`
          )
          lines.push(diff.explanation)
          if (diff.docAEvidence) {
            lines.push(`- **Document A Evidence:** "${diff.docAEvidence}"`)
          }
          if (diff.docBEvidence) {
            lines.push(`- **Document B Evidence:** "${diff.docBEvidence}"`)
          }
          lines.push('')
        })
      }
    } else if (aiError) {
      lines.push('## AI Analysis Unavailable')
      lines.push(`AI semantic analysis did not complete: ${aiError}`)
      lines.push('')
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `comparison-report-${comparedPair.docA.documentId.slice(0, 8)}-vs-${comparedPair.docB.documentId.slice(0, 8)}.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const optionsA = eligibleDocs.filter((d) =>
    docASearch.trim()
      ? d.documentName.toLowerCase().includes(docASearch.trim().toLowerCase())
      : true
  )
  const optionsB = eligibleDocs.filter((d) =>
    docBSearch.trim()
      ? d.documentName.toLowerCase().includes(docBSearch.trim().toLowerCase())
      : true
  )

  const filteredAiDifferences = (aiResult?.differences ?? []).filter((diff) => {
    const matchesCategory = categoryFilter === 'all' || diff.category === categoryFilter
    const matchesSeverity = severityFilter === 'all' || diff.severity === severityFilter
    return matchesCategory && matchesSeverity
  })

  const visibleSideBySideRows = (diffResult?.sideBySideRows ?? []).filter((row) =>
    changesOnly ? row.type !== 'unchanged' : true
  )
  const visibleUnifiedLines = (diffResult?.unifiedLines ?? []).filter((line) =>
    changesOnly ? line.type !== 'unchanged' : true
  )

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight">
              Document Comparisons
            </h1>
            <Badge variant="purple" size="sm">
              Hybrid Diff + AI
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Compare any two completed documents in{' '}
            <span className="font-medium text-slate-700">
              {currentOrganization?.name || 'your workspace'}
            </span>{' '}
            using deterministic text diff and grounded AI analysis.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            leftIcon={RefreshCw}
            disabled={isLoadingDocs || isComparing}
            onClick={() => setDocsRefreshKey((k) => k + 1)}
          >
            Refresh Docs
          </Button>
          {comparedPair && diffResult && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={Download}
              onClick={handleExportMarkdown}
            >
              Export .md
            </Button>
          )}
        </div>
      </div>

      {/* Document Selection Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold text-slate-900">
            Select Documents to Compare
          </CardTitle>
          <CardDescription className="text-xs">
            Only documents with completed, non-empty extracted text are eligible.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {isLoadingDocs ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="h-24 bg-slate-100 rounded-xl animate-pulse" />
              <div className="h-24 bg-slate-100 rounded-xl animate-pulse" />
            </div>
          ) : docsError ? (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-3">
              <span>{docsError}</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDocsRefreshKey((k) => k + 1)}
              >
                Retry
              </Button>
            </div>
          ) : (
            <>
              {totalCompletedCount > 100 && (
                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80 text-xs text-indigo-800 flex items-center gap-2">
                  <Info className="w-4 h-4 shrink-0 text-indigo-600" />
                  <span>
                    Showing the 100 most recent completed documents. Older documents may not appear in the comparison picker.
                  </span>
                </div>
              )}

              {eligibleDocs.length < 2 ? (
                <EmptyState
                  icon={GitCompare}
                  title="At least two extracted documents required"
                  description="Upload and extract at least two documents in Documents or Extraction Studio before running a comparison."
                  actionLabel="Open Extraction Studio"
                  onAction={() => onNavigateTab('extraction-studio')}
                />
              ) : (
                <>
              <div className="grid grid-cols-1 lg:grid-cols-11 gap-3 items-end">
                {/* Document A */}
                <div className="lg:col-span-5 space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Document A (Baseline)
                    </span>
                    {selectedDocA && (
                      <Badge variant="neutral" size="sm">
                        {selectedDocA.fileType} • {selectedDocA.fileSizeFormatted}
                      </Badge>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={docASearch}
                      onChange={(e) => setDocASearch(e.target.value)}
                      placeholder="Filter Document A..."
                      aria-label="Filter Document A"
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <select
                    value={docAId}
                    onChange={(e) => setDocAId(e.target.value)}
                    disabled={isComparing}
                    aria-label="Select Document A"
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Select baseline document...</option>
                    {optionsA.map((doc) => (
                      <option
                        key={doc.documentId}
                        value={doc.documentId}
                        disabled={doc.documentId === docBId}
                      >
                        {doc.documentName} ({doc.fileType}, {doc.fileSizeFormatted},{' '}
                        {formatDate(doc.uploadedAt)})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Swap Button */}
                <div className="lg:col-span-1 flex justify-center py-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isComparing || (!docAId && !docBId)}
                    onClick={handleSwapDocuments}
                    title="Swap Document A and Document B"
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                  </Button>
                </div>

                {/* Document B */}
                <div className="lg:col-span-5 space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Document B (Target)
                    </span>
                    {selectedDocB && (
                      <Badge variant="neutral" size="sm">
                        {selectedDocB.fileType} • {selectedDocB.fileSizeFormatted}
                      </Badge>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={docBSearch}
                      onChange={(e) => setDocBSearch(e.target.value)}
                      placeholder="Filter Document B..."
                      aria-label="Filter Document B"
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <select
                    value={docBId}
                    onChange={(e) => setDocBId(e.target.value)}
                    disabled={isComparing}
                    aria-label="Select Document B"
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Select target document...</option>
                    {optionsB.map((doc) => (
                      <option
                        key={doc.documentId}
                        value={doc.documentId}
                        disabled={doc.documentId === docAId}
                      >
                        {doc.documentName} ({doc.fileType}, {doc.fileSizeFormatted},{' '}
                        {formatDate(doc.uploadedAt)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-slate-500">
                  {eligibleDocs.length} eligible extracted document
                  {eligibleDocs.length === 1 ? '' : 's'} available
                </span>

                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  leftIcon={Play}
                  isLoading={isComparing}
                  disabled={!selectedDocA || !selectedDocB || docAId === docBId || isComparing}
                  onClick={() => void handleRunComparison()}
                >
                  {isComparing ? 'Comparing Documents...' : 'Run Comparison'}
                </Button>
              </div>
                </>
              )}
            </>
          )}

          {compareError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{compareError}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Comparison Results */}
      {isComparing && !diffResult ? (
        <Card className="p-10 text-center space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-indigo-600 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">
            Running deterministic diff &amp; AI semantic comparison...
          </div>
          <p className="text-xs text-slate-500">
            Comparing authorized extracted content in {currentOrganization?.name}.
          </p>
        </Card>
      ) : comparedPair && diffResult ? (
        <Card>
          <CardHeader className="pb-3 border-b border-slate-100 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <CardTitle className="text-base font-semibold text-slate-900">
                  {comparedPair.docA.documentName} vs. {comparedPair.docB.documentName}
                </CardTitle>
                <CardDescription className="text-xs flex flex-wrap items-center gap-2 mt-1">
                  <span className="text-emerald-700 font-semibold">
                    +{diffResult.stats.addedCount} added
                  </span>
                  <span>•</span>
                  <span className="text-rose-700 font-semibold">
                    -{diffResult.stats.removedCount} removed
                  </span>
                  <span>•</span>
                  <span>{diffResult.stats.unchangedCount} unchanged lines</span>
                </CardDescription>
              </div>

              {/* View Tabs */}
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80 w-fit">
                <button
                  type="button"
                  onClick={() => setActiveView('ai')}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                    activeView === 'ai'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  <span>AI Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('side-by-side')}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                    activeView === 'side-by-side'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Side-by-Side Diff</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('unified')}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                    activeView === 'unified'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Unified Diff</span>
                </button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-4 sm:p-5 space-y-4">
            {activeView === 'ai' ? (
              <div className="space-y-4">
                {isComparing && (
                  <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200/70 flex items-center gap-2.5 text-xs text-indigo-900">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                    <span>Generating grounded AI semantic comparison...</span>
                  </div>
                )}

                {aiError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                      <span>{aiError}</span>
                    </div>
                    <Button size="xs" variant="outline" onClick={() => void handleRunComparison()}>
                      Retry
                    </Button>
                  </div>
                )}

                {aiResult && (
                  <>
                    {/* Truncation Disclosure */}
                    {(aiResult.contextStats.docATruncated ||
                      aiResult.contextStats.docBTruncated) && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                        <Info className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                        <span>
                          AI context was truncated to fit prompt limits (Doc A:{' '}
                          {aiResult.contextStats.docASuppliedChars.toLocaleString()} /{' '}
                          {aiResult.contextStats.docALengthChars.toLocaleString()} chars; Doc B:{' '}
                          {aiResult.contextStats.docBSuppliedChars.toLocaleString()} /{' '}
                          {aiResult.contextStats.docBLengthChars.toLocaleString()} chars). Use the
                          Side-by-Side or Unified Diff tabs for full-line inspection.
                        </span>
                      </div>
                    )}

                    {/* Executive Summary */}
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          AI Executive Summary
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="purple" size="sm">
                            {aiResult.model}
                          </Badge>
                          <Button
                            size="xs"
                            variant="outline"
                            leftIcon={Eye}
                            onClick={() => void handleOpenPreview(aiResult.documentA.id)}
                          >
                            Preview Doc A
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            leftIcon={Eye}
                            onClick={() => void handleOpenPreview(aiResult.documentB.id)}
                          >
                            Preview Doc B
                          </Button>
                        </div>
                      </div>
                      <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                        {aiResult.executiveSummary}
                      </p>
                    </div>

                    {/* Filters */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs font-semibold text-slate-700">
                        Verified Differences ({filteredAiDifferences.length} of{' '}
                        {aiResult.differences.length})
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={categoryFilter}
                          onChange={(e) =>
                            setCategoryFilter(e.target.value as ComparisonCategory | 'all')
                          }
                          aria-label="Filter by category"
                          className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={severityFilter}
                          onChange={(e) =>
                            setSeverityFilter(e.target.value as ComparisonSeverity | 'all')
                          }
                          aria-label="Filter by severity"
                          className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                        >
                          {SEVERITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Differences List */}
                    {filteredAiDifferences.length === 0 ? (
                      <EmptyState
                        icon={FileText}
                        title="No matching AI findings"
                        description="No verified AI differences matched the selected filters."
                      />
                    ) : (
                      <div className="space-y-3">
                        {filteredAiDifferences.map((diff, idx) => (
                          <div
                            key={`${diff.title}-${idx}`}
                            className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-sm font-semibold text-slate-900">
                                {diff.title}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Badge variant="neutral" size="sm">
                                  {diff.category}
                                </Badge>
                                <Badge
                                  variant={
                                    diff.severity === 'high'
                                      ? 'danger'
                                      : diff.severity === 'medium'
                                        ? 'warning'
                                        : 'info'
                                  }
                                  size="sm"
                                >
                                  {diff.severity}
                                </Badge>
                              </div>
                            </div>

                            <p className="text-xs text-slate-600 leading-relaxed">
                              {diff.explanation}
                            </p>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                              <div className="p-2.5 rounded-lg bg-rose-50/60 border border-rose-200/70 text-xs">
                                <div className="text-[11px] font-semibold text-rose-800 mb-1">
                                  {aiResult.documentA.name} (Doc A)
                                </div>
                                {diff.docAEvidence ? (
                                  <p className="text-slate-700 italic">&ldquo;{diff.docAEvidence}&rdquo;</p>
                                ) : (
                                  <p className="text-slate-400">No verbatim excerpt in Doc A</p>
                                )}
                              </div>
                              <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-200/70 text-xs">
                                <div className="text-[11px] font-semibold text-emerald-800 mb-1">
                                  {aiResult.documentB.name} (Doc B)
                                </div>
                                {diff.docBEvidence ? (
                                  <p className="text-slate-700 italic">&ldquo;{diff.docBEvidence}&rdquo;</p>
                                ) : (
                                  <p className="text-slate-400">No verbatim excerpt in Doc B</p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              /* DETERMINISTIC DIFF VIEWS (Side-by-Side or Unified) */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-slate-500">
                    <Badge variant="neutral" size="sm">
                      Deterministic ({diffResult.stats.algorithm})
                    </Badge>
                    <span>{diffResult.normalizationNote}</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={changesOnly}
                      onChange={(e) => setChangesOnly(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Show changes only</span>
                  </label>
                </div>

                {diffResult.stats.truncated && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                    <Info className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Deterministic diff capped at 5,000 lines per document (omitted{' '}
                      {diffResult.stats.omittedLinesA} lines from Doc A,{' '}
                      {diffResult.stats.omittedLinesB} lines from Doc B).
                    </span>
                  </div>
                )}

                {activeView === 'side-by-side' ? (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="grid grid-cols-2 bg-slate-100 border-b border-slate-200 text-xs font-semibold text-slate-700">
                      <div className="px-3 py-2 border-r border-slate-200 truncate">
                        Doc A: {comparedPair.docA.documentName}
                      </div>
                      <div className="px-3 py-2 truncate">
                        Doc B: {comparedPair.docB.documentName}
                      </div>
                    </div>
                    <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100 font-mono text-xs">
                      {visibleSideBySideRows.length === 0 ? (
                        <div className="p-6 text-center text-slate-500 font-sans">
                          No differences detected between these documents.
                        </div>
                      ) : (
                        visibleSideBySideRows.map((row, idx) => (
                          <div key={idx} className="grid grid-cols-2">
                            <div
                              className={cn(
                                'px-3 py-1 border-r border-slate-200 whitespace-pre-wrap break-words flex gap-2',
                                row.type === 'removed' || row.type === 'modified'
                                  ? 'bg-rose-50 text-rose-900'
                                  : 'bg-white text-slate-700'
                              )}
                            >
                              <span className="w-8 shrink-0 text-slate-400 select-none text-right">
                                {row.leftLineNumber ?? ''}
                              </span>
                              <span className="flex-1">{row.leftText ?? ''}</span>
                            </div>
                            <div
                              className={cn(
                                'px-3 py-1 whitespace-pre-wrap break-words flex gap-2',
                                row.type === 'added' || row.type === 'modified'
                                  ? 'bg-emerald-50 text-emerald-900'
                                  : 'bg-white text-slate-700'
                              )}
                            >
                              <span className="w-8 shrink-0 text-slate-400 select-none text-right">
                                {row.rightLineNumber ?? ''}
                              </span>
                              <span className="flex-1">{row.rightText ?? ''}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden max-h-[520px] overflow-y-auto font-mono text-xs divide-y divide-slate-100">
                    {visibleUnifiedLines.length === 0 ? (
                      <div className="p-6 text-center text-slate-500 font-sans">
                        No differences detected between these documents.
                      </div>
                    ) : (
                      visibleUnifiedLines.map((line, idx) => (
                        <div
                          key={idx}
                          className={cn(
                            'px-3 py-1 whitespace-pre-wrap break-words flex gap-2',
                            line.type === 'added'
                              ? 'bg-emerald-50 text-emerald-900'
                              : line.type === 'removed'
                                ? 'bg-rose-50 text-rose-900'
                                : 'bg-white text-slate-700'
                          )}
                        >
                          <span className="w-8 shrink-0 text-slate-400 select-none text-right">
                            {line.lineA ?? ''}
                          </span>
                          <span className="w-8 shrink-0 text-slate-400 select-none text-right">
                            {line.lineB ?? ''}
                          </span>
                          <span className="w-4 shrink-0 font-bold select-none">
                            {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                          </span>
                          <span className="flex-1">{line.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Reused Document Detail Modal */}
      <DocumentDetailModal
        document={previewDoc}
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        onDeleted={() => {
          setPreviewDoc(null)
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
