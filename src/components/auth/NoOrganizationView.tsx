import React, { useState } from 'react'
import { Building2, Sparkles, ArrowRight, AlertCircle, LogOut } from 'lucide-react'
import { useOrganization, useAuth } from '../../contexts'
import { Card, CardContent } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Badge } from '../ui/Badge'

export const NoOrganizationView: React.FC = () => {
  const { createOrganization } = useOrganization()
  const { user, session, signOut } = useAuth()
  const [orgName, setOrgName] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    if (!session) {
      setErrorMessage(
        'Workspace creation requires a verified email session. Please verify your email and sign in.'
      )
      return
    }

    if (!orgName.trim() || orgName.trim().length < 2) {
      setErrorMessage('Please enter an organization name (at least 2 characters).')
      return
    }

    setIsSubmitting(true)
    try {
      const { error } = await createOrganization(orgName.trim())
      if (error) {
        setErrorMessage(error.message || 'Failed to create organization.')
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'An error occurred.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 selection:bg-indigo-500 selection:text-white">
      <div className="w-full max-w-md space-y-6">
        {/* Top Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 shadow-sm mb-1">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Set Up Your Workspace
            </h1>
            <Badge variant="purple" size="sm">
              New Account
            </Badge>
          </div>
          <p className="text-xs text-slate-500 max-w-xs mx-auto">
            Welcome to DocuMind AI, <span className="font-semibold text-slate-700">{user?.email}</span>. Create your first workspace organization to begin cataloging documents.
          </p>
        </div>

        {/* Creation Card */}
        <Card className="bg-white border-slate-200 shadow-xl p-6 sm:p-7">
          <CardContent className="p-0 space-y-5">
            {errorMessage && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Organization / Company Name
                </label>
                <Input
                  type="text"
                  placeholder="e.g. Acme Corporation"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  leftIcon={Building2}
                  required
                  disabled={isSubmitting}
                  autoFocus
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  You will automatically become the Workspace Owner of this organization.
                </p>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isSubmitting}
                rightIcon={ArrowRight}
                className="w-full font-semibold shadow-sm"
              >
                Create Workspace & Enter Dashboard
              </Button>
            </form>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span className="flex items-center gap-1.5 text-[11px]">
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                Enterprise Multi-Tenant Plan
              </span>
              <button
                type="button"
                onClick={() => signOut()}
                className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 font-medium transition-colors"
              >
                <LogOut className="w-3 h-3" />
                Sign Out
              </button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
