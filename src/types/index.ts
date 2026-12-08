export type NavigationTab =
  | 'overview'
  | 'documents'
  | 'ai-assistant'
  | 'collections'
  | 'extraction-studio'
  | 'comparisons'
  | 'workflows'
  | 'analytics'
  | 'review-queue'
  | 'settings'

export type DocumentStatus = 'processed' | 'processing' | 'review_required' | 'failed'

export type FileType = 'PDF' | 'DOCX' | 'XLSX' | 'SCAN' | 'IMAGE'

export interface DocumentItem {
  id: string
  name: string
  size: string
  fileType: FileType
  collection: string
  uploadedAt: string
  status: DocumentStatus
  confidenceScore: number
  pages: number
  extractedEntities: number
  tags?: string[]
  storagePath?: string | null
  uploadedBy?: string | null
}

export interface CollectionItem {
  id: string
  name: string
  description?: string
  color?: string
  documentCount?: number
  isDefault?: boolean
  createdBy?: string | null
  createdAt?: string
}

export interface ActivityItem {
  id: string
  user: {
    name: string
    avatar: string
    role: string
  }
  action: string
  target: string
  timestamp: string
  type: 'upload' | 'extraction' | 'review' | 'workflow' | 'system'
}

export interface MetricCardData {
  id: string
  title: string
  value: string
  change: {
    value: string
    positive: boolean
    label: string
  }
  description: string
  iconName: 'files' | 'checkCircle' | 'gitBranch' | 'alertCircle'
  subtext?: string
}

export interface ProcessingChartPoint {
  day: string
  ingested: number
  processed: number
  accuracy: number
}

export interface NotificationItem {
  id: string
  title: string
  message: string
  timestamp: string
  read: boolean
  type: 'success' | 'warning' | 'info' | 'error'
}

export interface AIQuerySuggestion {
  id: string
  prompt: string
  category: string
}
