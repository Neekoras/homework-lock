import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import type { PlanTask, StudyPlan as Plan } from '../api'
import { api } from '../api'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today'
  const d = new Date(`${day}T12:00:00`)
  const diff = Math.round((d.getTime() - new Date(`${today}T12:00:00`).getTime()) / 86_400_000)
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

/**
 * The study plan for a notebook's test: a few small things to do today, and the
 * whole plan on request. `readySourceIds` lets it notice when the plan was made
 * before a source was added or removed, and offer to update.
 */
export function StudyPlan({
  notebookId,
  readySourceIds,
  onAction,
}: {
  notebookId: string
  readySourceIds: string[]
  onAction: (task: PlanTask) => void
}) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  const load = useCallback(() => {
    api.plan(notebookId).then(setPlan, (e: Error) => setError(e.message))
  }, [notebookId])

  useEffect(load, [load])

  const rebuild = () => api.rebuildPlan(notebookId).then(setPlan)

  const toggle = (task: PlanTask) => api.setTaskDone(notebookId, task.id, !task.done).then(setPlan)

  if (error) return <p className="text-sm text-bad">{error}</p>
  if (!plan) return <Skeleton className="h-32 rounded-lg" />

  const today = plan.tasks.filter((t) => plan.today_ids.includes(t.id))
  const planned = plan.tasks.filter((t) => t.kind === 'learn').map((t) => t.id.replace(/^learn:/, ''))
  const stale = planned.length !== readySourceIds.length || planned.some((id) => !readySourceIds.includes(id))
  // Everything not already listed under "Do today", so nothing appears twice.
  const rest = plan.tasks.filter((t) => !plan.today_ids.includes(t.id))
  const days = [...new Set(rest.map((t) => t.day))]

  return (
    <div className="rounded-lg border">
      <div className="space-y-1.5 border-b px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Study plan</h3>
          <span className="font-mono text-xs text-muted-foreground">
            {plan.done_count}/{plan.total} done
          </span>
        </div>
        <Progress value={(plan.done_count / Math.max(1, plan.total)) * 100} className="h-1" />
      </div>

      {stale && (
        <div className="flex items-center justify-between gap-2 border-b bg-warn-soft px-3 py-2 text-xs">
          <span>Your sources changed since this plan was made.</span>
          <Button variant="outline" size="sm" className="h-7" onClick={() => void rebuild()}>
            Update plan
          </Button>
        </div>
      )}

      <div className="p-1.5">
        <h4 className="px-1.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">Do today</h4>
        {today.length === 0 ? (
          <p className="px-1.5 py-2 text-sm text-muted-foreground">
            {plan.done_count === plan.total ? 'Plan finished. Good luck on the test.' : 'Nothing left for today. Come back tomorrow.'}
          </p>
        ) : (
          <ul>
            {today.map((t) => (
              <TaskRow key={t.id} task={t} today={plan.today} onToggle={toggle} onAction={onAction} showDay={t.overdue} />
            ))}
          </ul>
        )}
      </div>

      <div className="border-t">
        <button
          type="button"
          className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          aria-expanded={showAll}
          onClick={() => setShowAll((s) => !s)}
        >
          {rest.length ? `Rest of the plan (${rest.length})` : 'Plan options'}
          <ChevronDown className={cn('size-3.5 transition-transform', showAll && 'rotate-180')} />
        </button>
        {showAll && (
          <div className="space-y-2 px-1.5 pb-2">
            {days.map((day) => (
              <div key={day}>
                <h4 className="px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{dayLabel(day, plan.today)}</h4>
                <ul>
                  {rest
                    .filter((t) => t.day === day)
                    .map((t) => (
                      <TaskRow key={t.id} task={t} today={plan.today} onToggle={toggle} onAction={onAction} compact />
                    ))}
                </ul>
              </div>
            ))}
            <Button variant="ghost" size="sm" className="w-full" onClick={() => void rebuild()}>
              <RefreshCw /> Rebuild from today
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

export function TaskRow({
  task,
  today,
  onToggle,
  onAction,
  compact,
  showDay,
  label,
}: {
  task: PlanTask
  today: string
  onToggle: (task: PlanTask) => void
  onAction: (task: PlanTask) => void
  compact?: boolean
  showDay?: boolean
  /** Extra context shown before the detail, e.g. which test this is for. */
  label?: string
}) {
  return (
    <li className="flex items-start gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-muted">
      <Checkbox
        checked={task.done}
        onCheckedChange={() => onToggle(task)}
        aria-label={`${task.done ? 'Mark not done' : 'Mark done'}: ${task.title}`}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className={cn(
            'block w-full text-left text-sm leading-snug font-medium hover:underline',
            task.done && 'text-muted-foreground line-through',
          )}
          onClick={() => onAction(task)}
        >
          {task.title}
        </button>
        {!compact && !task.done && (
          <p className="text-xs leading-snug text-muted-foreground">
            {label && <span className="font-medium text-foreground/80">{label} · </span>}
            {task.detail}
          </p>
        )}
        {showDay && !task.done && <p className="text-xs text-warn">From {dayLabel(task.day, today).toLowerCase()}</p>}
      </div>
      <span className="shrink-0 pt-0.5 font-mono text-xs text-muted-foreground">{task.minutes}m</span>
    </li>
  )
}
