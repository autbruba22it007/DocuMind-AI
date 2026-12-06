import type { Database } from '../types/database'
import type { DocumentItem, ActivityItem, CollectionItem } from '../types'

type DocumentRow = Database['public']['Tables']['documents']['Row']
type AuditEventRow = Database['public']['Tables']['audit_events']['Row']
type CollectionRow = Database['public']['Tables']['collections']['Row']

/**
 * Converts a raw byte size into a human-readable string (e.g. 4.8 MB).
 */
export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const dm = decimals < 0 ? 0 : decimals
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`
}

/**
 * Maps a Supabase `documents` row to the UI `DocumentItem`.
 */
export function mapDocumentRowToItem(
  row: DocumentRow,
  collectionName = 'General'
): DocumentItem {
  return {
    id: row.id,
    name: row.name,
    size: formatBytes(row.file_size_bytes),
    fileType: row.file_type,
    collection: collectionName,
    uploadedAt: new Date(row.created_at).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
    status: row.status === 'uploading' ? 'processing' : row.status,
    confidenceScore: row.confidence_score ? Number(row.confidence_score) : 95.0,
    pages: row.pages,
    extractedEntities: row.extracted_entities_count,
    tags: row.tags || [],
    storagePath: row.storage_path,
    uploadedBy: row.uploaded_by,
  }
}

/**
 * Maps a Supabase `audit_events` row to the UI `ActivityItem`.
 */
export function mapAuditRowToItem(row: AuditEventRow): ActivityItem {
  return {
    id: row.id,
    user: {
      name: row.actor_name,
      avatar: row.actor_avatar || row.actor_name.slice(0, 2).toUpperCase(),
      role: row.actor_role || 'Member',
    },
    action: row.action,
    target: row.target,
    timestamp: new Date(row.created_at).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }),
    type: row.event_type,
  }
}

/**
 * Maps a Supabase `collections` row to the UI `CollectionItem`.
 */
export function mapCollectionRowToItem(
  row: CollectionRow,
  docCount = 0
): CollectionItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description || undefined,
    color: row.color || undefined,
    isDefault: row.is_default,
    documentCount: docCount,
    createdAt: row.created_at,
  }
}
