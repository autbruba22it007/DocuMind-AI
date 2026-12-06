import React from 'react'
import {
  FileText,
  CheckCircle2,
  GitBranch,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Info,
} from 'lucide-react'
import type { MetricCardData } from '../../types'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { cn } from '../../utils/cn'

interface KpiCardsProps {
  metrics: MetricCardData[]
  isLoading?: boolean
  isFromDatabase?: boolean
  error?: string | null
}

export const KpiCards: React.FC<KpiCardsProps> = ({
  metrics,
  isLoading = false,
  isFromDatabase = false,
  error = null,
}) => {
  const getIcon = (name: MetricCardData['iconName']) => {
    switch (name) {
      case 'files':
        return <FileText className="w-5 h-5 text-indigo-600" />
      case 'checkCircle':
        return <CheckCircle2 className="w-5 h-5 text-emerald-600" />
      case 'gitBranch':
        return <GitBranch className="w-5 h-5 text-blue-600" />
      case 'alertCircle':
        return <AlertCircle className="w-5 h-5 text-amber-600" />
      default:
        return <FileText className="w-5 h-5 text-indigo-600" />
    }
  }

  const getIconBg = (name: MetricCardData['iconName']) => {
    switch (name) {
      case 'files':
        return 'bg-indigo-50 border-indigo-100'
      case 'checkCircle':
        return 'bg-emerald-50 border-emerald-100'
      case 'gitBranch':
        return 'bg-blue-50 border-blue-100'
      case 'alertCircle':
        return 'bg-amber-50 border-amber-100'
      default:
        return 'bg-slate-50 border-slate-100'
    }
  }

  if (isLoading) {
    if (error) {
    return (
      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2.5 text-xs text-rose-700">
        <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
        <span>{error}</span>
      </div>
    )
  }

  return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-5 rounded-xl border border-slate-200 bg-white animate-pulse space-y-3"
          >
            <div className="flex justify-between items-center">
              <div className="h-4 bg-slate-200 rounded w-24" />
              <div className="w-8 h-8 bg-slate-200 rounded-lg" />
            </div>
            <div className="h-7 bg-slate-200 rounded w-16" />
            <div className="h-3 bg-slate-100 rounded w-32" />
          </div>
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-2.5 text-xs text-rose-700">
        <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
        <span>{error}</span>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Metric Source Notice */}
      <div className="flex items-center justify-between text-xs text-slate-500 bg-slate-100/70 border border-slate-200/80 px-3.5 py-1.5 rounded-lg">
        <div className="flex items-center gap-1.5 font-medium">
          <Info className="w-3.5 h-3.5 text-slate-400" />
          <span>
            {isFromDatabase
              ? 'Live Tenant Performance Telemetry'
              : 'Workspace Performance Overview'}
          </span>
        </div>
        <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm" dot={isFromDatabase}>
          {isFromDatabase ? 'Supabase Live' : 'Illustrative Sample Data'}
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {metrics.map((metric) => (
          <Card key={metric.id} hoverEffect className="p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  {metric.title}
                </span>
                <div
                  className={cn(
                    'w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 shadow-2xs',
                    getIconBg(metric.iconName)
                  )}
                >
                  {getIcon(metric.iconName)}
                </div>
              </div>

              <div className="text-2xl font-bold text-slate-900 tracking-tight leading-tight">
                {metric.value}
              </div>

              <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                {metric.description}
              </p>
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <div className="flex items-center gap-1">
                {metric.change.positive ? (
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                )}
                <span
                  className={cn(
                    'font-semibold text-[11px]',
                    metric.change.positive ? 'text-emerald-700' : 'text-amber-700'
                  )}
                >
                  {metric.change.value}
                </span>
                <span className="text-slate-400 text-[10px] truncate">
                  {metric.change.label}
                </span>
              </div>
              {metric.subtext && (
                <span className="text-[10px] text-slate-400 font-medium">
                  {metric.subtext}
                </span>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
