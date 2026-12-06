import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { SAMPLE_ACTIVITIES } from '../data/sampleData'
import { mapAuditRowToItem } from './mappers'
import type { IActivityService, ServiceResponse } from './types'
import type { ActivityItem } from '../types'

class ActivityService implements IActivityService {
  async getRecentActivity(
    orgId?: string,
    limit = 5
  ): Promise<ServiceResponse<ActivityItem[]>> {
    if (!isSupabaseConfigured || !supabase) {
      return {
        data: SAMPLE_ACTIVITIES.slice(0, limit),
        status: 'success',
        isFromDatabase: false,
        error: null,
      }
    }

    try {
      let query = supabase
        .from('audit_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit)

      if (orgId) {
        query = query.eq('organization_id', orgId)
      }

      const { data, error } = await query

      if (error) {
        return {
          data: SAMPLE_ACTIVITIES.slice(0, limit),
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
        data: data.map((row) => mapAuditRowToItem(row)),
        status: 'success',
        isFromDatabase: true,
        error: null,
      }
    } catch (err) {
      return {
        data: SAMPLE_ACTIVITIES.slice(0, limit),
        status: 'error',
        isFromDatabase: false,
        error: err instanceof Error ? err.message : 'Activity log error',
      }
    }
  }
}

export const activityService = new ActivityService()
