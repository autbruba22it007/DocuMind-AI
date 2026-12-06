import { useContext } from 'react'
import { OrganizationContext } from './OrganizationContextDefinition'
import type { OrganizationContextType } from './OrganizationContextDefinition'

export function useOrganization(): OrganizationContextType {
  const context = useContext(OrganizationContext)
  if (!context) {
    throw new Error('useOrganization must be used within an OrganizationProvider')
  }
  return context
}
