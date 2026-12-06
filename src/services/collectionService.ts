import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { mapCollectionRowToItem } from './mappers'
import type { ICollectionService, ServiceResponse } from './types'
import type { CollectionItem } from '../types'

const FALLBACK_COLLECTIONS: CollectionItem[] = [
  { id: 'col-1', name: 'Legal & Contracts', description: 'NDAs, MSAs, and licensing agreements', documentCount: 124, isDefault: true },
  { id: 'col-2', name: 'Procurement & Finance', description: 'Invoices, POs, and financial audits', documentCount: 88 },
  { id: 'col-3', name: 'Security & Compliance', description: 'SOC2 reports, HIPAA BAAs, ISO certifications', documentCount: 42 },
  { id: 'col-4', name: 'Real Estate & Facilities', description: 'Lease agreements, addendums, and permits', documentCount: 19 },
  { id: 'col-5', name: 'Supply Chain & Logistics', description: 'Bills of lading, shipping manifests, freight records', documentCount: 31 },
]

class CollectionService implements ICollectionService {
  async getCollections(orgId?: string): Promise<ServiceResponse<CollectionItem[]>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: FALLBACK_COLLECTIONS,
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    try {
      let query = supabase
        .from('collections')
        .select('*')
        .order('name', { ascending: true })

      if (orgId) {
        query = query.eq('organization_id', orgId)
      }

      const { data, error } = await query

      if (error) {
        return {
          data: FALLBACK_COLLECTIONS,
          status: 'error',
          isFromDatabase: false,
          error: error.message,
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
        data: data.map((row) => mapCollectionRowToItem(row)),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: FALLBACK_COLLECTIONS,
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Unknown collection error',
      }
    }
  }
}

export const collectionService = new CollectionService()
