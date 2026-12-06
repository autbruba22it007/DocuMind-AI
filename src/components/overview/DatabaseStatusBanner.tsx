import React, { useState } from 'react'
import { Database, ChevronRight, X, Key, Terminal } from 'lucide-react'
import { getSupabaseDiagnostics } from '../../lib/supabase'
import { Badge } from '../ui/Badge'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'

export const DatabaseStatusBanner: React.FC = () => {
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const diagnostics = getSupabaseDiagnostics()

  if (dismissed) return null

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-white/95 text-xs shadow-2xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200/80">
            <Database className="w-3.5 h-3.5 text-indigo-600" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-800">Data Access Layer:</span>
              {diagnostics.isConfigured ? (
                <Badge variant="success" size="sm" dot>
                  Supabase Live ({diagnostics.urlHost})
                </Badge>
              ) : (
                <Badge variant="neutral" size="sm" dot>
                  Development Mode (Mock Fallback)
                </Badge>
              )}
            </div>
            <p className="text-slate-500 mt-0.5 truncate">
              {diagnostics.isConfigured
                ? 'Connected to configured Supabase database with typed service interfaces.'
                : 'Supabase credentials not configured in environment. Using typed repository fallback.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          <button
            onClick={() => setIsModalOpen(true)}
            className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-1 transition-colors"
          >
            <span>{diagnostics.isConfigured ? 'Inspect Connection' : 'Setup Guide'}</span>
            <ChevronRight className="w-3 h-3" />
          </button>
          <button
            onClick={() => setDismissed(true)}
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            aria-label="Dismiss banner"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Supabase Integration & Setup Guide Dialog */}
      <Dialog
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Supabase Integration Status & Setup"
        description="Configuration instructions for connecting DocuMind AI to your PostgreSQL database"
        maxWidth="lg"
      >
        <div className="space-y-4 text-xs">
          {/* Status Diagnostic Card */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">Client Configuration</span>
              <Badge variant={diagnostics.isConfigured ? 'success' : 'warning'} size="sm">
                {diagnostics.isConfigured ? 'Connected' : 'Missing Environment Variables'}
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70 text-slate-600">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold">VITE_SUPABASE_URL</span>
                <span className="font-mono">{diagnostics.hasUrl ? 'Configured' : 'Not set'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold">VITE_SUPABASE_ANON_KEY</span>
                <span className="font-mono">{diagnostics.hasKey ? 'Configured (Public Anon)' : 'Not set'}</span>
              </div>
            </div>
          </div>

          {/* Setup Instructions */}
          <div className="space-y-2">
            <h4 className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-indigo-600" />
              How to configure your local Supabase instance
            </h4>
            <ol className="list-decimal list-inside space-y-1.5 text-slate-600 leading-relaxed pl-1">
              <li>
                Create a <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">.env.local</code> file in the project root:
              </li>
              <pre className="bg-slate-900 text-slate-100 p-2.5 rounded-lg text-[11px] overflow-x-auto font-mono">
{`VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-publishable-key>`}
              </pre>
              <li>
                Review and apply the proposed SQL migrations located in <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">supabase/migrations/</code>.
              </li>
              <li>
                Ensure Row Level Security (RLS) is active so tenants access only their authorized organization records.
              </li>
            </ol>
          </div>

          {/* Security Best Practices Reminder */}
          <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-xl text-amber-800 flex items-start gap-2.5">
            <Key className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Security Notice:</span>
              Never expose the Supabase <code>service_role</code> secret or administrative database passwords in frontend code. Frontend queries must only use the public anonymous key with Row Level Security.
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setIsModalOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
