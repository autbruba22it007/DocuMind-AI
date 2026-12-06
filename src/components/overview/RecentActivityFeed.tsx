import React from 'react'
import {
  Clock,
  CheckCircle,
  Upload,
  Cpu,
  GitBranch,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react'
import type { ActivityItem } from '../../types'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/Card'
import { cn } from '../../utils/cn'

interface RecentActivityFeedProps {
  activities: ActivityItem[]
  onViewAllClick?: () => void
}

export const RecentActivityFeed: React.FC<RecentActivityFeedProps> = ({
  activities,
  onViewAllClick,
}) => {
  const getActionIcon = (type: ActivityItem['type']) => {
    switch (type) {
      case 'upload':
        return <Upload className="w-3.5 h-3.5 text-blue-600" />
      case 'extraction':
        return <Cpu className="w-3.5 h-3.5 text-indigo-600" />
      case 'review':
        return <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
      case 'workflow':
        return <GitBranch className="w-3.5 h-3.5 text-purple-600" />
      default:
        return <CheckCircle className="w-3.5 h-3.5 text-slate-500" />
    }
  }

  const getActionBg = (type: ActivityItem['type']) => {
    switch (type) {
      case 'upload':
        return 'bg-blue-50 border-blue-200/60'
      case 'extraction':
        return 'bg-indigo-50 border-indigo-200/60'
      case 'review':
        return 'bg-emerald-50 border-emerald-200/60'
      case 'workflow':
        return 'bg-purple-50 border-purple-200/60'
      default:
        return 'bg-slate-50 border-slate-200/60'
    }
  }

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="text-base font-semibold text-slate-900">
            Recent Activity
          </CardTitle>
          <CardDescription>
            Audit stream across extractions and human approvals
          </CardDescription>
        </div>
        <button
          onClick={onViewAllClick}
          className="text-xs text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1 transition-colors"
        >
          <span>Audit Log</span>
          <ArrowRight className="w-3 h-3" />
        </button>
      </CardHeader>

      <CardContent className="flex-1 divide-y divide-slate-100 p-0">
        {activities.map((item) => (
          <div
            key={item.id}
            className="p-4 hover:bg-slate-50/70 transition-colors flex items-start gap-3 text-xs"
          >
            {/* User Avatar / Icon */}
            <div className="relative shrink-0 mt-0.5">
              <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center border border-slate-300/80">
                {item.user.avatar}
              </div>
              <div
                className={cn(
                  'absolute -bottom-1 -right-1 w-4 h-4 rounded-full border border-white flex items-center justify-center',
                  getActionBg(item.type)
                )}
              >
                {getActionIcon(item.type)}
              </div>
            </div>

            {/* Event Description */}
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline justify-between gap-1">
                <span className="font-semibold text-slate-800 truncate">
                  {item.user.name}
                </span>
                <span className="text-[10px] text-slate-400 shrink-0 flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5" />
                  {item.timestamp}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">{item.user.role}</div>
              <p className="text-slate-700 mt-1 leading-relaxed">
                <span>{item.action} </span>
                <span className="font-medium text-slate-900 bg-slate-100 px-1 py-0.5 rounded text-[11px]">
                  {item.target}
                </span>
              </p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
