import type { TrafficCycleSnapshot } from '@/utils/trafficCycle'
import { trafficByMode } from '@/utils/trafficCycle'

interface TrafficCounters {
  net_total_up?: number
  net_total_down?: number
  traffic_limit?: number
  traffic_limit_type?: string
}

/**
 * Shared view accounting; raw counters remain untouched. An unset cycle may
 * show its explicitly cumulative quota reference, never a cycle remainder.
 */
export function trafficAccounting(node: TrafficCounters | undefined, resetDay: number | undefined, snapshot: TrafficCycleSnapshot | null, configError: string | null = null) {
  const configured = Boolean(resetDay)
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
  const ready = Boolean(node && configured && !configError && snapshot?.status === 'ready' && valid(snapshot.up) && valid(snapshot.down))
  // Native machine counters are independent of the billing ledger. They may
  // remain visible when the cycle is incomplete, but NEVER feed its quota.
  const machineUp = valid(node?.net_total_up) ? node.net_total_up : null
  const machineDown = valid(node?.net_total_down) ? node.net_total_down : null
  const up = ready ? snapshot!.up : node && !configured && !configError ? node.net_total_up ?? 0 : null
  const down = ready ? snapshot!.down : node && !configured && !configError ? node.net_total_down ?? 0 : null
  const available = valid(up) && valid(down)
  const used = available ? trafficByMode(up, down, node?.traffic_limit_type) : null
  const limit = node?.traffic_limit ?? 0
  const limited = Number.isFinite(limit) && limit > 0
  const percentage = available && used !== null && limited ? Math.min(100, Math.max(0, used / limit * 100)) : null
  const remaining = ready && used !== null && limited ? Math.max(0, limit - used) : null
  const basis = ready ? 'billing-cycle' : available && !configured ? 'machine-cumulative' : 'unavailable'
  const label = configError ? '配置无效' : !node ? '读取中' : !configured ? available ? '累计流量' : '暂无读数' : snapshot?.status === 'loading' || !snapshot ? '读取中' : ready ? '周期流量' : '统计未连接'
  const directionUp = ready ? up : machineUp
  const directionDown = ready ? down : machineDown
  const directionBasis = ready ? 'billing-cycle' : machineUp !== null || machineDown !== null ? 'machine-cumulative' : 'unavailable'
  const directionLabel = ready ? '本周期流量' : '机器累计（非本周期）'
  return { configured, ready, available, basis, up: available ? up : null, down: available ? down : null, used, percentage, remaining, label, machineUp, machineDown, directionUp, directionDown, directionBasis, directionLabel }
}
