import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { useAuth } from './useAuth'
import type { OrganizationRole } from '../types/database'
import {
  OrganizationContext,
  type Organization,
  type OrganizationMember,
} from './OrganizationContextDefinition'

const DEMO_ORGS: OrganizationMember[] = [
  {
    organization: {
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      name: 'Tenant Alpha Staging',
      slug: 'tenant-alpha-staging',
      tier: 'enterprise',
      settings: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    role: 'owner',
  },
  {
    organization: {
      id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      name: 'Tenant Beta Staging',
      slug: 'tenant-beta-staging',
      tier: 'enterprise',
      settings: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    role: 'owner',
  },
]

export const OrganizationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, session } = useAuth()
  const [organizations, setOrganizations] = useState<OrganizationMember[]>([])
  const [currentOrganization, setCurrentOrganization] = useState<Organization | null>(null)
  const [currentRole, setCurrentRole] = useState<OrganizationRole | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Fetch organizations belonging to the authenticated user
  const fetchUserOrganizations = useCallback(async () => {
    if (!user || (isSupabaseConfigured && !session)) {
      setOrganizations([])
      setCurrentOrganization(null)
      setCurrentRole(null)
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setError(null)

    if (!isSupabaseConfigured || !supabase) {
      setOrganizations(DEMO_ORGS)
      const savedOrgId = localStorage.getItem('documind_active_org_id')
      const active = DEMO_ORGS.find((m) => m.organization.id === savedOrgId) || DEMO_ORGS[0]
      setCurrentOrganization(active.organization)
      setCurrentRole(active.role)
      setIsLoading(false)
      return
    }

    try {
      // 1. Fetch user's organization memberships
      const { data: memberRows, error: memberErr } = await supabase
        .from('organization_members')
        .select('organization_id, role')
        .eq('user_id', user.id)

      if (memberErr) {
        throw memberErr
      }

      if (!memberRows || memberRows.length === 0) {
        setOrganizations([])
        setCurrentOrganization(null)
        setCurrentRole(null)
        setIsLoading(false)
        return
      }

      // 2. Fetch corresponding organizations (scoped safely by RLS)
      const orgIds = memberRows.map((m) => m.organization_id)
      const { data: orgRows, error: orgErr } = await supabase
        .from('organizations')
        .select('*')
        .in('id', orgIds)
        .order('name', { ascending: true })

      if (orgErr) {
        throw orgErr
      }

      const roleMap = new Map<string, OrganizationRole>(
        memberRows.map((m) => [m.organization_id, m.role])
      )

      const members: OrganizationMember[] = (orgRows || []).map((org) => ({
        organization: org,
        role: roleMap.get(org.id) || 'viewer',
      }))

      setOrganizations(members)

      // 3. Resolve active organization (preferring saved preference)
      const savedOrgId = localStorage.getItem('documind_active_org_id')
      const match = members.find((m) => m.organization.id === savedOrgId)

      if (match) {
        setCurrentOrganization(match.organization)
        setCurrentRole(match.role)
      } else if (members.length > 0) {
        setCurrentOrganization(members[0].organization)
        setCurrentRole(members[0].role)
        localStorage.setItem('documind_active_org_id', members[0].organization.id)
      } else {
        setCurrentOrganization(null)
        setCurrentRole(null)
      }
    } catch (err) {
      console.error('[OrgContext] Error loading user organizations:', err)
      setError(err instanceof Error ? err.message : 'Failed to load workspaces')
    } finally {
      setIsLoading(false)
    }
  }, [user, session])

  useEffect(() => {
    let isMounted = true

    if (!user || (isSupabaseConfigured && !session)) {
      return
    }

    const timer = setTimeout(() => {
      if (isMounted) {
        fetchUserOrganizations()
      }
    }, 0)

    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [user, session, fetchUserOrganizations])

  // Switch active organization
  const switchOrganization = useCallback(
    (orgId: string) => {
      const target = organizations.find((m) => m.organization.id === orgId)
      if (target) {
        setCurrentOrganization(target.organization)
        setCurrentRole(target.role)
        localStorage.setItem('documind_active_org_id', target.organization.id)
      } else {
        console.warn(`[OrgContext] Attempted to switch to unauthorized or non-existent org: ${orgId}`)
      }
    },
    [organizations]
  )

  // Create organization via trusted RPC (create_organization_with_owner)
  const createOrganization = useCallback(
    async (
      name: string,
      slug?: string
    ): Promise<{ organization: Organization | null; error: Error | null }> => {
      if (!name || name.trim().length < 2) {
        return {
          organization: null,
          error: new Error('Organization name must be at least 2 characters.'),
        }
      }

      const cleanSlug = (slug || name)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')

      if (!isSupabaseConfigured || !supabase) {
        const newOrg: Organization = {
          id: `org-${Date.now()}`,
          name: name.trim(),
          slug: cleanSlug || `org-${Date.now()}`,
          tier: 'enterprise',
          settings: {},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        const newMember: OrganizationMember = {
          organization: newOrg,
          role: 'owner',
        }
        setOrganizations((prev) => [newMember, ...prev])
        setCurrentOrganization(newOrg)
        setCurrentRole('owner')
        localStorage.setItem('documind_active_org_id', newOrg.id)
        return { organization: newOrg, error: null }
      }

      // Guard: Require an active authenticated session
      if (!user || !session) {
        return {
          organization: null,
          error: new Error(
            'Workspace creation requires a verified email session. Please verify your email and sign in.'
          ),
        }
      }

      try {
        const { data: newOrgId, error: rpcError } = await supabase.rpc('create_organization_with_owner', {
          org_name: name.trim(),
          org_slug: cleanSlug,
          org_tier: 'enterprise',
        })

        if (rpcError) {
          let friendlyError: Error = rpcError
          const errCode = (rpcError as { code?: string }).code
          const errMsg = rpcError.message?.toLowerCase() || ''
          if (errCode === '42501' || errMsg.includes('permission denied')) {
            friendlyError = new Error(
              'Workspace creation requires a verified email session. Please verify your email and sign in.'
            )
          }
          return { organization: null, error: friendlyError }
        }

        // Re-fetch all organizations
        await fetchUserOrganizations()

        // Fetch the newly created org record
        const { data: createdOrg } = await supabase
          .from('organizations')
          .select('*')
          .eq('id', newOrgId)
          .single()

        if (createdOrg) {
          setCurrentOrganization(createdOrg)
          setCurrentRole('owner')
          localStorage.setItem('documind_active_org_id', createdOrg.id)
          return { organization: createdOrg, error: null }
        }

        return { organization: null, error: null }
      } catch (err) {
        return {
          organization: null,
          error: err instanceof Error ? err : new Error('Failed to create organization.'),
        }
      }
    },
    [user, session, fetchUserOrganizations]
  )

  const value = useMemo(
    () => ({
      organizations,
      currentOrganization,
      currentRole,
      isLoading,
      error,
      switchOrganization,
      createOrganization,
      refreshOrganizations: fetchUserOrganizations,
    }),
    [
      organizations,
      currentOrganization,
      currentRole,
      isLoading,
      error,
      switchOrganization,
      createOrganization,
      fetchUserOrganizations,
    ]
  )

  return <OrganizationContext.Provider value={value}>{children}</OrganizationContext.Provider>
}
