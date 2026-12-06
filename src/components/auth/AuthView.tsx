import React, { useState } from 'react'
import {
  Sparkles,
  Lock,
  Mail,
  User,
  LogIn,
  UserPlus,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  ChevronDown,
} from 'lucide-react'
import { useAuth } from '../../contexts'
import { Card, CardContent } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Badge } from '../ui/Badge'

type AuthMode = 'signin' | 'signup'

interface StagingPersona {
  name: string
  email: string
  role: string
  org: string
}

/**
 * Staging personas are only exposed when explicitly enabled via Vite environment flag.
 * In production or environments where VITE_ENABLE_TEST_PERSONAS is not 'true',
 * this evaluates to false and the entire block is tree-shaken from the production bundle.
 */
const isTestPersonasEnabled = import.meta.env.VITE_ENABLE_TEST_PERSONAS === 'true'

const STAGING_PERSONAS: StagingPersona[] = isTestPersonasEnabled
  ? [
      { name: 'Owner Alpha', email: 'owner_a@test.local', role: 'Owner', org: 'Tenant Alpha' },
      { name: 'Admin Alpha', email: 'admin_a@test.local', role: 'Admin', org: 'Tenant Alpha' },
      { name: 'Analyst Alpha', email: 'analyst_a@test.local', role: 'Analyst', org: 'Tenant Alpha' },
      { name: 'Viewer Alpha', email: 'viewer_a@test.local', role: 'Viewer', org: 'Tenant Alpha' },
      { name: 'Outsider Beta', email: 'outsider_b@test.local', role: 'Owner', org: 'Tenant Beta' },
    ]
  : []

export const AuthView: React.FC = () => {
  const { signIn, signUp, isConfigured } = useAuth()
  const [mode, setMode] = useState<AuthMode>('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showPersonaPicker, setShowPersonaPicker] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setSuccessMessage(null)

    if (!email.trim() || !password.trim()) {
      setErrorMessage('Please provide both an email address and a password.')
      return
    }

    if (mode === 'signup' && password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.')
      return
    }

    setIsSubmitting(true)

    try {
      if (mode === 'signin') {
        const { error } = await signIn(email, password)
        if (error) {
          setErrorMessage(error.message || 'Invalid email or password.')
        }
      } else {
        const result = await signUp(email, password, name)
        if (result.error) {
          setErrorMessage(result.error.message || 'Failed to create account.')
        } else if (result.requiresEmailConfirmation) {
          setSuccessMessage(
            'Registration successful! Please check your email to verify your account before signing in to set up your workspace.'
          )
          setPassword('')
          setMode('signin')
        } else {
          setSuccessMessage('Account registered successfully!')
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'An unexpected error occurred.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSelectPersona = (persona: StagingPersona) => {
    setEmail(persona.email)
    setErrorMessage(null)
    setSuccessMessage(null)
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 flex flex-col justify-center items-center p-4 sm:p-6 selection:bg-indigo-500 selection:text-white">
      {/* Background radial glow */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_var(--tw-gradient-stops))] from-indigo-500/10 via-transparent to-transparent pointer-events-none" />

      <div className="w-full max-w-md relative z-10 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-indigo-600/20 border border-indigo-400/30 text-indigo-400 shadow-inner mb-1">
            <Sparkles className="w-6 h-6 animate-pulse" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-white">
              DocuMind AI
            </h1>
            <Badge variant="purple" size="sm" className="bg-indigo-500/20 text-indigo-200 border-indigo-400/30">
              SaaS v2.0
            </Badge>
          </div>
          <p className="text-xs text-slate-400 max-w-xs mx-auto">
            Neural document intelligence, multi-tenant workspace isolation, and automated entity extraction.
          </p>
        </div>

        {/* Authentication Card */}
        <Card className="bg-white/95 backdrop-blur-md border-slate-200 shadow-2xl p-6 sm:p-7">
          <CardContent className="p-0 space-y-5">
            {/* Mode Switcher Tabs */}
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('signin')
                  setErrorMessage(null)
                  setSuccessMessage(null)
                }}
                className={`py-2 rounded-lg transition-all ${
                  mode === 'signin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup')
                  setErrorMessage(null)
                  setSuccessMessage(null)
                }}
                className={`py-2 rounded-lg transition-all ${
                  mode === 'signup'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Error & Success Messages */}
            {errorMessage && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200/80 flex items-start gap-2.5 text-xs text-rose-700 animate-fade-in">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                <span className="leading-relaxed">{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200/80 flex items-start gap-2.5 text-xs text-emerald-800 animate-fade-in">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                <span className="leading-relaxed">{successMessage}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <Input
                    type="text"
                    placeholder="e.g. Sarah Vance"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    leftIcon={User}
                    disabled={isSubmitting}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email Address
                </label>
                <Input
                  type="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  leftIcon={Mail}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Password
                  </label>
                  {mode === 'signin' && (
                    <span className="text-[11px] text-indigo-600 font-medium">
                      Protected by Supabase Auth
                    </span>
                  )}
                </div>
                <Input
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  leftIcon={Lock}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isSubmitting}
                leftIcon={mode === 'signin' ? LogIn : UserPlus}
                className="w-full mt-2 font-semibold shadow-md"
              >
                {mode === 'signin' ? 'Sign In to Workspace' : 'Create Workspace Account'}
              </Button>
            </form>

            {/* Staging Test Personas Helper (Gated by VITE_ENABLE_TEST_PERSONAS=true) */}
            {isTestPersonasEnabled && (
              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPersonaPicker(!showPersonaPicker)}
                  className="w-full flex items-center justify-between text-[11px] text-slate-500 hover:text-slate-800 transition-colors py-1"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                    Staging Test Personas
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${showPersonaPicker ? 'rotate-180' : ''}`}
                  />
                </button>

                {showPersonaPicker && (
                  <div className="mt-2 space-y-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200/70 text-xs animate-fade-in">
                    <div className="text-[10px] text-slate-400 font-medium uppercase tracking-wider mb-1">
                      Click to fill test email:
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {STAGING_PERSONAS.map((p) => (
                        <button
                          key={p.email}
                          type="button"
                          onClick={() => handleSelectPersona(p)}
                          className="text-left px-2 py-1.5 rounded-md bg-white border border-slate-200/80 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
                        >
                          <div className="font-semibold text-slate-800 text-[11px] leading-tight">
                            {p.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {p.role} • {p.org}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Connection Status Footnote */}
            <div className="text-center pt-1 text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {isConfigured
                  ? 'Connected to live Supabase Auth instance'
                  : 'Running in development preview mode'}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
