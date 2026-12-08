import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { mapCollectionRowToItem, mapDocumentRowToItem } from './mappers'
import type { ICollectionService, ServiceResponse } from './types'
import type { CollectionItem, DocumentItem } from '../types'

export interface CreateCollectionInput {
  name: string
  description?: string | null
  color?: string | null
}

export interface UpdateCollectionInput {
  name?: string
  description?: string | null
  color?: string | null
}

export interface AddDocumentsToCollectionResult {
  addedCount: number
  skippedDuplicateCount: number
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/
const MAX_COLLECTION_NAME_CHARS = 100

const FALLBACK_COLLECTIONS: CollectionItem[] = [
  {
    id: 'col-1',
    name: 'Legal & Contracts',
    description: 'NDAs, MSAs, and licensing agreements',
    documentCount: 124,
    isDefault: true,
    createdBy: null,
  },
  {
    id: 'col-2',
    name: 'Procurement & Finance',
    description: 'Invoices, POs, and financial audits',
    documentCount: 88,
    createdBy: null,
  },
  {
    id: 'col-3',
    name: 'Security & Compliance',
    description: 'SOC2 reports, HIPAA BAAs, ISO certifications',
    documentCount: 42,
    createdBy: null,
  },
  {
    id: 'col-4',
    name: 'Real Estate & Facilities',
    description: 'Lease agreements, addendums, and permits',
    documentCount: 19,
    createdBy: null,
  },
  {
    id: 'col-5',
    name: 'Supply Chain & Logistics',
    description: 'Bills of lading, shipping manifests, freight records',
    documentCount: 31,
    createdBy: null,
  },
]

function escapeLikeExact(value: string): string {
  return value.replace(/[%_\\]/g, '\\$&')
}

function validateCollectionColor(
  rawColor: string | null | undefined
): { valid: true; color: string | null } | { valid: false; error: string } {
  if (rawColor === undefined || rawColor === null || rawColor.trim() === '') {
    return { valid: true, color: null }
  }
  const trimmed = rawColor.trim()
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    return { valid: false, error: 'Collection color must be a valid 6-digit hex code (e.g. #4F46E5).' }
  }
  return { valid: true, color: trimmed }
}

