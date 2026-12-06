import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database'

const rawSupabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
// Strip any trailing slash or accidental /rest/v1 suffix from copied dashboard URLs
const supabaseUrl = rawSupabaseUrl?.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '')
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/**
 * Validates if Supabase credentials are provided and not dummy placeholders.
 */
export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  supabaseUrl.trim() !== '' &&
  supabaseAnonKey.trim() !== '' &&
  !supabaseUrl.includes('your-project') &&
  !supabaseAnonKey.includes('your-anon-key-here')
)

/**
 * Safe Supabase client initialization.
 * If credentials are not present in .env.local, returns null rather than
 * throwing a runtime exception that breaks the frontend preview.
 */
export const supabase: SupabaseClient<Database> | null = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null

export interface SupabaseConfigStatus {
  isConfigured: boolean
  hasUrl: boolean
  hasKey: boolean
  urlHost: string | null
  mode: 'connected' | 'demo-fallback'
}

/**
 * Returns configuration diagnostics for developer awareness and status badges.
 */
export function getSupabaseDiagnostics(): SupabaseConfigStatus {
  let urlHost: string | null = null
  if (supabaseUrl) {
    try {
      urlHost = new URL(supabaseUrl).host
    } catch {
      urlHost = 'invalid-url'
    }
  }

  return {
    isConfigured: isSupabaseConfigured,
    hasUrl: Boolean(supabaseUrl),
    hasKey: Boolean(supabaseAnonKey),
    urlHost,
    mode: isSupabaseConfigured ? 'connected' : 'demo-fallback',
  }
}
