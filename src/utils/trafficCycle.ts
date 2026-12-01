export const TRAFFIC_TIME_ZONE = 'Asia/Shanghai'
export const TRAFFIC_CONFIG_KEY = 'trafficCycleConfig'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OFFSET = 8 * 3600000

export interface TrafficCycleConfig { version: 1, timeZone: typeof TRAFFIC_TIME_ZONE, nodes: Record<string, { resetDay: number }> }
export interface TrafficPeriod { start: number, end: number }
export type TrafficCycleStatus = 'loading' | 'ready' | 'unsupported' | 'error'
export interface TrafficCycleSnapshot {
  status: TrafficCycleStatus
  period: TrafficPeriod
  asOf: number
  up: number | null
  down: number | null
  reason: string
  startedAt?: number
  diagnostic?: 'loading' | 'ready' | 'plugin-unavailable' | 'invalid-response'
}
export function isNodeUUID(value: string): boolean {
  return UUID.test(value)
}
export function validResetDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 31
}
export function parseTrafficCycleConfig(raw: unknown): { document: TrafficCycleConfig, error: string | null } {
  const empty: TrafficCycleConfig = { version: 1, timeZone: TRAFFIC_TIME_ZONE, nodes: {} }
  if (raw === undefined || raw === null || raw === '')
    return { document: empty, error: null }
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || value.timeZone !== TRAFFIC_TIME_ZONE || !value.nodes || typeof value.nodes !== 'object' || Array.isArray(value.nodes) || Object.keys(value).some(k => !['version', 'timeZone', 'nodes'].includes(k)) || Object.keys(value.nodes).length > 5000)
      throw new Error('schema')
    for (const [uuid, node] of Object.entries(value.nodes)) {
      const row = node as Record<string, unknown>
      if (!UUID.test(uuid) || !row || Array.isArray(row) || !validResetDay(row.resetDay) || Object.keys(row).some(k => k !== 'resetDay'))
        throw new Error('node')
    }
    return { document: structuredClone(value) as TrafficCycleConfig, error: null }
  }
  catch {
    return { document: empty, error: '流量周期配置无效；请重新加载后检查重置日设置' }
  }
}
export function changeTrafficReset(raw: unknown, uuid: string, resetDay: number | null): string {
  const parsed = parseTrafficCycleConfig(raw)
  if (parsed.error || !UUID.test(uuid) || (resetDay !== null && !validResetDay(resetDay)))
    throw new Error('无效的 UUID、重置日或已有周期配置；未写入')
  if (resetDay === null)
    delete parsed.document.nodes[uuid]
  else
    parsed.document.nodes[uuid] = { resetDay }
  const serialized = JSON.stringify(parsed.document)
  if (parseTrafficCycleConfig(serialized).error)
    throw new Error('流量周期配置超过支持范围；未写入')
  return serialized
}
function boundary(year: number, month: number, day: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(day, lastDay)) - OFFSET
}
/** Shanghai midnight, short months clamp to month end without drifting. */
export function trafficPeriod(resetDay: number, now = Date.now()): TrafficPeriod {
  if (!validResetDay(resetDay) || !Number.isFinite(now))
    throw new Error('需要有效的重置日和时间')
  const local = new Date(now + OFFSET)
  const year = local.getUTCFullYear()
  const month = local.getUTCMonth()
  const current = boundary(year, month, resetDay)
  return now >= current
    ? { start: current, end: boundary(year, month + 1, resetDay) }
    : { start: boundary(year, month - 1, resetDay), end: current }
}
export function trafficByMode(up: number, down: number, mode: string | undefined): number {
  switch (mode) {
    case 'up': return up
    case 'down': return down
    case 'min': return Math.min(up, down)
    case 'max': return Math.max(up, down)
    default: return up + down
  }
}
export function trafficSnapshot(status: TrafficCycleStatus, period: TrafficPeriod, asOf: number, reason: string): TrafficCycleSnapshot {
  return { status, period, asOf, up: null, down: null, reason, diagnostic: status === 'loading' ? 'loading' : 'plugin-unavailable' }
}
/** Read the server's tiny persisted counter, never reconstruct metric history. */
export function readTrafficCounter(raw: unknown, uuid: string, resetDay: number, now = Date.now()): TrafficCycleSnapshot {
  const data = raw as { version?: number, timeZone?: string, nodes?: Record<string, unknown> }
  const row = data?.nodes?.[uuid] as { resetDay?: number, period?: TrafficPeriod, asOf?: number, startedAt?: number, up?: number, down?: number } | undefined
  if (data?.version !== 1 || data?.timeZone !== TRAFFIC_TIME_ZONE)
    return trafficSnapshot('error', trafficPeriod(resetDay, now), now, '周期统计服务返回无效')
  if (!row || row.resetDay !== resetDay)
    return trafficSnapshot('loading', trafficPeriod(resetDay, now), now, '正在同步重置日')
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!row.period || !valid(row.period.start) || !valid(row.period.end) || !valid(row.asOf) || !valid(row.startedAt) || !valid(row.up) || !valid(row.down) || row.period.start >= row.period.end || row.asOf < row.period.start || row.asOf >= row.period.end)
    return trafficSnapshot('error', trafficPeriod(resetDay, now), now, '周期统计服务返回无效')
  return { status: 'ready', period: row.period, asOf: row.asOf, up: row.up, down: row.down, startedAt: row.startedAt, reason: row.startedAt > row.period.start + 60000 ? '从启用时开始统计' : '本周期估算流量（原生累计增量）', diagnostic: 'ready' }
}
