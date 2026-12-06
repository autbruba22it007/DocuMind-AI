import React from 'react'
import {
  FileText,
  Sparkles,
  FolderTree,
  ScanText,
  GitCompare,
  GitBranch,
  BarChart3,
  ClipboardCheck,
  Settings,
  ArrowLeft,
  Construction,
} from 'lucide-react'
import type { NavigationTab } from '../../types'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Card } from '../ui/Card'

interface FeaturePlaceholderProps {
  tab: NavigationTab
  onBackToOverview: () => void
}

export const FeaturePlaceholder: React.FC<FeaturePlaceholderProps> = ({
  tab,
  onBackToOverview,
}) => {
  const getTabConfig = () => {
    switch (tab) {
      case 'documents':
        return {
          title: 'Document Catalog & File Manager',
          icon: FileText,
          description:
            'Central repository for all enterprise documents with tag management, collection assignments, and faceted metadata filtering.',
        }
      case 'ai-assistant':
        return {
          title: 'AI Assistant',
          icon: Sparkles,
          description:
            'Interactive conversational intelligence for cross-document queries, citation grounding, and multi-document synthesis.',
        }
      case 'collections':
        return {
          title: 'Collections',
          icon: FolderTree,
          description:
            'Organize workspace documents by business unit, compliance scope, and retention policies.',
        }
      case 'extraction-studio':
        return {
          title: 'Extraction Studio',
          icon: ScanText,
          description:
            'Define structured extraction schemas, review OCR outputs, and configure field-level extraction rules.',
        }
      case 'comparisons':
        return {
          title: 'Document Comparisons',
          icon: GitCompare,
          description:
            'Compare document versions side-by-side and highlight clause or value changes.',
        }
      case 'workflows':
        return {
          title: 'Automated Workflows',
          icon: GitBranch,
          description:
            'Trigger downstream webhooks, exports, and automated routing rules when documents are processed.',
        }
      case 'analytics':
        return {
          title: 'Usage Analytics',
          icon: BarChart3,
          description:
            'Track processing volume, OCR resolution mix, and workspace usage trends over time.',
        }
      case 'review-queue':
        return {
          title: 'Review Queue',
          icon: ClipboardCheck,
          description:
            'Triage documents flagged for review and validate extracted fields before approval.',
        }
      case 'settings':
        return {
          title: 'Workspace Settings',
          icon: Settings,
          description:
            'Manage workspace preferences, team access, and integration settings.',
        }
      default:
        return {
          title: 'Coming Soon',
          icon: Construction,
          description: 'This module is currently in development.',
        }
    }
  }

  const config = getTabConfig()
  const Icon = config.icon

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between pb-4 border-b border-slate-200">
        <Button
          variant="outline"
          size="sm"
          leftIcon={ArrowLeft}
          onClick={onBackToOverview}
        >
          Back to Overview
        </Button>
        <Badge variant="purple" size="sm">
          Coming Soon
        </Badge>
      </div>

      <Card className="p-8 sm:p-12 text-center bg-white border border-slate-200/90 shadow-sm flex flex-col items-center">
        <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-5 shadow-xs">
          <Icon className="w-8 h-8 text-indigo-600" />
        </div>

        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
          {config.title}
        </h2>

        <p className="text-sm text-slate-500 max-w-lg mt-3 leading-relaxed">
          {config.description}
        </p>

        <div className="mt-8 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 max-w-md text-left flex items-start gap-3">
          <Construction className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-slate-800">Coming Soon: </span>
            This feature is not yet enabled in your workspace. Use Overview to upload, preview,
            search, and extract text from your documents.
          </div>
        </div>

        <div className="mt-6 flex items-center gap-3">
          <Button variant="primary" size="sm" onClick={onBackToOverview}>
            Return to Dashboard Overview
          </Button>
        </div>
      </Card>
    </div>
  )
}
