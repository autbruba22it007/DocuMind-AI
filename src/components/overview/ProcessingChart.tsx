import React, { useState, useEffect } from 'react'
import { AlertCircle, BarChart3, Loader2 } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { metricsService } from '../../services/metricsService'
import type { ProcessingChartPoint } from '../../types'
import { cn } from '../../utils/cn'

type TimeRange = '7d' | '30d' | '90d'

interface ProcessingChartProps {
  orgId?: string
  refreshTrigger?: number
}

export const ProcessingChart: React.FC<ProcessingChartProps> = ({
  orgId,
  refreshTrigger = 0,
}) => {
  const [timeRange, setTimeRange] = useState<TimeRange>('7d')
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [data, setData] = useState<ProcessingChartPoint[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isFromDatabase, setIsFromDatabase] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    const timer = setTimeout(() => {
      if (cancelled) return
      setIsLoading(true)
      setError(null)
      setHoveredIndex(null)

      metricsService.getProcessingActivity(timeRange, orgId).then((res) => {
        if (cancelled) return
        if (res.status === 'error') {
          setData([])
          setIsFromDatabase(false)
          setError(res.error || 'Failed to load ingestion activity.')
        } else {
          setData(res.data)
          setIsFromDatabase(res.isFromDatabase)
          setError(null)
        }
        setIsLoading(false)
      })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [timeRange, orgId, refreshTrigger])

  const maxBarValue = Math.max(
    1,
    ...data.map((d) => Math.max(d.ingested, d.processed))
  ) * 1.15
  const totalIngested = data.reduce((acc, curr) => acc + curr.ingested, 0)
  const totalProcessed = data.reduce((acc, curr) => acc + curr.processed, 0)

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-3 gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle className="text-base font-semibold text-slate-900">
              Document Upload &amp; Extraction Activity
            </CardTitle>
            <Badge variant={isFromDatabase ? 'success' : 'neutral'} size="sm">
              {isFromDatabase ? 'Supabase Live' : 'Demo Sample'}
            </Badge>
          </div>
          <CardDescription>
            Documents uploaded (created_at) vs. extractions completed (processed_at)
          </CardDescription>
        </div>

        {/* Time range selector pills */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80 self-start sm:self-auto">
          {(['7d', '30d', '90d'] as TimeRange[]).map((range) => (
            <button
              key={range}
              type="button"
              onClick={() => {
                setTimeRange(range)
                setHoveredIndex(null)
              }}
              className={cn(
                'px-2.5 py-1 text-xs font-semibold rounded-md transition-all',
                timeRange === range
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/50'
              )}
            >
              {range === '7d' ? '7 Days' : range === '30d' ? '30 Days' : '90 Days'}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col justify-between pt-2">
        {/* Top Summary Metrics Strip */}
        <div className="grid grid-cols-2 gap-3 pb-4 mb-4 border-b border-slate-100 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">Documents Uploaded ({timeRange})</span>
            <span className="font-bold text-slate-800 text-sm">
              {totalIngested.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Extractions Completed ({timeRange})</span>
            <span className="font-bold text-emerald-700 text-sm">
              {totalProcessed.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Visual Chart Area */}
        {isLoading ? (
          <div className="h-56 flex items-center justify-center text-xs text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            <span>Loading workspace ingestion activity...</span>
          </div>
        ) : error ? (
          <div className="h-56 flex items-center justify-center p-4">
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2 text-xs text-rose-700 max-w-md">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
              <span>{error}</span>
            </div>
          </div>
        ) : data.length === 0 ? (
          <div className="h-56 flex flex-col items-center justify-center text-center px-4 text-xs text-slate-500">
            <BarChart3 className="w-7 h-7 text-slate-300 mb-2" />
            <p className="font-medium text-slate-700">No documents uploaded in this window</p>
            <p className="text-slate-400 mt-0.5">
              Upload documents to see ingestion counts for the last{' '}
              {timeRange === '7d' ? '7 days' : timeRange === '30d' ? '30 days' : '90 days'}.
            </p>
          </div>
        ) : (
          <div className="relative h-56 flex flex-col justify-end pt-4 pb-2">
            {/* Background horizontal guide lines */}
            <div className="absolute inset-0 flex flex-col justify-between pointer-events-none opacity-40">
              <div className="border-b border-dashed border-slate-200 w-full" />
              <div className="border-b border-dashed border-slate-200 w-full" />
              <div className="border-b border-dashed border-slate-200 w-full" />
              <div className="border-b border-slate-200 w-full" />
            </div>

            {/* Bar columns */}
            <div className="relative z-10 flex items-end justify-between h-44 px-2 sm:px-6 gap-2 sm:gap-6">
              {data.map((item, index) => {
                const ingestedHeight =
                  item.ingested > 0 ? Math.max(10, (item.ingested / maxBarValue) * 100) : 2
                const processedHeight =
                  item.processed > 0 ? Math.max(8, (item.processed / maxBarValue) * 100) : 2
                const isHovered = hoveredIndex === index

                return (
                  <div
                    key={item.day}
                    className="flex-1 flex flex-col items-center group relative cursor-pointer"
                    onMouseEnter={() => setHoveredIndex(index)}
                    onMouseLeave={() => setHoveredIndex(null)}
                  >
                    {/* Tooltip */}
                    {isHovered && (
                      <div className="absolute -top-14 z-20 bg-slate-900 text-white rounded-lg shadow-xl px-2.5 py-1.5 text-[11px] whitespace-nowrap animate-fade-in pointer-events-none">
                        <div className="font-semibold">{item.day}</div>
                        <div className="text-slate-300">
                          Documents Uploaded:{' '}
                          <span className="font-bold text-white">{item.ingested}</span> | Extractions
                          Completed:{' '}
                          <span className="font-bold text-emerald-400">{item.processed}</span>
                        </div>
                      </div>
                    )}

                    {/* Dual Bar Pair */}
                    <div className="w-full flex items-end justify-center gap-1 sm:gap-2 h-36">
                      {/* Ingested Bar */}
                      <div
                        style={{ height: `${ingestedHeight}%` }}
                        className={cn(
                          'w-2.5 sm:w-4 rounded-t-sm bg-slate-300 transition-all duration-300',
                          isHovered ? 'bg-indigo-300' : 'group-hover:bg-slate-400'
                        )}
                      />
                      {/* Processed Bar */}
                      <div
                        style={{ height: `${processedHeight}%` }}
                        className={cn(
                          'w-2.5 sm:w-4 rounded-t-sm bg-indigo-600 transition-all duration-300 shadow-2xs',
                          isHovered ? 'bg-indigo-700 ring-2 ring-indigo-300' : 'group-hover:bg-indigo-500'
                        )}
                      />
                    </div>

                    {/* X Axis Label */}
                    <span
                      className={cn(
                        'text-[11px] font-medium mt-2 transition-colors',
                        isHovered ? 'text-indigo-700 font-bold' : 'text-slate-500'
                      )}
                    >
                      {item.day}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Legend */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-500">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" />
              <span>Documents Uploaded</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600 inline-block" />
              <span>Extractions Completed</span>
            </div>
          </div>
          <span className="text-[11px] text-slate-400">
            Independent upload &amp; completion timestamps
          </span>
        </div>
      </CardContent>
    </Card>
  )
}
