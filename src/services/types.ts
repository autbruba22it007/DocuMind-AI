import type {
  DocumentItem,
  CollectionItem,
  MetricCardData,
  ProcessingChartPoint,
  ActivityItem,
} from '../types'

export type ServiceStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error'

export interface ServiceResponse<T> {
  data: T
  status: ServiceStatus
  isFromDatabase: boolean
  error: string | null
}

export interface IDocumentService {
  getRecentDocuments(orgId?: string, limit?: number): Promise<ServiceResponse<DocumentItem[]>>
  getDocumentById(id: string, orgId?: string): Promise<ServiceResponse<DocumentItem | null>>
  searchDocuments(query: string, orgId: string, limit?: number): Promise<ServiceResponse<DocumentItem[]>>
  getSignedPreviewUrl(storagePath: string, expiresIn?: number): Promise<ServiceResponse<string | null>>
  downloadDocument(storagePath: string, fileName: string): Promise<ServiceResponse<boolean>>
  createDocument(doc: Partial<DocumentItem>, orgId?: string): Promise<ServiceResponse<DocumentItem>>
  uploadDocument(
    file: File,
    orgId: string,
    userId: string,
    collectionName?: string
  ): Promise<ServiceResponse<DocumentItem>>
  deleteDocument(id: string, orgId?: string, storagePath?: string | null): Promise<ServiceResponse<boolean>>
}

export interface ICollectionService {
  getCollections(orgId?: string): Promise<ServiceResponse<CollectionItem[]>>
}

export interface IMetricsService {
  getDashboardMetrics(orgId?: string): Promise<ServiceResponse<MetricCardData[]>>
  getProcessingActivity(
    timeRange: '7d' | '30d' | '90d',
    orgId?: string
  ): Promise<ServiceResponse<ProcessingChartPoint[]>>
}

export interface IActivityService {
  getRecentActivity(orgId?: string, limit?: number): Promise<ServiceResponse<ActivityItem[]>>
}
