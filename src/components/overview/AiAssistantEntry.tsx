import React, { useState } from 'react'
import {
  Sparkles,
  ArrowRight,
  CornerDownLeft,
  Search,
  CheckCircle,
  PlugZap,
  AlertCircle,
} from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { AI_SUGGESTIONS } from '../../data/sampleData'
import { aiService, type GeminiConnectionTestResult } from '../../services'

interface AiAssistantEntryProps {
  onOpenAssistantTab: () => void
  onPromptSubmit?: (prompt: string) => void
}

export const AiAssistantEntry: React.FC<AiAssistantEntryProps> = ({
  onOpenAssistantTab,
  onPromptSubmit,
}) => {
  const [prompt, setPrompt] = useState('')
  const [simulatedAnswer, setSimulatedAnswer] = useState<string | null>(null)
  const [isAnswering, setIsAnswering] = useState(false)
  const [isTestingConnection, setIsTestingConnection] = useState(false)
  const [connectionResult, setConnectionResult] = useState<GeminiConnectionTestResult | null>(null)
  const [connectionError, setConnectionError] = useState<string | null>(null)

  const handleTestConnection = async () => {
    if (isTestingConnection) return
    setIsTestingConnection(true)
    setConnectionResult(null)
    setConnectionError(null)

    const res = await aiService.testGeminiConnection()
    if (res.status === 'success' && res.data) {
      setConnectionResult(res.data)
    } else {
      setConnectionError(res.error || 'Gemini connection test failed.')
    }
    setIsTestingConnection(false)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!prompt.trim()) return

    if (onPromptSubmit) {
      onPromptSubmit(prompt)
    }

    setIsAnswering(true)
    setTimeout(() => {
      setIsAnswering(false)
      setSimulatedAnswer(
        `Based on indexed documents (Master_Services_Agreement_Q3_2026.pdf & SOC2_Type_II_Compliance_Report_2026.pdf), DocuMind AI identified 3 key clauses: (1) Mutual liability capped at 12x monthly fees; (2) Data residency restricted to US-East; (3) 30-day cure period for SLA breach.`
      )
    }, 700)
  }

  const handleSelectSuggestion = (suggestedPrompt: string) => {
    setPrompt(suggestedPrompt)
  }

  return (
    <Card className="p-5 bg-gradient-to-br from-indigo-900 via-slate-900 to-indigo-950 text-white border-indigo-900/40 shadow-md">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-indigo-800/40">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-inner">
            <Sparkles className="w-5 h-5 text-indigo-300 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold tracking-tight text-white">
                DocuMind Intelligence Assistant
              </h3>
              <Badge variant="purple" size="sm" className="bg-indigo-500/20 text-indigo-200 border-indigo-400/30">
                Agentic RAG Active
              </Badge>
            </div>
            <p className="text-xs text-indigo-200/80 mt-0.5">
              Ask questions across 2,845 indexed documents, structured entities, and audit reports.
            </p>
          </div>
        </div>

        <button
          onClick={onOpenAssistantTab}
          className="self-start md:self-auto text-xs font-semibold text-indigo-300 hover:text-white flex items-center gap-1.5 transition-colors group"
        >
          <span>Open Full Studio</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>

      {/* Interactive Prompt Bar */}
      <form onSubmit={handleSubmit} className="mt-4">
        <div className="relative flex items-center">
          <div className="absolute left-3.5 flex items-center pointer-events-none text-indigo-300">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask anything: e.g. 'Compare indemnity caps between Q2 and Q3 agreements'..."
            className="w-full bg-indigo-950/60 border border-indigo-700/50 rounded-xl py-3 pl-10 pr-28 text-sm text-white placeholder:text-indigo-300/50 focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20 shadow-inner"
          />
          <div className="absolute right-2 flex items-center gap-1.5">
            <Button
              type="submit"
              size="sm"
              isLoading={isAnswering}
              disabled={!prompt.trim()}
              className="bg-indigo-600 hover:bg-indigo-500 text-white border-0 py-1.5 px-3 text-xs shadow-xs"
            >
              Ask AI
              <CornerDownLeft className="w-3 h-3 ml-1" />
            </Button>
          </div>
        </div>
      </form>

      {/* Simulated Quick Answer Preview if submitted */}
      {simulatedAnswer && (
        <div className="mt-4 p-3.5 rounded-lg bg-indigo-950/80 border border-indigo-700/50 text-xs text-indigo-100 flex items-start gap-3 animate-fade-in">
          <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
            <CheckCircle className="w-3.5 h-3.5" />
          </div>
          <div className="flex-1">
            <div className="font-semibold text-white mb-1 flex items-center gap-2">
              <span>DocuMind Analysis</span>
              <span className="text-[10px] text-indigo-300 font-normal">
                (Illustrative AI synthesis)
              </span>
            </div>
            <p className="leading-relaxed text-indigo-200">{simulatedAnswer}</p>
            <div className="mt-2 flex items-center gap-3 text-[11px] text-indigo-400">
              <button
                onClick={onOpenAssistantTab}
                className="hover:text-white underline underline-offset-2"
              >
                Continue in AI Assistant Studio →
              </button>
              <button
                onClick={() => setSimulatedAnswer(null)}
                className="hover:text-slate-300"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Suggested Prompt Chips */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[11px] font-medium text-indigo-300/70 shrink-0">
          Try asking:
        </span>
        {AI_SUGGESTIONS.map((sug) => (
          <button
            key={sug.id}
            type="button"
            onClick={() => handleSelectSuggestion(sug.prompt)}
            className="text-[11px] text-indigo-200 bg-indigo-800/40 hover:bg-indigo-700/60 border border-indigo-700/40 px-2.5 py-1 rounded-full transition-all text-left truncate max-w-xs hover:border-indigo-400/50"
            title={sug.prompt}
          >
            "{sug.prompt}"
          </button>
        ))}
      </div>

      {/* Temporary Staging Gemini Connection Test */}
      <div className="mt-4 pt-3 border-t border-indigo-800/40 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-indigo-200/80">
            <PlugZap className="w-3.5 h-3.5 text-indigo-300" />
            <span>Edge Function Diagnostics: verify authenticated Gemini API connectivity</span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            isLoading={isTestingConnection}
            onClick={handleTestConnection}
            leftIcon={PlugZap}
            className="bg-indigo-950/60 border-indigo-600/60 text-indigo-100 hover:bg-indigo-800/60 hover:text-white"
          >
            {isTestingConnection ? 'Testing Gemini...' : 'Test Gemini Connection'}
          </Button>
        </div>

        {connectionResult && (
          <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-100 flex items-start gap-2.5 animate-fade-in">
            <CheckCircle className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
            <div className="flex-1 space-y-1">
              <div className="font-semibold text-white flex items-center gap-2">
                <span>Gemini Connected</span>
                <Badge variant="success" size="sm">
                  {connectionResult.model}
                </Badge>
              </div>
              <p className="text-emerald-100/90 leading-relaxed">{connectionResult.response}</p>
            </div>
          </div>
        )}

        {connectionError && (
          <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-100 flex items-start gap-2.5 animate-fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <div className="flex-1">
              <span className="font-semibold text-white">Connection Test Failed: </span>
              <span className="text-rose-100/90">{connectionError}</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