class CollectionService implements ICollectionService {
  /**
   * Lists organization-scoped collections with real document counts from `collection_documents`.
   * Never falls back to sample collections when Supabase is configured.
   */
  async listCollections(orgId: string): Promise<ServiceResponse<CollectionItem[]>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: FALLBACK_COLLECTIONS,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedOrgId) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization is required to list collections.',
      }
    }

    try {
      const { data: rows, error } = await supabase
        .from('collections')
        .select('*')
        .eq('organization_id', normalizedOrgId)
        .order('name', { ascending: true })

      if (error) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load collections: ${error.message}`,
        }
      }

      if (!rows || rows.length === 0) {
        return {
          data: [],
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      const collectionIds = rows.map((r) => r.id)
      const { data: linkRows, error: linkError } = await supabase
        .from('collection_documents')
        .select('collection_id')
        .eq('organization_id', normalizedOrgId)
        .in('collection_id', collectionIds)

      if (linkError) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load collection document counts: ${linkError.message}`,
        }
      }

      const countsByCollection = new Map<string, number>()
      for (const link of linkRows ?? []) {
        countsByCollection.set(
          link.collection_id,
          (countsByCollection.get(link.collection_id) ?? 0) + 1
        )
      }

      const items: CollectionItem[] = rows.map((row) => ({
        ...mapCollectionRowToItem(row, countsByCollection.get(row.id) ?? 0),
        createdBy: row.created_by ?? null,
      }))

      return {
        data: items,
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error while loading collections.',
      }
    }
  }

  /**
   * Preserved interface method delegating to `listCollections`.
   */
  async getCollections(orgId?: string): Promise<ServiceResponse<CollectionItem[]>> {
    return this.listCollections(orgId ?? '')
  }

  /**
   * Creates a new organization-scoped collection after enforcing case-insensitive name uniqueness.
   */
  async createCollection(
    orgId: string,
    userId: string,
    input: CreateCollectionInput
  ): Promise<ServiceResponse<CollectionItem | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const normalizedOrgId = orgId?.trim() ?? ''
    const normalizedUserId = userId?.trim() ?? ''
    const trimmedName = input.name?.trim() ?? ''

    if (!normalizedOrgId || !normalizedUserId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Active organization and authenticated user are required to create a collection.',
      }
    }

    if (!trimmedName || trimmedName.length > MAX_COLLECTION_NAME_CHARS) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: `Collection name must be between 1 and ${MAX_COLLECTION_NAME_CHARS} characters.`,
      }
    }

    const colorCheck = validateCollectionColor(input.color)
    if (!colorCheck.valid) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: colorCheck.error,
      }
    }

    try {
      // Service-level case-insensitive duplicate name check within the organization
      const { data: existing, error: dupError } = await supabase
        .from('collections')
        .select('id')
        .eq('organization_id', normalizedOrgId)
        .ilike('name', escapeLikeExact(trimmedName))
        .limit(1)

      if (dupError) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to validate collection name: ${dupError.message}`,
        }
      }

      if (existing && existing.length > 0) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `A collection named "${trimmedName}" already exists in this workspace.`,
        }
      }

      const trimmedDesc = input.description?.trim() ? input.description.trim() : null

      const { data, error } = await supabase
        .from('collections')
        .insert({
          organization_id: normalizedOrgId,
          name: trimmedName,
          description: trimmedDesc,
          color: colorCheck.color,
          created_by: normalizedUserId,
        })
        .select('*')
        .single()

      if (error || !data) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: error
            ? `Failed to create collection: ${error.message}`
            : 'Collection creation returned no data.',
        }
      }

      return {
        data: {
          ...mapCollectionRowToItem(data, 0),
          createdBy: data.created_by ?? null,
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
        error: err instanceof Error ? err.message : 'Unexpected error while creating collection.',
      }
    }
  }

  /**
   * Updates name, description, and/or color of an organization-scoped collection.
   */
  async updateCollection(
    collectionId: string,
    orgId: string,
    input: UpdateCollectionInput
  ): Promise<ServiceResponse<CollectionItem | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const normalizedColId = collectionId?.trim() ?? ''
    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedColId || !normalizedOrgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Collection ID and active organization are required.',
      }
    }

    const updates: {
      name?: string
      description?: string | null
      color?: string | null
    } = {}

    if (input.name !== undefined) {
      const trimmedName = input.name.trim()
      if (!trimmedName || trimmedName.length > MAX_COLLECTION_NAME_CHARS) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Collection name must be between 1 and ${MAX_COLLECTION_NAME_CHARS} characters.`,
        }
      }
      updates.name = trimmedName
    }

    if (input.description !== undefined) {
      updates.description = input.description?.trim() ? input.description.trim() : null
    }

    if (input.color !== undefined) {
      const colorCheck = validateCollectionColor(input.color)
      if (!colorCheck.valid) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: colorCheck.error,
        }
      }
      updates.color = colorCheck.color
    }

    if (Object.keys(updates).length === 0) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'No collection changes were provided.',
      }
    }

    try {
      if (updates.name) {
        const { data: existing, error: dupError } = await supabase
          .from('collections')
          .select('id')
          .eq('organization_id', normalizedOrgId)
          .neq('id', normalizedColId)
          .ilike('name', escapeLikeExact(updates.name))
          .limit(1)

        if (dupError) {
          return {
            data: null,
            status: 'error',
            isFromDatabase: false,
            error: `Failed to validate collection name: ${dupError.message}`,
          }
        }

        if (existing && existing.length > 0) {
          return {
            data: null,
            status: 'error',
            isFromDatabase: false,
            error: `A collection named "${updates.name}" already exists in this workspace.`,
          }
        }
      }

      const { data, error } = await supabase
        .from('collections')
        .update(updates)
        .eq('id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .select('*')
        .maybeSingle()

      if (error) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to update collection: ${error.message}`,
        }
      }

      if (!data) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'Collection not found or you do not have permission to update it.',
        }
      }

      const { count } = await supabase
        .from('collection_documents')
        .select('id', { count: 'exact', head: true })
        .eq('collection_id', normalizedColId)
        .eq('organization_id', normalizedOrgId)

      return {
        data: {
          ...mapCollectionRowToItem(data, typeof count === 'number' ? count : 0),
          createdBy: data.created_by ?? null,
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
        error: err instanceof Error ? err.message : 'Unexpected error while updating collection.',
      }
    }
  }

  /**
   * Deletes an organization-scoped collection.
   * Database cascade removes `collection_documents` links only; original documents are preserved.
   */
  async deleteCollection(collectionId: string, orgId: string): Promise<ServiceResponse<boolean>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const normalizedColId = collectionId?.trim() ?? ''
    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedColId || !normalizedOrgId) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Collection ID and active organization are required to delete a collection.',
      }
    }

    try {
      const { data: deletedRows, error } = await supabase
        .from('collections')
        .delete()
        .eq('id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .select('id')

      if (error) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to delete collection: ${error.message}`,
        }
      }

      if (!deletedRows || deletedRows.length === 0) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: 'Collection not found or you do not have permission to delete it.',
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
        error: err instanceof Error ? err.message : 'Unexpected error while deleting collection.',
      }
    }
  }

  /**
   * Retrieves documents belonging to an organization-scoped collection.
   */
  async getCollectionDocuments(
    collectionId: string,
    orgId: string
  ): Promise<ServiceResponse<DocumentItem[]>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: [],
        status: 'empty',
        isFromDatabase: false,
        error: null,
      }
    }

    const normalizedColId = collectionId?.trim() ?? ''
    const normalizedOrgId = orgId?.trim() ?? ''
    if (!normalizedColId || !normalizedOrgId) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: 'Collection ID and active organization are required.',
      }
    }

    try {
      const { data: collection, error: colError } = await supabase
        .from('collections')
        .select('id, name')
        .eq('id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .maybeSingle()

      if (colError) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to verify collection: ${colError.message}`,
        }
      }

      if (!collection) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: 'Collection not found or access denied.',
        }
      }

      const { data: links, error: linkError } = await supabase
        .from('collection_documents')
        .select('document_id, created_at')
        .eq('collection_id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .order('created_at', { ascending: false })

      if (linkError) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load collection memberships: ${linkError.message}`,
        }
      }

      if (!links || links.length === 0) {
        return {
          data: [],
          status: 'empty',
          isFromDatabase: true,
          error: null,
        }
      }

      const orderedDocIds = links.map((l) => l.document_id)
      const { data: docRows, error: docError } = await supabase
        .from('documents')
        .select('*')
        .eq('organization_id', normalizedOrgId)
        .in('id', orderedDocIds)

      if (docError) {
        return {
          data: [],
          status: 'error',
          isFromDatabase: false,
          error: `Failed to load collection documents: ${docError.message}`,
        }
      }

      const byId = new Map((docRows ?? []).map((d) => [d.id, d]))
      const items = orderedDocIds
        .map((id) => byId.get(id))
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .map((row) => mapDocumentRowToItem(row, collection.name))

      return {
        data: items,
        status: items.length > 0 ? 'success' : 'empty',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: [],
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error loading collection documents.',
      }
    }
  }

  /**
   * Links organization-owned documents to a collection, skipping duplicates safely.
   */
  async addDocumentsToCollection(
    collectionId: string,
    orgId: string,
    documentIds: string[]
  ): Promise<ServiceResponse<AddDocumentsToCollectionResult | null>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const normalizedColId = collectionId?.trim() ?? ''
    const normalizedOrgId = orgId?.trim() ?? ''
    const uniqueDocIds = Array.from(
      new Set((documentIds ?? []).map((id) => id?.trim()).filter((id): id is string => Boolean(id)))
    )

    if (!normalizedColId || !normalizedOrgId) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Collection ID and active organization are required.',
      }
    }

    if (uniqueDocIds.length === 0) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: 'Select at least one document to add to the collection.',
      }
    }

    try {
      const { data: collection, error: colError } = await supabase
        .from('collections')
        .select('id')
        .eq('id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .maybeSingle()

      if (colError) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to verify collection: ${colError.message}`,
        }
      }

      if (!collection) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'Collection not found or access denied.',
        }
      }

      // Ensure all target documents belong to the same organization
      const { data: orgDocs, error: docsError } = await supabase
        .from('documents')
        .select('id')
        .eq('organization_id', normalizedOrgId)
        .in('id', uniqueDocIds)

      if (docsError) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to verify documents: ${docsError.message}`,
        }
      }

      if ((orgDocs ?? []).length !== uniqueDocIds.length) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: 'One or more selected documents were not found in this organization.',
        }
      }

      // Check existing memberships to avoid redundant inserts
      const { data: existingLinks, error: existingError } = await supabase
        .from('collection_documents')
        .select('document_id')
        .eq('collection_id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .in('document_id', uniqueDocIds)

      if (existingError) {
        return {
          data: null,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to check existing collection memberships: ${existingError.message}`,
        }
      }

      const existingSet = new Set((existingLinks ?? []).map((l) => l.document_id))
      const toInsert = uniqueDocIds.filter((id) => !existingSet.has(id))
      let skippedDuplicateCount = uniqueDocIds.length - toInsert.length

      if (toInsert.length === 0) {
        return {
          data: {
            addedCount: 0,
            skippedDuplicateCount,
          },
          status: 'success',
          isFromDatabase: true,
          error: null,
        }
      }

      const rowsToInsert = toInsert.map((docId) => ({
        organization_id: normalizedOrgId,
        collection_id: normalizedColId,
        document_id: docId,
      }))

      const { error: insertError } = await supabase
        .from('collection_documents')
        .insert(rowsToInsert)

      if (!insertError) {
        return {
          data: {
            addedCount: toInsert.length,
            skippedDuplicateCount,
          },
          status: 'success',
          isFromDatabase: true,
          error: null,
        }
      }

      // Handle concurrent unique constraint violation (23505) per row without masking real errors
      if ((insertError as { code?: string }).code === '23505') {
        let addedCount = 0
        for (const row of rowsToInsert) {
          const { error: singleError } = await supabase.from('collection_documents').insert(row)
          if (!singleError) {
            addedCount += 1
          } else if ((singleError as { code?: string }).code === '23505') {
            skippedDuplicateCount += 1
          } else {
            return {
              data: null,
              status: 'error',
              isFromDatabase: false,
              error: `Failed to add document to collection: ${singleError.message}`,
            }
          }
        }
        return {
          data: {
            addedCount,
            skippedDuplicateCount,
          },
          status: 'success',
          isFromDatabase: true,
          error: null,
        }
      }

      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: `Failed to add documents to collection: ${insertError.message}`,
      }
    } catch (err) {
      return {
        data: null,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unexpected error adding documents to collection.',
      }
    }
  }

  /**
   * Unlinks a document from a collection without deleting the underlying document.
   */
  async removeDocumentFromCollection(
    collectionId: string,
    orgId: string,
    documentId: string
  ): Promise<ServiceResponse<boolean>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Supabase client is not configured in this environment.',
      }
    }

    const normalizedColId = collectionId?.trim() ?? ''
    const normalizedOrgId = orgId?.trim() ?? ''
    const normalizedDocId = documentId?.trim() ?? ''

    if (!normalizedColId || !normalizedOrgId || !normalizedDocId) {
      return {
        data: false,
        status: 'error',
        isFromDatabase: false,
        error: 'Collection ID, organization ID, and document ID are required.',
      }
    }

    try {
      const { data: deletedLinks, error } = await supabase
        .from('collection_documents')
        .delete()
        .eq('collection_id', normalizedColId)
        .eq('organization_id', normalizedOrgId)
        .eq('document_id', normalizedDocId)
        .select('id')

      if (error) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: `Failed to remove document from collection: ${error.message}`,
        }
      }

      if (!deletedLinks || deletedLinks.length === 0) {
        return {
          data: false,
          status: 'error',
          isFromDatabase: false,
          error: 'Document membership not found or you do not have permission to remove it.',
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
        error: err instanceof Error ? err.message : 'Unexpected error removing document from collection.',
      }
    }
  }
}

export const collectionService = new CollectionService()
