import { createContext } from 'react'
import type { Database, OrganizationRole } from '../types/database'

export type Organization = Database['public']['Tables']['organizations']['Row']

export interface OrganizationMember {
  organization: Organization
  role: OrganizationRole
}

export interface OrganizationContextType {
  organizations: OrganizationMember[]
  currentOrganization: Organization | null
  currentRole: OrganizationRole | null
  isLoading: boolean
  error: string | null
  switchOrganization: (orgId: string) => void
  createOrganization: (name: string, slug?: string) => Promise<{ organization: Organization | null; error: Error | null }>
  refreshOrganizations: () => Promise<void>
}

export const OrganizationContext = createContext<OrganizationContextType | undefined>(undefined)
