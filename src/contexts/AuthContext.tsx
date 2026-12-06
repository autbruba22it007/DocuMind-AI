import React, { useEffect, useState, useMemo, useCallback } from 'react'
import type { User, Session } from '@supabase/supabase-js'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { AuthContext } from './AuthContextDefinition'

const DEMO_STORAGE_KEY = 'documind_demo_user'

function getInitialDemoUser(): User | null {
  if (!isSupabaseConfigured || !supabase) {
    const savedDemo = localStorage.getItem(DEMO_STORAGE_KEY)
    if (savedDemo) {
      try {
        return JSON.parse(savedDemo)
      } catch {
        localStorage.removeItem(DEMO_STORAGE_KEY)
      }
    }
  }
  return null
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(getInitialDemoUser)
  const [session, setSession] = useState<Session | null>(null)
  const [lastRegisteredEmail, setLastRegisteredEmail] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(isSupabaseConfigured && supabase))

  // Initial Session Hydration & Auth State Listener
  useEffect(() => {
    let isMounted = true

    if (!isSupabaseConfigured || !supabase) {
      return
    }

    // 1. Fetch existing active session on initial load
    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession }, error }) => {
        if (!isMounted) return
        if (error) {
          console.warn('[Auth] Failed to restore session:', error.message)
          setUser(null)
          setSession(null)
        } else {
          setSession(initialSession)
          setUser(initialSession?.user ?? null)
        }
        setIsLoading(false)
      })
      .catch((err) => {
        if (!isMounted) return
        console.error('[Auth] Unexpected error resolving session:', err)
        setIsLoading(false)
      })

    // 2. Subscribe to Supabase auth events
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      if (!isMounted) return
      setSession(currentSession)
      setUser(currentSession?.user ?? null)
      setIsLoading(false)
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

  // Sign In
  const signIn = useCallback(
    async (email: string, password: string): Promise<{ error: Error | null }> => {
      setIsLoading(true)

      // Fallback if Supabase is unconfigured
      if (!isSupabaseConfigured || !supabase) {
        const mockUser: User = {
          id: '11111111-1111-1111-1111-111111111111',
          app_metadata: {},
          user_metadata: { name: email.split('@')[0].replace(/[._]/g, ' ') },
          aud: 'authenticated',
          created_at: new Date().toISOString(),
          email: email.trim().toLowerCase(),
        } as User

        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(mockUser))
        setUser(mockUser)
        setSession(null)
        setIsLoading(false)
        return { error: null }
      }

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        })

        if (error) {
          setIsLoading(false)
          return { error }
        }

        setUser(data.user)
        setSession(data.session)
        setIsLoading(false)
        return { error: null }
      } catch (err) {
        setIsLoading(false)
        return {
          error: err instanceof Error ? err : new Error('An unexpected error occurred during sign in.'),
        }
      }
    },
    []
  )

  // Sign Up
  const signUp = useCallback(
    async (
      email: string,
      password: string,
      name?: string
    ): Promise<{ error: Error | null; requiresEmailConfirmation?: boolean }> => {
      setIsLoading(true)

      const normalizedEmail = email.trim().toLowerCase()
      setLastRegisteredEmail(normalizedEmail)

      if (!isSupabaseConfigured || !supabase) {
        const mockUser: User = {
          id: '11111111-1111-1111-1111-111111111111',
          app_metadata: {},
          user_metadata: { name: name?.trim() || email.split('@')[0] },
          aud: 'authenticated',
          created_at: new Date().toISOString(),
          email: normalizedEmail,
        } as User

        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(mockUser))
        setUser(mockUser)
        setSession(null)
        setIsLoading(false)
        return { error: null, requiresEmailConfirmation: false }
      }

      try {
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            data: {
              name: name?.trim() || email.split('@')[0],
            },
          },
        })

        if (error) {
          setIsLoading(false)
          return { error }
        }

        // When email confirmation is enabled in Supabase, signUp returns data.user
        // with unconfirmed email and data.session is null. In this state, the user
        // must NOT be treated as actively authenticated.
        const requiresEmailConfirmation = Boolean(data.user && !data.session)

        if (requiresEmailConfirmation) {
          setUser(null)
          setSession(null)
          setIsLoading(false)
          return { error: null, requiresEmailConfirmation: true }
        }

        setUser(data.user)
        setSession(data.session)
        setIsLoading(false)
        return { error: null, requiresEmailConfirmation: false }
      } catch (err) {
        setIsLoading(false)
        return {
          error: err instanceof Error ? err : new Error('An unexpected error occurred during sign up.'),
        }
      }
    },
    []
  )

  // Sign Out
  const signOut = useCallback(async (): Promise<void> => {
    setIsLoading(true)
    localStorage.removeItem(DEMO_STORAGE_KEY)
    localStorage.removeItem('documind_active_org_id')
    setLastRegisteredEmail(null)

    if (supabase) {
      try {
        await supabase.auth.signOut()
      } catch (err) {
        console.error('[Auth] Error executing Supabase signOut:', err)
      }
    }

    setUser(null)
    setSession(null)
    setIsLoading(false)
  }, [])

  const value = useMemo(
    () => ({
      user,
      session,
      isLoading,
      isConfigured: isSupabaseConfigured,
      lastRegisteredEmail,
      signIn,
      signUp,
      signOut,
    }),
    [user, session, isLoading, lastRegisteredEmail, signIn, signUp, signOut]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
