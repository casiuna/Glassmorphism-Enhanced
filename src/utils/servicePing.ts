export interface ServicePingTarget {
  /** Exact Komari Ping task name. */
  task: string
  /** Label shown on the card; defaults to the task name. */
  label: string
}

/** Same row count as the three carriers, so switching never changes the card height. */
export const SERVICE_PING_MAX_TARGETS = 3
const LINE_BREAK = /\r?\n/

/**
 * Wire format, one per line: `任务名|显示名` (显示名 optional). `#` comments and blank
 * lines are ignored; order is display order; duplicate task names keep the first line.
 */
export function parseServicePingTargets(value: unknown): ServicePingTarget[] {
  if (typeof value !== 'string')
    return []
  const targets: ServicePingTarget[] = []
  const seen = new Set<string>()
  for (const raw of value.split(LINE_BREAK)) {
    const line = raw.trim()
    if (!line || line.startsWith('#'))
      continue
    const [task = '', label = ''] = line.split('|').map(part => part.trim())
    if (!task || seen.has(task))
      continue
    seen.add(task)
    targets.push({ task, label: label || task })
    if (targets.length >= SERVICE_PING_MAX_TARGETS)
      break
  }
  return targets
}
